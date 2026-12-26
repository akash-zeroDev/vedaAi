const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildStructuredPrompt, parseAIResponse } = require('../src/utils/promptBuilder');
const {
  refineAndTagAssessment,
  hasCorruptedLatexControlChars,
  assessmentHasCorruptedLatex,
} = require('../src/utils/questionRefiner');
const {
  calculateAssessmentMarks,
  isIntegerNumericAnswer,
  roundMarks,
} = require('../src/utils/marks');
const { classifyQuestion, classifyAndBatchQuestions } = require('../src/utils/answerKeyBatcher');
const {
  ANSWER_KEY_PROMPT_VERSION,
  buildAnswerKeyPrompt,
  parseAndValidateAnswerBatch,
} = require('../src/utils/answerKeyPromptBuilder');
const { createAssessmentProcessor } = require('../src/workers/assessmentProcessor');
const { PermanentAssessmentError } = require('../src/utils/assessmentRetry');

test('properly JSON-escaped LaTeX survives parsing and refinement without losing commands or corrupting \\nu', () => {
  const validModelJson = JSON.stringify({
    sections: [{
      sectionTitle: 'Section E',
      instructions: 'Derivations.',
      questions: [{
        questionText: 'Using relaxation time $\\tau$, resistivity $\\rho$, frequency $\\nu$, and $a \\times b = \\frac{1}{2}$, derive Ohm law.\\nShow all steps.',
        difficulty: 'Hard',
        marks: 3,
        options: [],
      }],
    }],
  });

  const parsed = parseAIResponse(validModelJson);
  const refined = refineAndTagAssessment(parsed);
  const q = refined.sections[0].questions[0].questionText;

  assert.equal(assessmentHasCorruptedLatex(refined), false);
  assert.ok(q.includes('$\\tau$'));
  assert.ok(q.includes('$\\rho$'));
  assert.ok(q.includes('$\\nu$'));
  assert.ok(q.includes('\\times'));
  assert.ok(q.includes('\\frac{1}{2}'));
  assert.ok(q.includes('Ohm law.\nShow all steps.'));
});

test('malformed single-backslash JSON LaTeX control chars inside math are detected, while prose tabs are ignored', () => {
  // Simulates JSON.parse decoding "\tau" -> TAB+"au", "\rho" -> CR+"ho", "\frac" -> FF+"rac"
  assert.equal(hasCorruptedLatexControlChars('relaxation time $\tau$'), true);
  assert.equal(hasCorruptedLatexControlChars('resistivity $\rho$'), true);
  assert.equal(hasCorruptedLatexControlChars('product $a \times b$'), true);
  assert.equal(hasCorruptedLatexControlChars('fraction $\frac{1}{2}$'), true);

  // Valid prose tab outside math delimiters is NOT falsely flagged
  assert.equal(hasCorruptedLatexControlChars('Column A\tColumn B with $\\tau$'), false);

  const badAnswerJson = JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'steps', answer: 'Relaxation time is $\tau$ and resistivity is $\rho$.' }],
  });
  const q = {
    questionId: 'S1-Q1',
    globalNumber: 1,
    sectionIndex: 0,
    questionIndex: 0,
    questionType: 'derivation',
    classificationSource: 'metadata',
    canonicalTypeLabel: 'Derivation',
    marks: 3,
    questionText: 'Derive conductivity.',
  };
  assert.throws(() => parseAndValidateAnswerBatch(badAnswerJson, [q]), /Corrupted LaTeX control characters/);
});

test('fractional marks calculation detects the 14 vs 28 mismatch without float drift', () => {
  const samplePaper = {
    sections: [
      { sectionTitle: 'Section A', instructions: '', questions: [{ questionText: 'Q1', difficulty: 'Easy', marks: 1 }, { questionText: 'Q2', difficulty: 'Easy', marks: 1 }, { questionText: 'Q3', difficulty: 'Easy', marks: 1 }] },
      { sectionTitle: 'Section B', instructions: '', questions: [{ questionText: 'Q4', difficulty: 'Easy', marks: 1 }, { questionText: 'Q5', difficulty: 'Easy', marks: 1 }, { questionText: 'Q6', difficulty: 'Easy', marks: 1 }] },
      { sectionTitle: 'Section C', instructions: '', questions: [{ questionText: 'Q7', difficulty: 'Easy', marks: 1 }, { questionText: 'Q8', difficulty: 'Easy', marks: 1 }] },
      { sectionTitle: 'Section D', instructions: '', questions: [{ questionText: 'Q9', difficulty: 'Hard', marks: 1.5 }, { questionText: 'Q10', difficulty: 'Hard', marks: 1.5 }] },
      { sectionTitle: 'Section E', instructions: '', questions: [{ questionText: 'Q11', difficulty: 'Hard', marks: 1.5 }, { questionText: 'Q12', difficulty: 'Hard', marks: 1.5 }] },
    ],
  };

  const audit = calculateAssessmentMarks(samplePaper, 28);
  assert.deepEqual(audit.sectionTotals, [3, 3, 2, 3, 3]);
  assert.equal(audit.actualTotalMarks, 14);
  assert.equal(audit.requestedTotalMarks, 28);
  assert.equal(audit.isMismatch, true);
  assert.equal(audit.difference, -14);

  const exactAudit = calculateAssessmentMarks(samplePaper, 14);
  assert.equal(exactAudit.isMismatch, false);
  assert.equal(roundMarks(0.1 + 0.2), 0.3);
});

test('buildStructuredPrompt disambiguates per-question marks vs section total and instructs JSON-safe LaTeX escaping', () => {
  const prompt = buildStructuredPrompt({
    questionTypes: [
      { type: 'Single Correct', count: 3, marks: 2 },
      { type: 'Derivation', count: 2, marks: 3 },
      { type: 'Numerical Answer Type', count: 2, marks: 2 },
    ],
    totalQuestions: 7,
    totalMarks: 16,
  });

  assert.match(prompt, /3x Single Correct \(2 marks each, 6 marks total\)/);
  assert.match(prompt, /2x Derivation \(3 marks each, 6 marks total\)/);
  assert.match(prompt, /2x Numerical Answer Type \(2 marks each, 4 marks total\)/);
  assert.match(prompt, /DOUBLE backslash/);
  assert.match(prompt, /Numerical Answer Type/);
  assert.match(prompt, /what is held constant/);
});

test('Stage 1 processor rejects a newly generated paper with mismatched total marks (14 vs 28)', async () => {
  const saved = [];
  const deps = {
    store: {
      loadAssignment: async () => ({ _id: 'a1', userId: 'u1', status: 'pending', generationId: 'g1' }),
      loadResult: async () => null,
      saveResult: async (_id, _g, content) => { saved.push(content); return { _id: 'r1', content }; },
      transition: async (_id, _g, status) => ({ _id: 'a1', userId: 'u1', status, generationId: 'g1' }),
    },
    generate: async () => ({
      text: JSON.stringify({
        sections: [{
          sectionTitle: 'Section A',
          instructions: 'All compulsory.',
          questions: [
            { questionText: 'Q1', difficulty: 'Easy', marks: 1.5, options: [] },
            { questionText: 'Q2', difficulty: 'Easy', marks: 1.5, options: [] },
          ],
        }],
      }),
      tokenUsage: 50,
    }),
    invalidate: async () => {},
    emit: () => {},
    log: () => {},
  };

  const processor = createAssessmentProcessor(deps);
  await assert.rejects(
    processor({
      id: 'j1',
      attemptsMade: 0,
      opts: { attempts: 3 },
      data: {
        assignmentId: 'a1',
        generationId: 'g1',
        payload: {
          questionTypes: [{ type: 'Short Answer', count: 2, marks: 3 }],
          totalQuestions: 2,
          totalMarks: 6,
        },
      },
    }),
    err => err instanceof PermanentAssessmentError && err.failure.category === 'marks_mismatch',
  );
  assert.equal(saved.length, 0);
});

test('Integer Type accepts decimals/fractions while Integer-Only validates final integer value only', () => {
  // General "Integer Type" accepts decimals & fractions without validationIssue
  const generalIntType = classifyQuestion({ sectionTypeMetadata: 'Integer Type', questionText: 'Find current for 2.5 V across 2 ohm.' });
  assert.equal(generalIntType.questionType, 'numerical');
  assert.equal(generalIntType.integerOnly, false);
  assert.equal(generalIntType.canonicalTypeLabel, 'Integer Type');

  // Explicit "Integer-Only" requires integer final value
  const strictIntCls = classifyQuestion({ sectionTypeMetadata: 'Integer-Only', questionText: 'Find current for 1.5 V across 0.5 ohm.' });
  assert.equal(strictIntCls.questionType, 'numerical');
  assert.equal(strictIntCls.integerOnly, true);
  assert.equal(strictIntCls.canonicalTypeLabel, 'Integer-Only');

  const numericalCls = classifyQuestion({ sectionTypeMetadata: 'Numerical Answer Type', questionText: 'Find current.' });
  assert.equal(numericalCls.questionType, 'numerical');
  assert.equal(numericalCls.integerOnly, false);
  assert.equal(numericalCls.canonicalTypeLabel, 'Numerical Answer Type');

  // Helper checks final value only
  assert.equal(isIntegerNumericAnswer('3'), true);
  assert.equal(isIntegerNumericAnswer('1.25'), false);
  assert.equal(isIntegerNumericAnswer('3/2'), false);
  assert.equal(isIntegerNumericAnswer('4/2'), true);

  const strictQuestion = {
    questionId: 'S1-Q1',
    globalNumber: 1,
    sectionIndex: 0,
    questionIndex: 0,
    questionType: 'numerical',
    classificationSource: 'metadata',
    integerOnly: true,
    canonicalTypeLabel: 'Integer-Only',
    marks: 1,
    questionText: 'For $V = 2.5$ V and $R = 2$ ohm, find $I$.',
  };

  // Exact fractional answer is NOT rounded — flagged with validationIssue on Integer-Only
  const fractionalResp = JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'steps', finalNumericValue: '1.25', answer: '$I = V/R = 2.5/2 = 1.25$ A' }],
  });
  const flagged = parseAndValidateAnswerBatch(fractionalResp, [strictQuestion]);
  assert.equal(flagged['S1-Q1'].finalNumericValue, '1.25');
  assert.match(flagged['S1-Q1'].validationIssue, /not an integer/i);

  // Decimals in question stem with integer final answer produce NO validationIssue
  const intResp = JSON.stringify({
    answers: [{ questionId: 'S1-Q1', format: 'steps', finalNumericValue: '3', answer: '$I = 3$ A' }],
  });
  const clean = parseAndValidateAnswerBatch(intResp, [strictQuestion]);
  assert.equal(clean['S1-Q1'].validationIssue, undefined);

  // General "Integer Type" accepts 1.25 without validationIssue
  const generalIntQ = { ...strictQuestion, integerOnly: false, canonicalTypeLabel: 'Integer Type' };
  const generalRes = parseAndValidateAnswerBatch(fractionalResp, [generalIntQ]);
  assert.equal(generalRes['S1-Q1'].validationIssue, undefined);
  assert.equal(generalRes['S1-Q1'].canonicalTypeLabel, 'Integer Type');
});

test('answer-key prompt v1.2.0 enforces scientific consistency, ambiguity flagging, and distinct derivation steps', () => {
  assert.equal(ANSWER_KEY_PROMPT_VERSION, '1.2.0');
  const paper = refineAndTagAssessment({
    sections: [
      { sectionTitle: 'Section A', instructions: '', questions: [{ questionText: 'Which affect drift speed?', difficulty: 'Medium', marks: 1, options: ['E', 'tau', 'A', 'color'] }] },
      { sectionTitle: 'Section B', instructions: '', questions: [{ questionText: 'Derive microscopic Ohm law.', difficulty: 'Hard', marks: 3, options: [] }] },
    ],
  });
  const batches = classifyAndBatchQuestions(paper, [
    { type: 'Multiple Correct', count: 1, marks: 1 },
    { type: 'Derivation', count: 1, marks: 3 },
  ]);
  const mcqBatch = batches.find(b => b.bucket === 'compact');
  const drvBatch = batches.find(b => b.bucket === 'derivation');

  const prompt = buildAnswerKeyPrompt([...mcqBatch.questions, ...drvBatch.questions]);
  assert.match(prompt, /ambiguityFlag/);
  assert.match(prompt, /ambiguityNote/);
  assert.match(prompt, /constant potential difference/);
  assert.match(prompt, /Markdown numbered list/);
  assert.match(prompt, /DOUBLE backslash/);

  const parsed = parseAndValidateAnswerBatch(
    JSON.stringify({
      answers: [
        {
          questionId: 'S1-Q1',
          format: 'direct',
          correctOptionNumbers: [1, 2, 3],
          ambiguityFlag: true,
          ambiguityNote: 'Question does not specify whether current I or potential difference V is held constant.',
          answer: 'At fixed $I$, $v_d = I/(neA)$ depends on $A$; in terms of field, $v_d = eE\\tau/m$.',
        },
        {
          questionId: 'S2-Q1',
          format: 'steps',
          answer: '1. $\\vec{v}_d = -\\frac{e\\tau}{m}\\vec{E}$.\n2. $\\vec{J} = -ne\\vec{v}_d = \\frac{ne^2\\tau}{m}\\vec{E}$.\n3. With $\\sigma = \\frac{ne^2\\tau}{m}$, $\\vec{J} = \\sigma\\vec{E}$.',
        },
      ],
    }),
    [...mcqBatch.questions, ...drvBatch.questions],
  );

  assert.equal(parsed['S1-Q1'].ambiguityFlag, true);
  assert.match(parsed['S1-Q1'].ambiguityNote, /constant/);
  assert.deepEqual(parsed['S1-Q1'].correctOptionNumbers, [1, 2, 3]);
  assert.equal(parsed['S2-Q1'].answer.split('\n').length, 3);
});

test('inline math pairs, \\nu/\\nabla/\\neq/\\not, literal \\\\n, and valid multiline math are preserved safely', () => {
  const input = {
    sections: [{
      sectionTitle: 'Section A',
      instructions: 'Line 1\\nShow steps.',
      questions: [{
        questionText: 'For a wire of length $L$ and cross-sectional area $A$ with $\\nu$, $\\nabla V$, $a \\neq b$, and $\\not\\in$:\\nProve: $$\\begin{aligned}\nE &= -\\nabla V \\\\\r\nJ &= \\sigma E\n\\end{aligned}$$',
        difficulty: 'Hard',
        marks: 2,
        options: [],
      }],
    }],
  };

  const refined = refineAndTagAssessment(input);
  const text = refined.sections[0].questions[0].questionText;

  // Two inline math spans MUST NOT merge into "$L$$and cross-sectional area$$A$"
  assert.ok(text.includes('length $L$ and cross-sectional area $A$'), `unexpected text: ${text}`);
  assert.ok(!text.includes('$$and'));

  // All \n-prefixed LaTeX commands stay intact
  assert.ok(text.includes('$\\nu$'));
  assert.ok(text.includes('$\\nabla V$'));
  assert.ok(text.includes('$a \\neq b$'));
  assert.ok(text.includes('$\\not\\in$'));

  // Literal \\n outside math becomes a real newline (even before a letter like "Prove")
  assert.ok(text.includes(':\\n'.replace('\\n', '\n') + 'Prove:'));

  // Valid multiline $$...$$ (including CRLF \r\n) is NOT flagged as corrupted LaTeX
  assert.equal(hasCorruptedLatexControlChars('$$a = 1\r\nb = 2$$'), false);
  assert.equal(hasCorruptedLatexControlChars('$$a = 1\nb = 2$$'), false);
  assert.equal(assessmentHasCorruptedLatex(refined), false);
});

test('partial replacement failure (3/12) and subsequent regeneration preserve original 12-answer backup until replacement completes', async t => {
  const Result = require('../src/models/Result').default;
  const Assignment = require('../src/models/Assignment').default;
  const { initializeAnswerKey, answerKeyStore } = require('../src/workers/answerKeyPersistence');

  const makeItems = (count, version, prefix) => {
    const items = {};
    for (let i = 1; i <= count; i++) {
      const qId = `S1-Q${i}`;
      items[qId] = {
        questionId: qId,
        globalNumber: i,
        sectionIndex: 0,
        questionIndex: i - 1,
        questionType: 'short',
        classificationSource: 'metadata',
        marks: 1,
        format: 'direct',
        answer: `${prefix} answer ${i}`,
        status: 'completed',
        promptVersion: version,
        generatedAt: new Date(),
      };
    }
    return items;
  };

  const original12 = {
    status: 'completed',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.0.0',
    totalQuestions: 12,
    completedCount: 12,
    totalBatches: 2,
    completedBatches: ['b1', 'b2'],
    failedBatches: [],
    failedQuestionIds: [],
    tokenUsage: { inputTokens: 200, outputTokens: 100, totalTokens: 300, usageAvailable: true },
    batchUsage: {},
    items: makeItems(12, '1.0.0', 'Original v1'),
    updatedAt: new Date(),
  };

  const dbDoc = { answerKey: original12, previousAnswerKey: undefined };
  const applyUpdate = (update) => {
    if (update.$set) {
      for (const [key, val] of Object.entries(update.$set)) {
        if (key === 'answerKey') dbDoc.answerKey = val;
        else if (key === 'previousAnswerKey') dbDoc.previousAnswerKey = val;
        else if (key.startsWith('answerKey.')) {
          const pathParts = key.slice('answerKey.'.length).split('.');
          let target = dbDoc.answerKey;
          for (let k = 0; k < pathParts.length - 1; k++) {
            if (!target[pathParts[k]]) target[pathParts[k]] = {};
            target = target[pathParts[k]];
          }
          target[pathParts[pathParts.length - 1]] = val;
        }
      }
    }
    if (update.$inc) {
      for (const [key, val] of Object.entries(update.$inc)) {
        if (key.startsWith('answerKey.tokenUsage.')) {
          const field = key.slice('answerKey.tokenUsage.'.length);
          dbDoc.answerKey.tokenUsage[field] += val;
        }
      }
    }
    if (update.$unset?.previousAnswerKey) {
      delete dbDoc.previousAnswerKey;
    }
  };

  t.mock.method(Result, 'findOne', () => ({ lean: async () => dbDoc }));
  t.mock.method(Result, 'updateOne', async (_filter, update) => {
    applyUpdate(update);
    return { modifiedCount: 1 };
  });
  t.mock.method(Result, 'findOneAndUpdate', (_filter, update) => {
    applyUpdate(update);
    return { lean: async () => dbDoc };
  });
  t.mock.method(Assignment, 'updateOne', async () => ({ modifiedCount: 1 }));

  // Step 2: Regeneration starts -> original 12-answer key saved in previousAnswerKey
  await initializeAnswerKey({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    totalQuestions: 12,
    totalBatches: 2,
    forceReset: true,
  });
  assert.equal(dbDoc.previousAnswerKey.completedCount, 12);
  assert.equal(dbDoc.previousAnswerKey.promptVersion, '1.0.0');

  // Step 3: Replacement produces 3 answers
  const batch1Items = makeItems(3, '1.1.0', 'New v1.1');
  const afterBatch1 = await answerKeyStore.saveBatchAnswers({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    batchId: 'b1',
    items: batch1Items,
    batchUsage: {
      batchId: 'b1',
      inputTokens: 90,
      outputTokens: 60,
      totalTokens: 150,
      usageAvailable: true,
      estimatedOutputTokens: 100,
      maxOutputTokens: 1024,
      completedAt: new Date(),
    },
  });
  assert.equal(afterBatch1.completedCount, 3);
  assert.equal(afterBatch1.status, 'processing');
  assert.equal(dbDoc.previousAnswerKey.completedCount, 12); // still intact!

  // Step 4: Later batch fails terminally -> status is 'partial', backup MUST stay intact!
  const remainingIds = Array.from({ length: 9 }, (_, i) => `S1-Q${i + 4}`);
  const afterPartialFail = await answerKeyStore.markBatchFailed({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    batchId: 'b2',
    questionIds: remainingIds,
    failureCategory: 'daily_quota',
  });
  assert.equal(afterPartialFail.status, 'partial');
  assert.equal(afterPartialFail.completedCount, 3);
  assert.equal(dbDoc.previousAnswerKey.completedCount, 12);
  assert.equal(dbDoc.previousAnswerKey.items['S1-Q12'].answer, 'Original v1 answer 12');

  // Step 5: User attempts regeneration again -> MUST NOT overwrite previousAnswerKey with the 3-answer partial!
  await initializeAnswerKey({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    totalQuestions: 12,
    totalBatches: 2,
    forceReset: true,
  });
  assert.equal(dbDoc.previousAnswerKey.completedCount, 12);
  assert.equal(dbDoc.previousAnswerKey.promptVersion, '1.0.0');
  assert.equal(dbDoc.previousAnswerKey.items['S1-Q1'].answer, 'Original v1 answer 1');

  // Step 6: Once replacement finishes all 12 answers -> previousAnswerKey is cleared!
  const all12New = makeItems(12, '1.1.0', 'Final v1.1');
  const afterComplete = await answerKeyStore.saveBatchAnswers({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    batchId: 'b1',
    items: all12New,
    batchUsage: {
      batchId: 'b1',
      inputTokens: 220,
      outputTokens: 180,
      totalTokens: 400,
      usageAvailable: true,
      estimatedOutputTokens: 250,
      maxOutputTokens: 2048,
      completedAt: new Date(),
    },
  });
  assert.equal(afterComplete.status, 'completed');
  assert.equal(afterComplete.completedCount, 12);
  assert.equal(dbDoc.previousAnswerKey, undefined);
});

test('non-destructive v1.0.0 -> v1.1.0 regeneration preserves previousAnswerKey and restores it on total failure', async t => {
  const Result = require('../src/models/Result').default;
  const Assignment = require('../src/models/Assignment').default;
  const { initializeAnswerKey, answerKeyStore } = require('../src/workers/answerKeyPersistence');

  const v1Key = {
    status: 'completed',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.0.0',
    totalQuestions: 1,
    completedCount: 1,
    totalBatches: 1,
    completedBatches: ['compact-0'],
    failedBatches: [],
    failedQuestionIds: [],
    tokenUsage: { inputTokens: 80, outputTokens: 40, totalTokens: 120, usageAvailable: true },
    batchUsage: {},
    items: { 'S1-Q1': { questionId: 'S1-Q1', status: 'completed', promptVersion: '1.0.0', answer: 'Usable v1 answer' } },
    updatedAt: new Date(),
  };

  let dbDoc = { answerKey: v1Key, previousAnswerKey: undefined };
  t.mock.method(Result, 'findOne', () => ({ lean: async () => dbDoc }));
  t.mock.method(Result, 'updateOne', async (_filter, update) => {
    if (update.$set?.answerKey) dbDoc.answerKey = update.$set.answerKey;
    if (update.$set?.previousAnswerKey) dbDoc.previousAnswerKey = update.$set.previousAnswerKey;
    if (update.$unset?.previousAnswerKey) delete dbDoc.previousAnswerKey;
    return { modifiedCount: 1 };
  });
  t.mock.method(Result, 'findOneAndUpdate', () => ({ lean: async () => dbDoc }));
  t.mock.method(Assignment, 'updateOne', async () => ({ modifiedCount: 1 }));

  // 1. Start forced v1.1.0 regeneration -> v1.0.0 backed up to previousAnswerKey
  await initializeAnswerKey({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    totalQuestions: 1,
    totalBatches: 1,
    forceReset: true,
  });
  assert.equal(dbDoc.answerKey.promptVersion, '1.1.0');
  assert.equal(dbDoc.previousAnswerKey.promptVersion, '1.0.0');
  assert.equal(dbDoc.previousAnswerKey.items['S1-Q1'].answer, 'Usable v1 answer');

  // 2. If regeneration fails with 0 completed answers -> v1.0.0 is restored!
  const restored = await answerKeyStore.markBatchFailed({
    assignmentId: 'a1',
    questionPaperGenerationId: 'gen-1',
    promptVersion: '1.1.0',
    batchId: 'compact-0',
    questionIds: ['S1-Q1'],
    failureCategory: 'daily_quota',
  });
  assert.equal(restored.promptVersion, '1.0.0');
  assert.equal(restored.status, 'completed');
  assert.equal(restored.items['S1-Q1'].answer, 'Usable v1 answer');
  // Backup stays preserved until a replacement completes successfully.
  assert.equal(dbDoc.previousAnswerKey.promptVersion, '1.0.0');
});

test('academic context extracts Class 12 / NCERT / CBSE without inferring chapter from title and flows to prompt & outOfScopeFlag', () => {
  const { buildAcademicContext } = require('../src/utils/academicContext');
  const { createAnswerKeyProcessor } = require('../src/workers/answerKeyProcessor');

  const ctx = buildAcademicContext({
    instructions: 'Class 12, NCERT, CBSE focused.',
    fileData: null,
  });

  assert.equal(ctx.classLevel, 'Class 12');
  assert.equal(ctx.boardOrCurriculum, 'CBSE');
  assert.equal(ctx.textbookOrSource, 'NCERT');
  assert.equal(ctx.chaptersOrTopics, undefined);
  assert.equal(ctx.academicSession, undefined);

  const q = {
    questionId: 'S1-Q1',
    globalNumber: 1,
    sectionIndex: 0,
    questionIndex: 0,
    questionType: 'short',
    classificationSource: 'metadata',
    canonicalTypeLabel: 'Short Answer',
    marks: 3,
    questionText: 'State and apply the uniqueness theorem for Poisson equation.',
  };

  const prompt = buildAnswerKeyPrompt([q], ctx);
  assert.match(prompt, /Class \/ Grade: Class 12/);
  assert.match(prompt, /Board \/ Curriculum: CBSE/);
  assert.match(prompt, /Prescribed Textbook \/ Source: NCERT/);
  assert.match(prompt, /Saved User Instructions: Class 12, NCERT, CBSE focused\./);
  assert.match(prompt, /do not claim verified current-year syllabus compliance/i);
  assert.match(prompt, /outOfScopeFlag/);
  assert.match(prompt, /wavefront surfaces/i);

  const parsed = parseAndValidateAnswerBatch(
    JSON.stringify({
      answers: [{
        questionId: 'S1-Q1',
        format: 'paragraph',
        outOfScopeFlag: true,
        outOfScopeNote: 'Formal PDE uniqueness theorems are outside standard Class 12 NCERT CBSE Physics.',
        answer: 'In Class 12 NCERT, electrostatic potential uniqueness is treated conceptually via Gauss law and boundary values rather than formal PDE proofs.',
      }],
    }),
    [q],
  );
  assert.equal(parsed['S1-Q1'].outOfScopeFlag, true);
  assert.match(parsed['S1-Q1'].outOfScopeNote, /Class 12 NCERT/);

  // Verify processor forwards saved academicContext even if job.data.academicContext is absent (retry/legacy job)
  let capturedPrompt = '';
  const proc = createAnswerKeyProcessor({
    store: {
      loadAssignment: async () => ({
        _id: 'a1',
        userId: 'u1',
        generationId: 'g1',
        status: 'completed',
        instructions: 'Class 12, NCERT, CBSE focused.',
      }),
      loadAnswerKey: async () => ({
        status: 'pending',
        questionPaperGenerationId: 'g1',
        promptVersion: ANSWER_KEY_PROMPT_VERSION,
        totalQuestions: 1,
        completedCount: 0,
        totalBatches: 1,
        completedBatches: [],
        failedBatches: [],
        failedQuestionIds: [],
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: false },
        batchUsage: {},
        items: {},
        updatedAt: new Date(),
      }),
      markProcessing: async () => {},
      saveBatchAnswers: async ({ items }) => ({
        status: 'completed',
        questionPaperGenerationId: 'g1',
        promptVersion: ANSWER_KEY_PROMPT_VERSION,
        totalQuestions: 1,
        completedCount: 1,
        totalBatches: 1,
        completedBatches: ['b1'],
        failedBatches: [],
        failedQuestionIds: [],
        tokenUsage: { inputTokens: 50, outputTokens: 40, totalTokens: 90, usageAvailable: true },
        batchUsage: {},
        items,
        updatedAt: new Date(),
      }),
      markBatchFailed: async () => null,
    },
    generate: async ([sentPrompt]) => {
      capturedPrompt = sentPrompt;
      return {
        text: JSON.stringify({
          answers: [{ questionId: 'S1-Q1', format: 'paragraph', answer: 'School-level explanation.' }],
        }),
        tokenUsage: 90,
        usage: { inputTokens: 50, outputTokens: 40, totalTokens: 90, available: true },
      };
    },
    invalidate: async () => {},
    emit: () => {},
    log: () => {},
  });

  return proc({
    id: 'j-retry',
    attemptsMade: 1,
    opts: { attempts: 3 },
    data: {
      assignmentId: 'a1',
      questionPaperGenerationId: 'g1',
      promptVersion: ANSWER_KEY_PROMPT_VERSION,
      batch: {
        batchId: 'b1',
        bucket: 'theory',
        totalMarks: 3,
        estimatedInputTokens: 100,
        estimatedOutputTokens: 250,
        maxOutputTokens: 2048,
        questions: [q],
      },
    },
  }).then(() => {
    assert.match(capturedPrompt, /Class \/ Grade: Class 12/);
    assert.match(capturedPrompt, /Board \/ Curriculum: CBSE/);
    assert.match(capturedPrompt, /Prescribed Textbook \/ Source: NCERT/);
  });
});
