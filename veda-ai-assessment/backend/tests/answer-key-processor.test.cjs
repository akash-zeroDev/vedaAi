const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GoogleGenerativeAIFetchError } = require('@google/generative-ai');
const { ANSWER_KEY_PROMPT_VERSION } = require('../src/utils/answerKeyPromptBuilder');
const { createAnswerKeyProcessor, handleAnswerKeyFailure } = require('../src/workers/answerKeyProcessor');
const { AssessmentAttemptError, PermanentAssessmentError } = require('../src/utils/assessmentRetry');

function makeJob(overrides = {}) {
  return {
    id: 'ak-job-1',
    attemptsMade: 0,
    opts: { attempts: 3 },
    getState: async () => 'failed',
    data: {
      assignmentId: 'assign-1',
      questionPaperGenerationId: 'gen-1',
      promptVersion: ANSWER_KEY_PROMPT_VERSION,
      batch: {
        batchId: 'compact-0',
        bucket: 'compact',
        totalMarks: 2,
        estimatedInputTokens: 100,
        estimatedOutputTokens: 150,
        maxOutputTokens: 1024,
        questions: [{
          questionId: 'S1-Q1',
          globalNumber: 1,
          sectionIndex: 0,
          questionIndex: 0,
          questionType: 'mcq',
          classificationSource: 'metadata',
          isMultiCorrect: false,
          marks: 2,
          questionText: 'SI unit of force?',
          options: ['Joule', 'Newton', 'Watt', 'Pascal'],
        }],
      },
      ...overrides,
    },
  };
}

function makeHarness(overrides = {}) {
  const events = [];
  const logs = [];
  let cleared = 0;
  let invalidated = 0;
  let generateCalls = 0;

  const state = {
    assignment: { _id: 'assign-1', userId: 'user-1', generationId: 'gen-1', status: 'completed' },
    answerKey: {
      status: 'pending',
      questionPaperGenerationId: 'gen-1',
      promptVersion: ANSWER_KEY_PROMPT_VERSION,
      totalQuestions: 2,
      completedCount: 0,
      totalBatches: 2,
      completedBatches: [],
      failedBatches: [],
      failedQuestionIds: [],
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: false },
      batchUsage: {},
      items: {},
      updatedAt: new Date(),
    },
    ...overrides,
  };

  const store = {
    loadAssignment: async () => state.assignment,
    loadAnswerKey: async () => state.answerKey,
    markProcessing: async () => { if (state.answerKey) state.answerKey.status = 'processing'; },
    saveBatchAnswers: async ({ batchId, items, batchUsage }) => {
      for (const [id, item] of Object.entries(items)) {
        // Non-overwriting guard: completed items are immutable
        if (state.answerKey.items[id]?.status === 'completed') continue;
        state.answerKey.items[id] = item;
      }
      state.answerKey.completedBatches = Array.from(new Set([...state.answerKey.completedBatches, batchId]));
      state.answerKey.failedBatches = state.answerKey.failedBatches.filter(b => b !== batchId);
      const completedIds = Object.values(state.answerKey.items).filter(i => i.status === 'completed').map(i => i.questionId);
      state.answerKey.failedQuestionIds = state.answerKey.failedQuestionIds.filter(id => !completedIds.includes(id));
      state.answerKey.completedCount = completedIds.length;
      state.answerKey.batchUsage[batchId] = batchUsage;
      state.answerKey.tokenUsage = {
        inputTokens: state.answerKey.tokenUsage.inputTokens + batchUsage.inputTokens,
        outputTokens: state.answerKey.tokenUsage.outputTokens + batchUsage.outputTokens,
        totalTokens: state.answerKey.tokenUsage.totalTokens + batchUsage.totalTokens,
        usageAvailable: state.answerKey.tokenUsage.usageAvailable || batchUsage.usageAvailable,
      };
      const resolved = new Set([...state.answerKey.completedBatches, ...state.answerKey.failedBatches]).size;
      state.answerKey.status = state.answerKey.completedCount >= state.answerKey.totalQuestions
        ? 'completed'
        : (resolved >= state.answerKey.totalBatches ? 'partial' : 'processing');
      return state.answerKey;
    },
    markBatchFailed: async ({ batchId, questionIds }) => {
      const unresolved = questionIds.filter(id => state.answerKey.items[id]?.status !== 'completed');
      if (unresolved.length === 0) return state.answerKey;
      state.answerKey.failedBatches = Array.from(new Set([...state.answerKey.failedBatches, batchId]));
      state.answerKey.failedQuestionIds = Array.from(new Set([...state.answerKey.failedQuestionIds, ...unresolved]));
      state.answerKey.completedCount = Object.values(state.answerKey.items).filter(i => i.status === 'completed').length;
      const resolved = new Set([...state.answerKey.completedBatches, ...state.answerKey.failedBatches]).size;
      state.answerKey.status = resolved >= state.answerKey.totalBatches
        ? (state.answerKey.completedCount > 0 ? 'partial' : 'failed')
        : 'processing';
      return state.answerKey;
    },
  };

  const deps = {
    store,
    generate: async () => {
      generateCalls++;
      return {
        text: JSON.stringify({
          answers: [{ questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [2], answer: 'Newton is the SI unit of force.' }],
        }),
        tokenUsage: 150,
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150, available: true },
      };
    },
    invalidate: async () => { invalidated++; },
    clearFallbackKey: async () => { cleared++; },
    emit: (event, payload, userId) => { events.push({ event, payload, userId }); },
    log: fields => { logs.push(fields); },
    random: () => 0,
  };

  return { state, deps, events, logs, getStats: () => ({ cleared, invalidated, generateCalls }) };
}

test('processor saves answers, tracks input/output/total tokens, invalidates cache, and emits event', async () => {
  const h = makeHarness();
  const processor = createAnswerKeyProcessor(h.deps);
  const res = await processor(makeJob());

  assert.deepEqual(res, { success: true, answeredCount: 1 });
  assert.equal(h.state.answerKey.items['S1-Q1'].status, 'completed');
  assert.deepEqual(h.state.answerKey.items['S1-Q1'].correctOptionNumbers, [2]);
  assert.deepEqual(h.state.answerKey.tokenUsage, {
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    usageAvailable: true,
  });
  assert.equal(h.state.answerKey.status, 'processing');
  assert.equal(h.state.assignment.status, 'completed');
  assert.equal(h.getStats().invalidated, 1);
  assert.equal(h.getStats().cleared, 0); // not terminal yet
  assert.equal(h.events[0].event, 'answer-key:updated');
});

test('processor skips Gemini call completely when all batch questions are already completed', async () => {
  const h = makeHarness();
  h.state.answerKey.items['S1-Q1'] = { questionId: 'S1-Q1', status: 'completed', answer: 'Already done' };
  const processor = createAnswerKeyProcessor(h.deps);
  const res = await processor(makeJob());

  assert.equal(res.skipped, true);
  assert.equal(h.getStats().generateCalls, 0);
});

test('processor ignores superseded generationId and mismatched promptVersion without writing', async () => {
  const h = makeHarness();
  const processor = createAnswerKeyProcessor(h.deps);

  const superseded = await processor(makeJob({ questionPaperGenerationId: 'old-gen' }));
  assert.equal(superseded.superseded, true);
  assert.equal(h.getStats().generateCalls, 0);

  const mismatch = await processor(makeJob({ promptVersion: '0.9.0' }));
  assert.equal(mismatch.incompatiblePromptVersion, true);
  assert.equal(h.getStats().generateCalls, 0);
});

test('failed batch never overwrites completed answers, marks partial, keeps paper completed, and clears BYOK when terminal', async () => {
  const h = makeHarness();
  h.state.answerKey.items['S1-Q1'] = { questionId: 'S1-Q1', status: 'completed', answer: 'Saved safely' };
  h.state.answerKey.completedBatches = ['compact-0'];
  h.state.answerKey.completedCount = 1;

  // Batch 1 fails with S1-Q2 while mistakenly listing S1-Q1 too — S1-Q1 must stay completed!
  const failingBatchJob = makeJob({
    batch: {
      batchId: 'derivation-0',
      bucket: 'derivation',
      totalMarks: 5,
      estimatedInputTokens: 120,
      estimatedOutputTokens: 1200,
      maxOutputTokens: 4096,
      questions: [
        { questionId: 'S1-Q1', marks: 2 },
        { questionId: 'S1-Q2', marks: 5 },
      ],
    },
  });

  await handleAnswerKeyFailure(failingBatchJob, new PermanentAssessmentError({ category: 'daily_quota', retryable: false }), h.deps);

  assert.equal(h.state.assignment.status, 'completed'); // question paper preserved!
  assert.equal(h.state.answerKey.items['S1-Q1'].status, 'completed');
  assert.equal(h.state.answerKey.items['S1-Q1'].answer, 'Saved safely');
  assert.deepEqual(h.state.answerKey.failedQuestionIds, ['S1-Q2']);
  assert.equal(h.state.answerKey.status, 'partial');
  assert.equal(h.getStats().cleared, 1); // terminal partial state clears BYOK key
});

test('transient 503 throws AssessmentAttemptError to retry without marking failed', async () => {
  const h = makeHarness();
  h.deps.generate = async () => {
    throw new GoogleGenerativeAIFetchError('Unavailable', 503, 'Service Unavailable');
  };
  const processor = createAnswerKeyProcessor(h.deps);
  await assert.rejects(processor(makeJob()), error => error instanceof AssessmentAttemptError);
  assert.equal(h.state.answerKey.failedQuestionIds.length, 0);
  assert.equal(h.state.assignment.status, 'completed');
});
