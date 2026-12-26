import Assignment from '../models/Assignment';
import Result, { type AnswerKeyData } from '../models/Result';
import { addAssessmentJob } from '../queues/assessmentQueue';
import redisClient from '../config/redis';
import crypto from 'crypto';
import { assessmentStore, generationFilter, resultId } from '../workers/assessmentPersistence';
import { initializeAnswerKey } from '../workers/answerKeyPersistence';
import { userFacingFailureMessage } from '../utils/assessmentRetry';
import { classifyAndBatchQuestions, filterPendingBatches } from '../utils/answerKeyBatcher';
import { ANSWER_KEY_PROMPT_VERSION } from '../utils/answerKeyPromptBuilder';
import { buildAcademicContext } from '../utils/academicContext';
import { needsQuestionIds, refineAndTagAssessment } from '../utils/questionRefiner';
import { calculateAssessmentMarks } from '../utils/marks';
import type { AssessmentResult } from '../utils/promptBuilder';

export const byokKey = (assignmentId: string, generationId?: string) =>
  `byok:${assignmentId}:${generationId ?? 'legacy'}`;

async function enqueueBatchesLazy(
  jobs: Parameters<typeof import('../queues/answerKeyQueue').addAnswerKeyBatchJobs>[0],
  options?: { dedupeSuffix?: string },
) {
  const { addAnswerKeyBatchJobs } = await import('../queues/answerKeyQueue');
  return await addAnswerKeyBatchJobs(jobs, options);
}

export class AssignmentService {
  /**
   * Core logic for creating a new assignment and queueing the LLM job
   */
  static async createAssignment(payload: any, fileData: any, userId: string, fallbackApiKey?: string) {
    const generationId = crypto.randomUUID();
    const includeAnswerKey = Boolean(payload.includeAnswerKey);
    // Keep llmHash paper-only so cached question papers are reused even when includeAnswerKey differs.
    const hashData = {
      title: payload.title,
      questionTypes: payload.questionTypes,
      totalQuestions: payload.totalQuestions,
      totalMarks: payload.totalMarks,
      instructions: payload.instructions,
      fileData: fileData,
    };
    const llmHash = crypto.createHash('sha256').update(JSON.stringify(hashData)).digest('hex');
    const llmCacheKey = `llm_cache:${llmHash}`;

    const cachedContent = await redisClient.get(llmCacheKey);

    if (cachedContent) {
      console.log('LLM Cache hit! Skipping generation.');
      const parsedCached = JSON.parse(cachedContent) as AssessmentResult;
      const taggedContent = includeAnswerKey ? refineAndTagAssessment(parsedCached) : parsedCached;

      const newAssignment = new Assignment({
        ...payload,
        includeAnswerKey,
        answerKeyStatus: includeAnswerKey ? 'pending' : 'not_requested',
        userId,
        fileData,
        status: 'completed',
        generationId,
      });
      await newAssignment.save();

      const newResult = new Result({
        _id: resultId(newAssignment._id.toString(), generationId),
        assignmentId: newAssignment._id,
        generationId,
        content: taggedContent,
      });
      await newResult.save();

      if (includeAnswerKey) {
        const assignmentIdStr = newAssignment._id.toString();
        if (fallbackApiKey) {
          await redisClient.set(byokKey(assignmentIdStr, generationId), fallbackApiKey, 'EX', 900);
        }
        try {
          const batches = classifyAndBatchQuestions(taggedContent, payload.questionTypes);
          const totalQuestions = batches.reduce((sum, b) => sum + b.questions.length, 0);
          if (totalQuestions > 0 && batches.length > 0) {
            const academicContext = buildAcademicContext({
              instructions: payload.instructions,
              fileData,
            });
            await initializeAnswerKey({
              assignmentId: assignmentIdStr,
              questionPaperGenerationId: generationId,
              promptVersion: ANSWER_KEY_PROMPT_VERSION,
              academicContext,
              totalQuestions,
              totalBatches: batches.length,
            });
            await enqueueBatchesLazy(
              batches.map(batch => ({
                assignmentId: assignmentIdStr,
                questionPaperGenerationId: generationId,
                promptVersion: ANSWER_KEY_PROMPT_VERSION,
                academicContext,
                batch,
              })),
            );
          }
        } catch (err) {
          // Stage 1 paper remains completed and readable even if Stage 2 enqueue fails.
          console.error('Failed to enqueue answer key for cached paper:', err);
          await Assignment.updateOne({ _id: assignmentIdStr }, { $set: { answerKeyStatus: 'failed', answerKeyFailureCategory: 'queue_infrastructure' } });
        }
      }

      // Invalidate list cache
      await redisClient.del(`assignments:user:${userId}`);

      return {
        message: 'Assignment created instantly from cache',
        assignmentId: newAssignment._id,
        jobId: newAssignment._id.toString(),
        generationId,
        isCached: true
      };
    }

    const newAssignment = new Assignment({
      ...payload,
      includeAnswerKey,
      answerKeyStatus: includeAnswerKey ? 'pending' : 'not_requested',
      userId,
      fileData,
      status: 'pending',
      generationId,
    });

    await newAssignment.save();

    const jobPayload = {
      ...payload,
      fileData,
      llmHash,
    };

    // Keep user-supplied fallback keys strictly ephemeral in Redis (15 min TTL),
    // never persisted in MongoDB, llmHash, or BullMQ job payloads.
    if (fallbackApiKey) {
      await redisClient.set(byokKey(newAssignment._id.toString(), generationId), fallbackApiKey, 'EX', 900);
    }

    // Add to Redis job queue (BullMQ)
    const job = await addAssessmentJob(newAssignment._id.toString(), jobPayload, generationId);

    // Invalidate assignments list cache
    await redisClient.del(`assignments:user:${userId}`);

    return {
      message: 'Assignment created successfully',
      assignmentId: newAssignment._id,
      jobId: job.id,
      generationId,
      isCached: false
    };
  }

  /**
   * Retrieve all assignments with caching
   */
  static async getAllAssignments(userId: string) {
    const cacheKey = `assignments:user:${userId}`;
    const cachedData = await redisClient.get(cacheKey);

    if (cachedData) {
      return JSON.parse(cachedData);
    }

    const assignments = await Assignment.find({ userId }).sort({ createdAt: -1 });
    await redisClient.set(cacheKey, JSON.stringify(assignments), 'EX', 3600);
    return assignments;
  }

  /**
   * Retrieve an assignment result with caching
   */
  static async getAssignmentResult(id: string) {
    const cacheKey = `assignment:result:${id}`;
    const assignment = await Assignment.findById(id);

    if (!assignment) throw new Error('NOT_FOUND: Assignment not found');
    if (assignment.status === 'failed') throw new Error('FAILED: ' + userFacingFailureMessage(assignment.failureCategory));
    // A saved result can precede finalization. Never expose partial/stale generations.
    if (assignment.status !== 'completed') throw new Error('NOT_FOUND: Result not found for this assignment');
    const cachedData = await redisClient.get(cacheKey);
    if (cachedData) {
      const cached = JSON.parse(cachedData);
      if (cached.assignment?.generationId === assignment.generationId) return cached;
    }
    const result = await assessmentStore.loadResult(id, assignment.generationId);
    if (!result) throw new Error('NOT_FOUND: Result not found for this assignment');

    // Read-only marks consistency audit: never silently rewrites archived marks.
    const marksAudit = calculateAssessmentMarks(result.content, assignment.totalMarks);
    const responseData = {
      ...result,
      assignment,
      marksAudit,
      currentAnswerKeyPromptVersion: ANSWER_KEY_PROMPT_VERSION,
    };

    if (assignment.status === 'completed') {
      await redisClient.set(cacheKey, JSON.stringify(responseData), 'EX', 3600);
    }

    return responseData;
  }

  /**
   * Delete an assignment and clear its cache
   */
  static async deleteAssignment(id: string) {
    const assignment = await Assignment.findById(id);
    if (assignment) {
      await Assignment.findByIdAndDelete(id);
      await Result.deleteMany({ assignmentId: id });
      await redisClient.del(`assignments:user:${assignment.userId}`);
      await redisClient.del(`assignment:result:${id}`);
    }
  }

  /**
   * Regenerate an assignment
   */
  static async regenerateAssignment(id: string, fallbackApiKey?: string) {
    const assignment = await Assignment.findById(id);
    if (!assignment) throw new Error('NOT_FOUND: Assignment not found');

    const generationId = crypto.randomUUID();
    // Every regeneration owns a new token. Late retries of an older generation
    // cannot overwrite this assignment's state or emit a terminal notification.
    const nextAnswerKeyStatus = assignment.includeAnswerKey ? 'pending' : 'not_requested';
    await Assignment.findByIdAndUpdate(id, {
      $set: {
        status: 'pending',
        generationId,
        tokenUsage: 0,
        answerKeyStatus: nextAnswerKeyStatus,
        answerKeyCompletedCount: 0,
        answerKeyTokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: false },
      },
      $unset: { failureCategory: 1, answerKeyFailureCategory: 1, answerKeyPromptVersion: 1 },
    });
    await Result.deleteMany({ assignmentId: id, ...generationFilter(assignment.generationId) });

    await redisClient.del(`assignments:user:${assignment.userId}`);
    await redisClient.del(`assignment:result:${id}`);

    const payload = {
      title: assignment.title,
      fileUrl: assignment.fileUrl,
      fileData: assignment.fileData,
      dueDate: assignment.dueDate,
      questionTypes: assignment.questionTypes,
      totalQuestions: assignment.totalQuestions,
      totalMarks: assignment.totalMarks,
      instructions: assignment.instructions,
    };

    if (fallbackApiKey) {
      await redisClient.set(byokKey(assignment._id.toString(), generationId), fallbackApiKey, 'EX', 900);
    }

    const job = await addAssessmentJob(assignment._id.toString(), payload as any, generationId);

    return {
      message: 'Assignment regeneration started',
      assignmentId: assignment._id,
      jobId: job.id,
      generationId,
    };
  }

  /**
   * Idempotently triggers answer-key generation for older papers or retries only
   * missing/failed questions without regenerating completed answers.
   */
  static async triggerAnswerKey(
    id: string,
    fallbackApiKey?: string,
    options?: { forceRegenerate?: boolean },
  ) {
    const assignment = await Assignment.findById(id);
    if (!assignment) throw new Error('NOT_FOUND: Assignment not found');
    if (assignment.status !== 'completed') {
      throw new Error('FAILED: Question paper must be completed before generating an answer key.');
    }

    const resultDoc = await Result.findOne({ assignmentId: id, ...generationFilter(assignment.generationId) }).lean<{
      _id: unknown;
      content: AssessmentResult;
      answerKey?: AnswerKeyData;
    } | null>();
    if (!resultDoc || !resultDoc.content) {
      throw new Error('NOT_FOUND: Result not found for this assignment');
    }

    const paperGenId = assignment.generationId ?? 'legacy';
    const existingKey = resultDoc.answerKey;
    const isIncompatibleVersion = Boolean(
      existingKey &&
      existingKey.promptVersion &&
      existingKey.promptVersion !== ANSWER_KEY_PROMPT_VERSION,
    );

    if (isIncompatibleVersion && !options?.forceRegenerate) {
      return {
        httpStatus: 409 as const,
        body: {
          error: 'Existing answer key was generated with an older prompt version. Regenerate to update it.',
          code: 'PROMPT_VERSION_MISMATCH',
          storedVersion: existingKey!.promptVersion,
          currentVersion: ANSWER_KEY_PROMPT_VERSION,
        },
      };
    }

    let content = resultDoc.content;
    if (needsQuestionIds(content)) {
      content = refineAndTagAssessment(content);
      await Result.updateOne(
        { _id: resultDoc._id },
        { $set: { content } },
      );
    }

    const allBatches = classifyAndBatchQuestions(content, assignment.questionTypes);
    const totalQuestions = allBatches.reduce((sum, b) => sum + b.questions.length, 0);
    if (totalQuestions === 0 || allBatches.length === 0) {
      throw new Error('FAILED: No questions found in this paper to answer.');
    }

    const preserveItems = !options?.forceRegenerate && !isIncompatibleVersion ? existingKey?.items : undefined;
    const pendingBatches = filterPendingBatches(allBatches, preserveItems);
    const pendingQuestionsCount = pendingBatches.reduce((sum, b) => sum + b.questions.length, 0);

    if (pendingBatches.length === 0) {
      return {
        httpStatus: 200 as const,
        body: {
          status: 'completed',
          enqueuedBatches: 0,
          pendingQuestions: 0,
          promptVersion: ANSWER_KEY_PROMPT_VERSION,
        },
      };
    }

    if (fallbackApiKey) {
      await redisClient.set(byokKey(id, assignment.generationId), fallbackApiKey, 'EX', 900);
    }

    const academicContext = buildAcademicContext({
      instructions: assignment.instructions,
      fileData: assignment.fileData,
    });

    await initializeAnswerKey({
      assignmentId: id,
      questionPaperGenerationId: paperGenId,
      promptVersion: ANSWER_KEY_PROMPT_VERSION,
      academicContext,
      totalQuestions,
      totalBatches: allBatches.length,
      forceReset: Boolean(options?.forceRegenerate || isIncompatibleVersion),
    });

    await enqueueBatchesLazy(
      pendingBatches.map(batch => ({
        assignmentId: id,
        questionPaperGenerationId: paperGenId,
        promptVersion: ANSWER_KEY_PROMPT_VERSION,
        academicContext,
        batch,
      })),
      { dedupeSuffix: crypto.randomUUID().slice(0, 8) },
    );

    await redisClient.del(`assignments:user:${assignment.userId}`, `assignment:result:${id}`);

    return {
      httpStatus: 202 as const,
      body: {
        status: 'pending',
        enqueuedBatches: pendingBatches.length,
        pendingQuestions: pendingQuestionsCount,
        totalQuestions,
        promptVersion: ANSWER_KEY_PROMPT_VERSION,
      },
    };
  }
}
