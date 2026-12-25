import { Worker } from 'bullmq';
import redisClient from '../config/redis';
import { io } from '../server';
import { generateAIContentWithUsage } from '../utils/llmRouter';
import { assessmentBackoff, maximumAttempts } from '../utils/assessmentRetry';
import { assignmentRoom } from '../utils/assignmentAccess';
import { byokKey } from '../services/assignment.service';
import { answerKeyStore } from './answerKeyPersistence';
import {
  createAnswerKeyProcessor,
  handleAnswerKeyFailure,
  type AnswerKeyProcessorDependencies,
} from './answerKeyProcessor';
import type { AnswerKeyJobData } from '../queues/answerKeyQueue';

async function cacheOperation<T>(operation: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Cache operation timed out')), 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const dependencies: AnswerKeyProcessorDependencies = {
  store: answerKeyStore,
  generate: async (contents, schema, options, job) => {
    let fallbackKey: string | undefined;
    if (job) {
      try {
        const stored = await cacheOperation(
          redisClient.get(byokKey(job.data.assignmentId, job.data.questionPaperGenerationId)),
        );
        if (stored) fallbackKey = stored;
      } catch {
        // Cache outage must not stop generation with the primary key.
      }
    }
    return generateAIContentWithUsage(contents, schema, fallbackKey, options);
  },
  clearFallbackKey: job => cacheOperation(
    redisClient.del(byokKey(job.data.assignmentId, job.data.questionPaperGenerationId)),
  ),
  invalidate: (id, userId) => cacheOperation(
    redisClient.del(`assignments:user:${userId}`, `assignment:result:${id}`),
  ),
  emit: (event, payload, userId) => {
    io.to(assignmentRoom(userId)).emit(event, payload);
  },
  log: fields => {
    console.log(JSON.stringify({ component: 'answer-key-worker', ...fields }));
  },
};

export const answerKeyWorker = new Worker<AnswerKeyJobData>(
  'answer-key-generation',
  createAnswerKeyProcessor(dependencies),
  {
    connection: redisClient,
    concurrency: 2,
    settings: { backoffStrategy: assessmentBackoff },
  },
);

answerKeyWorker.on('failed', (job, error) => {
  if (!job) return;
  void handleAnswerKeyFailure(job, error, dependencies).catch(() => {
    dependencies.log({
      event: 'terminal_status_sync_failed',
      jobId: job.id,
      assignmentId: job.data.assignmentId,
      batchId: job.data.batch.batchId,
      attempt: job.attemptsMade,
      maxAttempts: maximumAttempts(job),
      category: 'persistence',
      outcome: 'reconciliation_required',
    });
  });
});

answerKeyWorker.on('error', () => {
  dependencies.log({
    event: 'worker_error',
    category: 'queue_infrastructure',
    outcome: 'worker_waiting_for_recovery',
  });
});
