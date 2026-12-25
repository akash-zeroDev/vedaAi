import { SchemaType } from '@google/generative-ai';
import type { AnswerKeyItem } from '../models/Result';
import type { ClassifiedQuestion } from './answerKeyBatcher';

export const ANSWER_KEY_PROMPT_VERSION = '1.0.0';

export const answerKeyBatchSchema = {
  type: SchemaType.OBJECT,
  properties: {
    answers: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          questionId: { type: SchemaType.STRING },
          format: { type: SchemaType.STRING },
          correctOptionNumbers: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.INTEGER },
          },
          answer: { type: SchemaType.STRING },
        },
        required: ['questionId', 'format', 'answer'],
      },
    },
  },
  required: ['answers'],
};

const VALID_FORMATS = new Set(['direct', 'points', 'paragraph', 'steps']);

export function buildAnswerKeyPrompt(questions: ClassifiedQuestion[]): string {
  const serialized = questions.map(q => ({
    questionId: q.questionId,
    globalNumber: q.globalNumber,
    questionType: q.questionType,
    ...(q.questionType === 'mcq' ? { mcqMode: q.isMultiCorrect ? 'multiple_correct' : 'single_correct' } : {}),
    marks: q.marks,
    questionText: q.questionText,
    ...(q.options && q.options.length > 0
      ? { options: q.options.map((opt, idx) => ({ optionNumber: idx + 1, text: opt })) }
      : {}),
  }));

  return `You are an expert teacher and examiner writing an authoritative answer key for Graphite.
Generate answers ONLY for the questions listed below, strictly following the question type format, marks-based depth guide, and generation rules.

ANSWER FORMAT BY QUESTION TYPE:
- mcq: Return correctOptionNumbers (1-indexed integer array matching optionNumber) + 1–2 line explanation in "answer". For "single_correct", return exactly 1 option number. For "multiple_correct", return all correct option numbers.
- very_short: One-word/direct answer or 1–2 line explanation. (format: "direct")
- short: 3–4 lines of explanation. (format: "points" or "paragraph")
- long: 7–8 lines, properly divided into points or paragraphs as requested. (format: "points" or "paragraph")
- numerical: Formula(s) used + concise calculations + final answer with units. (format: "steps")
- derivation: Step-by-step mathematical derivation. (format: "steps")

MARKS-BASED DEPTH GUIDELINES (treat as guidelines, not rigid line counts — always cover what the question asks):
- 2 marks: Direct, concise answer
- 3 marks: Brief explanation covering essential points
- 4 marks: Moderately detailed answer
- 5 marks: Complete answer with relevant points and explanation

IMPORTANT GENERATION RULES:
1. Never unnecessarily expand a short answer.
2. Never shorten a long theoretical answer just to save tokens.
3. Match answer depth to the marks allocated.
4. Use points (markdown bullet/numbered list) when the question asks to list, explain features, advantages, etc.
5. Use paragraphs when the question asks for descriptive explanations.
6. Preserve mathematical notation in derivations using LaTeX (single backslash in JSON, e.g. \\frac, \\sqrt, \\int).
7. Wrap inline math in $...$ and block equations in $$...$$.
8. Show units in numerical final answers as plain prose text immediately after math closes — NEVER use \\text{} for units inside $...$ (CORRECT: "$v = 12$ m/s", WRONG: "$v = 12\\text{ m/s}$").
9. Never fabricate numerical values or intermediate steps.
10. For MCQs, ALWAYS return the correct 1-indexed option number(s) in "correctOptionNumbers", not just the option text.

OUTPUT CONTRACT:
- Return ONLY a valid JSON object matching: { "answers": [ { "questionId": "...", "format": "direct|points|paragraph|steps", "correctOptionNumbers": [1], "answer": "..." } ] }
- Include EXACTLY one entry for every questionId in the input, preserving each questionId verbatim.
- Omit "correctOptionNumbers" (or leave it empty) for non-MCQ questions.

QUESTIONS:
${JSON.stringify(serialized, null, 2)}`.trim();
}

export function parseAndValidateAnswerBatch(
  rawText: string,
  expectedQuestions: ClassifiedQuestion[],
  promptVersion = ANSWER_KEY_PROMPT_VERSION,
  now: Date = new Date(),
): Record<string, AnswerKeyItem> {
  const cleanedText = rawText
    .replace(/```json\n?/g, '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();

  let parsed: any;
  try {
    let jsonString = cleanedText;
    const firstBrace = jsonString.indexOf('{');
    const lastBrace = jsonString.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1) {
      jsonString = jsonString.substring(firstBrace, lastBrace + 1);
    }
    parsed = JSON.parse(jsonString);
  } catch {
    throw new SyntaxError('Invalid JSON format from AI model for answer key');
  }

  if (!parsed || !Array.isArray(parsed.answers)) {
    throw new SyntaxError('Answer key response missing answers array');
  }

  const byQuestionId = new Map<string, any>();
  for (const row of parsed.answers) {
    if (!row || typeof row.questionId !== 'string') {
      throw new SyntaxError('Answer key entry missing questionId');
    }
    const id = row.questionId.trim();
    if (byQuestionId.has(id)) {
      throw new SyntaxError(`Duplicate answer key entry for ${id}`);
    }
    byQuestionId.set(id, row);
  }

  const expectedIds = new Set(expectedQuestions.map(q => q.questionId));
  for (const id of byQuestionId.keys()) {
    if (!expectedIds.has(id)) {
      throw new SyntaxError(`Unexpected answer key entry for unknown questionId ${id}`);
    }
  }

  const validated: Record<string, AnswerKeyItem> = {};

  for (const q of expectedQuestions) {
    const row = byQuestionId.get(q.questionId);
    if (!row) {
      throw new SyntaxError(`Missing answer key entry for ${q.questionId}`);
    }
    if (typeof row.answer !== 'string' || !row.answer.trim()) {
      throw new SyntaxError(`Empty answer text for ${q.questionId}`);
    }

    const rawFormat = typeof row.format === 'string' ? row.format.trim().toLowerCase() : '';
    const format: AnswerKeyItem['format'] = VALID_FORMATS.has(rawFormat)
      ? rawFormat as AnswerKeyItem['format']
      : (q.questionType === 'numerical' || q.questionType === 'derivation' ? 'steps' : 'direct');

    let correctOptionNumbers: number[] | undefined;
    if (q.questionType === 'mcq') {
      const optionCount = q.options?.length ?? 0;
      if (!Array.isArray(row.correctOptionNumbers) || row.correctOptionNumbers.length === 0) {
        throw new SyntaxError(`MCQ ${q.questionId} missing correctOptionNumbers`);
      }
      const uniqueNums = new Set<number>();
      for (const n of row.correctOptionNumbers) {
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || (optionCount > 0 && n > optionCount)) {
          throw new SyntaxError(`MCQ ${q.questionId} has invalid option number`);
        }
        uniqueNums.add(n);
      }
      if (uniqueNums.size !== row.correctOptionNumbers.length) {
        throw new SyntaxError(`MCQ ${q.questionId} contains duplicate option numbers`);
      }
      if (q.isMultiCorrect === false && uniqueNums.size !== 1) {
        throw new SyntaxError(`Single-correct MCQ ${q.questionId} must have exactly one option number`);
      }
      correctOptionNumbers = Array.from(uniqueNums).sort((a, b) => a - b);
    }

    validated[q.questionId] = {
      questionId: q.questionId,
      globalNumber: q.globalNumber,
      sectionIndex: q.sectionIndex,
      questionIndex: q.questionIndex,
      questionType: q.questionType,
      classificationSource: q.classificationSource,
      ...(q.isMultiCorrect !== undefined ? { isMultiCorrect: q.isMultiCorrect } : {}),
      marks: q.marks,
      format,
      ...(correctOptionNumbers ? { correctOptionNumbers } : {}),
      answer: row.answer.trim(),
      status: 'completed',
      promptVersion,
      generatedAt: now,
    };
  }

  return validated;
}
