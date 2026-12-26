import { Queue } from 'bullmq';
import redisClient from '../config/redis';
import { ASSESSMENT_JOB_OPTIONS } from '../utils/assessmentRetry';
import type { AnswerKeyBatch } from '../utils/answerKeyBatcher';
import type { AcademicContext } from '../utils/academicContext';

export interface AnswerKeyJobData {
  assignmentId: string;
  questionPaperGenerationId: string;
  promptVersion: string;
  academicContext?: AcademicContext;
  batch: AnswerKeyBatch;
}

export const answerKeyQueue = new Queue<AnswerKeyJobData>('answer-key-generation', {
  connection: redisClient,
  defaultJobOptions: ASSESSMENT_JOB_OPTIONS,
});

export function answerKeyJobId(
  assignmentId: string,
  questionPaperGenerationId: string,
  promptVersion: string,
  batchId: string,
  dedupeSuffix?: string,
): string {
  const base = `ak-${assignmentId}-${questionPaperGenerationId}-${promptVersion}-${batchId}`.replace(/[:]/g, '_');
  return dedupeSuffix ? `${base}-${dedupeSuffix}` : base;
}

export async function addAnswerKeyBatchJobs(jobs: AnswerKeyJobData[], options?: { dedupeSuffix?: string }) {
  if (jobs.length === 0) return [];
  return await answerKeyQueue.addBulk(
    jobs.map(data => ({
      name: 'generate-batch',
      data,
      opts: {
        ...ASSESSMENT_JOB_OPTIONS,
        jobId: answerKeyJobId(
          data.assignmentId,
          data.questionPaperGenerationId,
          data.promptVersion,
          data.batch.batchId,
          options?.dedupeSuffix,
        ),
      },
    })),
  );
}
