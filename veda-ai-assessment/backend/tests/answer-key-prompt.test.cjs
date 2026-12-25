const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  ANSWER_KEY_PROMPT_VERSION,
  buildAnswerKeyPrompt,
  parseAndValidateAnswerBatch,
} = require('../src/utils/answerKeyPromptBuilder');

const singleMcq = {
  questionId: 'S1-Q1',
  globalNumber: 1,
  sectionIndex: 0,
  questionIndex: 0,
  questionType: 'mcq',
  classificationSource: 'metadata',
  isMultiCorrect: false,
  marks: 2,
  questionText: 'What is the SI unit of force?',
  options: ['Joule', 'Newton', 'Watt', 'Pascal'],
};

const multiMcq = {
  questionId: 'S1-Q2',
  globalNumber: 2,
  sectionIndex: 0,
  questionIndex: 1,
  questionType: 'mcq',
  classificationSource: 'metadata',
  isMultiCorrect: true,
  marks: 4,
  questionText: 'Which of the following are prime numbers?',
  options: ['2', '4', '5', '9'],
};

test('prompt includes required Graphite rules, marks depth guidelines, and units rule', () => {
  const prompt = buildAnswerKeyPrompt([singleMcq, multiMcq]);
  assert.match(prompt, /Never unnecessarily expand a short answer/);
  assert.match(prompt, /Never shorten a long theoretical answer just to save tokens/);
  assert.match(prompt, /Match answer depth to the marks allocated/);
  assert.match(prompt, /Never fabricate numerical values or intermediate steps/);
  assert.match(prompt, /correctOptionNumbers/);
  assert.match(prompt, /single_correct/);
  assert.match(prompt, /multiple_correct/);
  assert.match(prompt, /NEVER use \\text\{\} for units/);
  assert.match(prompt, /2 marks: Direct, concise answer/);
  assert.match(prompt, /5 marks: Complete answer/);
  assert.ok(ANSWER_KEY_PROMPT_VERSION);
});

test('parseAndValidateAnswerBatch accepts valid Single Correct and Multiple Correct MCQs', () => {
  const raw = JSON.stringify({
    answers: [
      { questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [2], answer: 'Newton is the SI unit of force ($1$ N = $1$ kg m/s$^2$).' },
      { questionId: 'S1-Q2', format: 'direct', correctOptionNumbers: [3, 1], answer: 'Both 2 and 5 have exactly two distinct divisors.' },
    ],
  });
  const result = parseAndValidateAnswerBatch(raw, [singleMcq, multiMcq]);
  assert.deepEqual(result['S1-Q1'].correctOptionNumbers, [2]);
  assert.deepEqual(result['S1-Q2'].correctOptionNumbers, [1, 3]);
  assert.equal(result['S1-Q1'].promptVersion, ANSWER_KEY_PROMPT_VERSION);
  assert.equal(result['S1-Q1'].status, 'completed');
});

test('parseAndValidateAnswerBatch rejects invalid MCQ bounds, duplicates, multi-select on single-correct, and missing IDs', () => {
  // Single-correct with 2 options
  assert.throws(() => parseAndValidateAnswerBatch(JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [1, 2], answer: 'Bad.' }],
  }), [singleMcq]), /exactly one option number/);

  // Out-of-range option number
  assert.throws(() => parseAndValidateAnswerBatch(JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [5], answer: 'Bad.' }],
  }), [singleMcq]), /invalid option number/);

  // Duplicate option numbers on multi-correct
  assert.throws(() => parseAndValidateAnswerBatch(JSON.stringify({
    answers: [{ questionId: 'S1-Q2', format: 'direct', correctOptionNumbers: [1, 1], answer: 'Bad.' }],
  }), [multiMcq]), /duplicate option numbers/);

  // Missing questionId
  assert.throws(() => parseAndValidateAnswerBatch(JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [2], answer: 'Only one.' }],
  }), [singleMcq, multiMcq]), /Missing answer key entry for S1-Q2/);

  // Empty answer text
  assert.throws(() => parseAndValidateAnswerBatch(JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'direct', correctOptionNumbers: [2], answer: '   ' }],
  }), [singleMcq]), /Empty answer text/);
});
