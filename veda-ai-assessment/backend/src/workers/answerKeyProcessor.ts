import type { Job } from 'bullmq';
import type { AnswerKeyBatchUsage, AnswerKeyData, AnswerKeyItem } from '../models/Result';
import type { AnswerKeyJobData } from '../queues/answerKeyQueue';
import type { TokenUsageBreakdown } from '../utils/llmRouter';
import { filterPendingQuestions } from '../utils/answerKeyBatcher';
import { buildAcademicContext } from '../utils/academicContext';
import {
  ANSWER_KEY_PROMPT_VERSION,
  answerKeyBatchSchema,
  buildAnswerKeyPrompt,
  parseAndValidateAnswerBatch,
} from '../utils/answerKeyPromptBuilder';
import {
  AssessmentAttemptError,
  PermanentAssessmentError,
  classifyFailure,
  maximumAttempts,
  retryDelay,
} from '../utils/assessmentRetry';

export type AnswerKeyJob = Job<AnswerKeyJobData>;

export interface AssignmentForAnswerKey {
  _id: unknown;
  userId: string;
  generationId?: string;
  status: string;
  instructions?: string;
  fileData?: { type?: string; data?: string; mimeType?: string };
}

export interface AnswerKeyStore {
  loadAssignment(id: string): Promise<AssignmentForAnswerKey | null>;
  loadAnswerKey(assignmentId: string, questionPaperGenerationId: string): Promise<AnswerKeyData | null>;
  markProcessing(assignmentId: string, questionPaperGenerationId: string, promptVersion: string): Promise<void>;
  saveBatchAnswers(params: {
    assignmentId: string;
    questionPaperGenerationId: string;
    promptVersion: string;
    batchId: string;
    items: Record<string, AnswerKeyItem>;
    batchUsage: AnswerKeyBatchUsage;
  }): Promise<AnswerKeyData | null>;
  markBatchFailed(params: {
    assignmentId: string;
    questionPaperGenerationId: string;
    promptVersion: string;
    batchId: string;
    questionIds: string[];
    failureCategory: string;
  }): Promise<AnswerKeyData | null>;
}

export interface AnswerKeyProcessorDependencies {
  store: AnswerKeyStore;
  generate(
    contents: any[],
    schema: any,
    options: { maxOutputTokens: number },
    job?: AnswerKeyJob,
  ): Promise<{ text: string; tokenUsage: number; usage: TokenUsageBreakdown }>;
  invalidate(assignmentId: string, userId: string): Promise<unknown>;
  clearFallbackKey?(job: AnswerKeyJob): Promise<unknown>;
  emit(event: 'answer-key:updated', payload: Record<string, unknown>, userId: string): void;
  log(fields: Record<string, unknown>): void;
  random?: () => number;
}

function isTerminalStatus(status?: string): boolean {
  return status === 'completed' || status === 'partial' || status === 'failed';
}

function log(deps: AnswerKeyProcessorDependencies, job: AnswerKeyJob, fields: Record<string, unknown>) {
  deps.log({
    jobId: job.id,
    assignmentId: job.data.assignmentId,
    batchId: job.data.batch.batchId,
    promptVersion: job.data.promptVersion,
    attempt: job.attemptsMade + 1,
    maxAttempts: maximumAttempts(job),
    ...fields,
  });
}

async function invalidate(deps: AnswerKeyProcessorDependencies, job: AnswerKeyJob, userId: string) {
  try {
    await deps.invalidate(job.data.assignmentId, userId);
  } catch {
    log(deps, job, { event: 'cache_invalidation_failed', category: 'cache', terminal: false });
  }
}

function emit(deps: AnswerKeyProcessorDependencies, job: AnswerKeyJob, userId: string, state: AnswerKeyData, error?: string) {
  try {
    deps.emit('answer-key:updated', {
      assignmentId: job.data.assignmentId,
      generationId: job.data.questionPaperGenerationId,
      promptVersion: state.promptVersion,
      status: state.status,
      completedCount: state.completedCount,
      totalQuestions: state.totalQuestions,
      batchId: job.data.batch.batchId,
      failedQuestionIds: state.failedQuestionIds,
      tokenUsage: state.tokenUsage,
      ...(error ? { error } : {}),
    }, userId);
  } catch {
    log(deps, job, { event: 'notification_failed', category: 'socket', terminal: false });
  }
}

export function createAnswerKeyProcessor(deps: AnswerKeyProcessorDependencies) {
  return async (job: AnswerKeyJob) => {
    const { assignmentId, questionPaperGenerationId, promptVersion, batch } = job.data;
    log(deps, job, { event: 'batch_started', questionCount: batch.questions.length, terminal: false });

    try {
      const assignment = await deps.store.loadAssignment(assignmentId);
      if (!assignment) {
        log(deps, job, { event: 'assignment_missing', terminal: true });
        return { success: false, skipped: true };
      }
      if ((assignment.generationId ?? 'legacy') !== questionPaperGenerationId) {
        log(deps, job, { event: 'generation_superseded', terminal: true });
        return { success: false, superseded: true };
      }
      if (promptVersion !== ANSWER_KEY_PROMPT_VERSION) {
        log(deps, job, { event: 'prompt_version_mismatch', expectedVersion: ANSWER_KEY_PROMPT_VERSION, terminal: true });
        return { success: false, incompatiblePromptVersion: true };
      }

      const currentState = await deps.store.loadAnswerKey(assignmentId, questionPaperGenerationId);
      if (!currentState) {
        log(deps, job, { event: 'answer_key_missing', terminal: true });
        return { success: false, skipped: true };
      }
      if (currentState.questionPaperGenerationId !== questionPaperGenerationId || currentState.promptVersion !== promptVersion) {
        log(deps, job, { event: 'answer_key_incompatible_state', terminal: true });
        return { success: false, incompatibleState: true };
      }

      // Skip any question already completed — never regenerate unnecessarily.
      const pendingQuestions = filterPendingQuestions(batch.questions, currentState.items);
      if (pendingQuestions.length === 0) {
        log(deps, job, { event: 'batch_already_completed', skipped: true, terminal: true });
        if (isTerminalStatus(currentState.status)) {
          try { await deps.clearFallbackKey?.(job); } catch { /* best effort */ }
        }
        return { success: true, skipped: true };
      }

      if (currentState.status === 'pending') {
        await deps.store.markProcessing(assignmentId, questionPaperGenerationId, promptVersion);
      }

      const academicContext =
        job.data.academicContext ??
        currentState.academicContext ??
        buildAcademicContext({ instructions: assignment.instructions, fileData: assignment.fileData });
      const prompt = buildAnswerKeyPrompt(pendingQuestions, academicContext);
      const { text, usage } = await deps.generate(
        [prompt],
        answerKeyBatchSchema,
        { maxOutputTokens: batch.maxOutputTokens },
        job,
      );

      const validatedItems = parseAndValidateAnswerBatch(text, pendingQuestions, promptVersion);
      const batchUsage: AnswerKeyBatchUsage = {
        batchId: batch.batchId,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        usageAvailable: usage.available,
        estimatedOutputTokens: batch.estimatedOutputTokens,
        maxOutputTokens: batch.maxOutputTokens,
        completedAt: new Date(),
      };

      const saved = await deps.store.saveBatchAnswers({
        assignmentId,
        questionPaperGenerationId,
        promptVersion,
        batchId: batch.batchId,
        items: validatedItems,
        batchUsage,
      });

      if (saved) {
        await invalidate(deps, job, assignment.userId);
        emit(deps, job, assignment.userId, saved);
        if (isTerminalStatus(saved.status)) {
          try { await deps.clearFallbackKey?.(job); }
          catch { log(deps, job, { event: 'byok_cleanup_failed', category: 'cache', terminal: false }); }
        }
      }

      log(deps, job, {
        event: 'batch_completed',
        answeredCount: Object.keys(validatedItems).length,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        usageAvailable: usage.available,
        status: saved?.status ?? 'unknown',
        terminal: true,
      });

      return { success: true, answeredCount: Object.keys(validatedItems).length };
    } catch (error: unknown) {
      const failure = classifyFailure(error);
      const willRetry = failure.retryable && job.attemptsMade + 1 < maximumAttempts(job);
      const delay = willRetry ? retryDelay(job.attemptsMade + 1, failure, deps.random) : null;

      log(deps, job, {
        event: 'batch_attempt_failed',
        category: failure.category,
        httpStatus: failure.httpStatus ?? null,
        transient: failure.retryable,
        terminal: !willRetry,
        nextRetryDelayMs: delay,
      });

      if (!willRetry) throw new PermanentAssessmentError(failure);
      throw new AssessmentAttemptError(failure, delay!);
    }
  };
}

/**
 * Only marks unresolved questions in the batch as failed AFTER BullMQ confirms
 * the job reached its terminal 'failed' state. Never overwrites completed items
 * and never alters Assignment.status or Result.content.
 */
export async function handleAnswerKeyFailure(
  job: AnswerKeyJob,
  error: unknown,
  deps: AnswerKeyProcessorDependencies,
) {
  if (await job.getState() !== 'failed') return;

  const { assignmentId, questionPaperGenerationId, promptVersion, batch } = job.data;
  const failure = classifyFailure(error);
  const assignment = await deps.store.loadAssignment(assignmentId);
  if (!assignment || (assignment.generationId ?? 'legacy') !== questionPaperGenerationId) return;

  const saved = await deps.store.markBatchFailed({
    assignmentId,
    questionPaperGenerationId,
    promptVersion,
    batchId: batch.batchId,
    questionIds: batch.questions.map(q => q.questionId),
    failureCategory: failure.category,
  });

  if (saved) {
    await invalidate(deps, job, assignment.userId);
    emit(deps, job, assignment.userId, saved, `Some answers failed to generate (${failure.category}).`);
    if (isTerminalStatus(saved.status)) {
      try { await deps.clearFallbackKey?.(job); }
      catch { log(deps, job, { event: 'byok_cleanup_failed', category: 'cache', terminal: false }); }
    }
  }

  log(deps, job, {
    event: 'batch_failed_terminal',
    category: failure.category,
    httpStatus: failure.httpStatus ?? null,
    status: saved?.status ?? 'unknown',
    terminal: true,
  });
}
