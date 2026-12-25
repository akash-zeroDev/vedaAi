const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyQuestion,
  classifyAndBatchQuestions,
  filterPendingQuestions,
  estimateQuestionTokens,
} = require('../src/utils/answerKeyBatcher');
const { refineAndTagAssessment } = require('../src/utils/questionRefiner');

test('metadata takes strict priority over options and text cues, and marks never determine type', () => {
  // Explicit Short Answer stays short even with high marks or calculation words
  const shortWithHighMarks = classifyQuestion({
    sectionTypeMetadata: 'Short Answer',
    questionText: 'Calculate the force for 5 kg mass.',
    options: undefined,
  });
  assert.equal(shortWithHighMarks.questionType, 'short');
  assert.equal(shortWithHighMarks.classificationSource, 'metadata');

  // Explicit Multiple Correct vs Single Correct
  const singleMcq = classifyQuestion({
    sectionTypeMetadata: 'Single Correct',
    questionText: 'Which is prime?',
    options: ['2', '4', '6', '8'],
  });
  assert.equal(singleMcq.questionType, 'mcq');
  assert.equal(singleMcq.isMultiCorrect, false);

  const multiMcq = classifyQuestion({
    sectionTypeMetadata: 'Multiple Correct',
    questionText: 'Which are prime?',
    options: ['2', '3', '4', '6'],
  });
  assert.equal(multiMcq.questionType, 'mcq');
  assert.equal(multiMcq.isMultiCorrect, true);

  // Ambiguous question with no metadata, no options, no intent cue defaults to 'short'
  const fallback = classifyQuestion({
    questionText: 'Comment on the observed trend in the experiment.',
  });
  assert.equal(fallback.questionType, 'short');
  assert.equal(fallback.classificationSource, 'default');
});

test('marks never classify question type even across extreme mark values in a paper', () => {
  const paper = refineAndTagAssessment({
    sections: [
      {
        sectionTitle: 'Section A',
        instructions: 'Answer all.',
        questions: [
          { questionText: 'Comment on the observation.', difficulty: 'Easy', marks: 1 },
          { questionText: 'Comment on the observation.', difficulty: 'Medium', marks: 5 },
          { questionText: 'Comment on the observation.', difficulty: 'Hard', marks: 10 },
        ],
      },
    ],
  });
  const batches = classifyAndBatchQuestions(paper, [{ type: 'General', count: 3, marks: 16 }]);
  const all = batches.flatMap(b => b.questions);
  assert.equal(all.length, 3);
  for (const q of all) {
    assert.equal(q.questionType, 'short');
    assert.equal(q.classificationSource, 'default');
  }
});

test('adaptive batching splits below count caps based on marks, complexity, and estimated output tokens', () => {
  const longComplex = (n) => ({
    questionText: `Explain (a) the mechanism and (b) the thermodynamic implications of $\\frac{dQ}{dt} = -kA\\frac{dT}{dx}$ across composite walls in scenario ${n} with boundary conditions $\\sqrt{x^2 + y^2}$ and $\\int_0^L f(x) dx$.`,
    difficulty: 'Hard',
    marks: 5,
  });

  const paper = refineAndTagAssessment({
    sections: [
      {
        sectionTitle: 'Section A',
        instructions: 'Long theoretical',
        questions: [longComplex(1), longComplex(2), longComplex(3), longComplex(4)],
      },
      {
        sectionTitle: 'Section B',
        instructions: 'Derivations',
        questions: [
          { questionText: 'Derive the expression for electric field due to a dipole on its axial line.', difficulty: 'Hard', marks: 5 },
          { questionText: 'Derive the lens maker formula for a thin convex lens.', difficulty: 'Hard', marks: 5 },
        ],
      },
    ],
  });

  const batches = classifyAndBatchQuestions(paper, [
    { type: 'Long Theoretical', count: 4, marks: 20 },
    { type: 'Derivation', count: 2, marks: 10 },
  ]);

  const theoryBatches = batches.filter(b => b.bucket === 'theory');
  const derivationBatches = batches.filter(b => b.bucket === 'derivation');

  // Four 5-mark complex long questions (20 marks total) MUST split below the cap of 4
  assert.ok(theoryBatches.length >= 2);
  for (const batch of theoryBatches) {
    assert.ok(batch.totalMarks <= 14);
    assert.ok(batch.maxOutputTokens >= 2048 && batch.maxOutputTokens <= 6144);
  }

  // Derivations are always isolated 1 per call
  assert.equal(derivationBatches.length, 2);
  assert.equal(derivationBatches[0].questions.length, 1);
  assert.equal(derivationBatches[1].questions.length, 1);

  // Higher complexity increases estimated output tokens
  const simpleEst = estimateQuestionTokens({ questionType: 'short', marks: 2, questionText: 'Define inertia.' });
  const complexEst = estimateQuestionTokens({ questionType: 'short', marks: 5, questionText: longComplex(1).questionText });
  assert.ok(complexEst.estimatedOutputTokens > simpleEst.estimatedOutputTokens);
});

test('filterPendingQuestions skips completed items and keeps missing or failed items', () => {
  const qs = [
    { questionId: 'S1-Q1' },
    { questionId: 'S1-Q2' },
    { questionId: 'S1-Q3' },
  ];
  const existing = {
    'S1-Q1': { questionId: 'S1-Q1', status: 'completed' },
    'S1-Q2': { questionId: 'S1-Q2', status: 'failed' },
  };
  const pending = filterPendingQuestions(qs, existing);
  assert.deepEqual(pending.map(q => q.questionId), ['S1-Q2', 'S1-Q3']);
});

test('refineAndTagAssessment deterministically assigns IDs and normalizes delimiters without dropping text', () => {
  const refined = refineAndTagAssessment({
    sections: [
      {
        sectionTitle: 'Section A',
        instructions: 'Attempt all.',
        questions: [
          { questionText: 'Compute $ x^2 + 1 $\\nShow steps.', difficulty: 'Easy', marks: 2, options: [' $ 1 $ ', ' $ 2 $ '] },
        ],
      },
    ],
  });
  const q = refined.sections[0].questions[0];
  assert.equal(q.questionId, 'S1-Q1');
  assert.equal(q.globalNumber, 1);
  assert.equal(q.questionText, 'Compute $x^2 + 1$\nShow steps.');
  assert.deepEqual(q.options, ['$1$', '$2$']);
});
