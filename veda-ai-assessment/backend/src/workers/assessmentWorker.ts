import { Worker } from 'bullmq';
import redisClient from '../config/redis';
import { SchemaType } from '@google/generative-ai';
import { io } from '../server';
import { generateAIContent } from '../utils/llmRouter';
import { assessmentBackoff, maximumAttempts } from '../utils/assessmentRetry';
import { assessmentStore } from './assessmentPersistence';
import { assessmentQueue } from '../queues/assessmentQueue';
import { addAnswerKeyBatchJobs } from '../queues/answerKeyQueue';
import { assignmentRoom } from '../utils/assignmentAccess';
import { byokKey } from '../services/assignment.service';
import { classifyAndBatchQuestions } from '../utils/answerKeyBatcher';
import { ANSWER_KEY_PROMPT_VERSION } from '../utils/answerKeyPromptBuilder';
import { buildAcademicContext } from '../utils/academicContext';
import { initializeAnswerKey } from './answerKeyPersistence';
import { createAssessmentProcessor, handleAssessmentFailure, reconcileFailedBatch, type ProcessorDependencies } from './assessmentProcessor';

const assignmentSchema = {
  type: SchemaType.OBJECT,
  properties: {
    sections: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          sectionTitle: { type: SchemaType.STRING },
          instructions: { type: SchemaType.STRING },
          questions: {
                type: SchemaType.ARRAY,
                items: {
                  type: SchemaType.OBJECT,
                  properties: {
                    questionText: { type: SchemaType.STRING },
                    difficulty: { type: SchemaType.STRING },
                    marks: { type: SchemaType.NUMBER },
                    options: {
                      type: SchemaType.ARRAY,
                      items: { type: SchemaType.STRING }
                    }
                  },
                  required: ["questionText", "difficulty", "marks", "options"]
                }
              }
            },
            required: ["sectionTitle", "instructions", "questions"]
          }
        }
      },
      required: ["sections"]
};

async function cacheOperation<T>(operation: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Cache operation timed out')), 2_000);
    })]);
  } finally { clearTimeout(timer); }
}

const dependencies: ProcessorDependencies = {
  store: assessmentStore,
  generate: async (contents, job) => {
    let fallbackKey: string | undefined;
    if (job) {
      try {
        const stored = await cacheOperation(redisClient.get(byokKey(job.data.assignmentId, job.data.generationId)));
        if (stored) fallbackKey = stored;
      } catch {
        // Cache outage must not prevent attempting generation with the server key.
      }
    }
    return generateAIContent(contents, assignmentSchema, fallbackKey);
  },
  clearFallbackKey: job => cacheOperation(redisClient.del(byokKey(job.data.assignmentId, job.data.generationId))),
  enqueueAnswerKey: async (job, assignment, content) => {
    const generationId = job.data.generationId;
    if (!generationId) return;
    const batches = classifyAndBatchQuestions(content, assignment.questionTypes ?? job.data.payload.questionTypes);
    const totalQuestions = batches.reduce((sum, batch) => sum + batch.questions.length, 0);
    if (totalQuestions === 0 || batches.length === 0) return;

    const academicContext = buildAcademicContext({
      instructions: assignment.instructions ?? job.data.payload.instructions,
      fileData: assignment.fileData ?? job.data.payload.fileData,
    });

    await initializeAnswerKey({
      assignmentId: job.data.assignmentId,
      questionPaperGenerationId: generationId,
      promptVersion: ANSWER_KEY_PROMPT_VERSION,
      academicContext,
      totalQuestions,
      totalBatches: batches.length,
    });
    await addAnswerKeyBatchJobs(
      batches.map(batch => ({
        assignmentId: job.data.assignmentId,
        questionPaperGenerationId: generationId,
        promptVersion: ANSWER_KEY_PROMPT_VERSION,
        academicContext,
        batch,
      })),
    );
  },
  invalidate: (id, userId) => cacheOperation(redisClient.del('assignments:all', `assignments:user:${userId}`, `assignment:result:${id}`)),
  cacheResult: (job, content) => {
    const hash = job.data.payload.llmHash;
    return hash ? cacheOperation(redisClient.set(`llm_cache:${hash}`, JSON.stringify(content), 'EX', 2592000)) : Promise.resolve();
  },
  emit: (event, payload, userId) => { io.to(assignmentRoom(userId)).emit(event, payload); },
  log: fields => { console.log(JSON.stringify({ component: 'assessment-worker', ...fields })); },
};

export const assessmentWorker = new Worker('assessment-generation', createAssessmentProcessor(dependencies), {
  connection: redisClient,
  concurrency: 2,
  settings: { backoffStrategy: assessmentBackoff },
});

assessmentWorker.on('failed', (job, error) => {
  if (!job) return;
  void handleAssessmentFailure(job, error, dependencies).catch(() => {
    dependencies.log({ event: 'terminal_status_sync_failed', jobId: job.id, assignmentId: job.data.assignmentId,
      attempt: job.attemptsMade, maxAttempts: maximumAttempts(job), category: 'persistence', outcome: 'reconciliation_required' });
  });
});

// Avoid the default unhandled EventEmitter error, and never print raw Redis/SDK errors.
assessmentWorker.on('error', () => {
  dependencies.log({ event: 'worker_error', category: 'queue_infrastructure', outcome: 'worker_waiting_for_recovery' });
});

let reconciling = false;
let failedOffset = 0;
async function reconcile() {
  if (reconciling) return;
  reconciling = true;
  try { failedOffset = await reconcileFailedBatch(assessmentQueue, dependencies, failedOffset); }
  catch { dependencies.log({ event: 'terminal_reconciliation_unavailable', category: 'queue_infrastructure' }); }
  finally { reconciling = false; }
}
assessmentWorker.on('ready', () => { void reconcile(); });
const reconciliationTimer = setInterval(() => { void reconcile(); }, 60_000);
reconciliationTimer.unref();
assessmentWorker.on('closed', () => { clearInterval(reconciliationTimer); });
