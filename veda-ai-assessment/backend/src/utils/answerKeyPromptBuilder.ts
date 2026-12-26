import { SchemaType } from '@google/generative-ai';
import type { AnswerKeyItem } from '../models/Result';
import type { ClassifiedQuestion } from './answerKeyBatcher';
import { formatAcademicContextBlock, type AcademicContext } from './academicContext';
import { isIntegerNumericAnswer } from './marks';
import { hasCorruptedLatexControlChars } from './questionRefiner';

export const ANSWER_KEY_PROMPT_VERSION = '1.2.0';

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
          finalNumericValue: { type: SchemaType.STRING },
          ambiguityFlag: { type: SchemaType.BOOLEAN },
          ambiguityNote: { type: SchemaType.STRING },
          outOfScopeFlag: { type: SchemaType.BOOLEAN },
          outOfScopeNote: { type: SchemaType.STRING },
          answer: { type: SchemaType.STRING },
        },
        required: ['questionId', 'format', 'answer'],
      },
    },
  },
  required: ['answers'],
};

const VALID_FORMATS = new Set(['direct', 'points', 'paragraph', 'steps']);

export function buildAnswerKeyPrompt(questions: ClassifiedQuestion[], academicContext?: AcademicContext): string {
  const contextBlock = formatAcademicContextBlock(academicContext);
  const serialized = questions.map(q => ({
    questionId: q.questionId,
    globalNumber: q.globalNumber,
    questionType: q.questionType,
    canonicalTypeLabel: q.canonicalTypeLabel,
    ...(q.questionType === 'mcq' ? { mcqMode: q.isMultiCorrect ? 'multiple_correct' : 'single_correct' } : {}),
    ...(q.questionType === 'numerical' ? { integerOnly: Boolean(q.integerOnly) } : {}),
    marks: q.marks,
    questionText: q.questionText,
    ...(q.options && q.options.length > 0
      ? { options: q.options.map((opt, idx) => ({ optionNumber: idx + 1, text: opt })) }
      : {}),
  }));

  return `You are an expert teacher and examiner writing an authoritative answer key for Graphite.
Generate answers ONLY for the questions listed below, strictly following the saved academic context, question type format, marks-based depth guide, scientific accuracy rules, and JSON-safe LaTeX rules.

${contextBlock}

ACADEMIC LEVEL, SYLLABUS & SCOPE RULES:
1. Stay appropriate to the specified class/grade, board/curriculum, and normal prerequisite knowledge. Prefer prescribed textbook concepts, terminology, notation, and methods (e.g., NCERT/CBSE conventions when specified).
2. Keep explanation difficulty within that academic level. Do NOT rely on unexplained advanced theorems or college-level methods outside the specified scope.
3. If an existing question genuinely requires material or theorems outside the specified academic scope (e.g., invoking higher-level uniqueness theorems without school-level justification), set "outOfScopeFlag": true and explain the scope mismatch in "outOfScopeNote" instead of inventing an incorrect simplified justification.
4. Use the specified academic session and source when provided. Never claim verified current-year syllabus compliance if session or source information is missing.
5. Preserve scientific accuracy and necessary assumptions when simplifying explanations. For wave-optics / Huygens' principle explanations, clearly distinguish wavefront surfaces/diagram traces from incident rays, refracted rays, and the interface normal.
6. Use the exact numerical constants supplied in the question and follow any requested rounding (e.g., if supplied values yield ~2.93 pm and the question asks to round to the nearest pm, show the exact working leading to 2.93 pm -> 3 pm so working agrees with supplied values).

ANSWER FORMAT & LENGTH BY QUESTION TYPE (treat line counts as guidance, not rigid clipping — cover every requested subpart):
- mcq: Return correctOptionNumbers (1-indexed integer array matching optionNumber) + 1–2 short sentences in "answer". For "single_correct", return exactly 1 option number. For "multiple_correct", return all correct option numbers.
- very_short: A word, phrase, or brief explanation of approximately 1–2 lines, depending on the question. (format: "direct")
- short: Approximately 3–4 concise lines, adjusted to the marks and required subparts. (format: "points" or "paragraph")
- long: Approximately 7–8 useful lines, organized into points or paragraphs as requested. (format: "points" or "paragraph")
- numerical: Formula used -> brief substitution/calculation -> clearly identified final answer with units where applicable. Avoid unnecessary narration or repeated variable definitions for low-mark (e.g. 1-mark) numericals. Also return "finalNumericValue" (exact unrounded or requested-rounding numeric string, e.g. "1.25" or "3", without units). Note: "Numerical Value Type" / "Integer Type" is a general numerical category accepting decimals and fractions unless "integerOnly" is true. (format: "steps")
- derivation: Distinct, ordered mathematical steps formatted as a Markdown numbered list (1., 2., 3., ... each step on its own line), necessary symbol definitions, and a clear final result. (format: "steps")

MARKS-BASED DEPTH GUIDELINES:
- 1 mark: Direct, minimal formula/result or 1–2 short lines
- 2 marks: Direct, concise answer
- 3 marks: Brief explanation covering essential points
- 4 marks: Moderately detailed answer
- 5 marks: Complete answer with relevant points and explanation

SCIENTIFIC ACCURACY, CONDITIONS & AMBIGUITY RULES:
7. Respect the exact conditions stated in the question. Keep assumptions consistent throughout the entire explanation.
8. Justify selected options without contradicting governing equations. Example: at fixed current $I$ and carrier density $n$, $v_d = I/(neA)$ depends inversely on cross-sectional area $A$ (never claim $A$ has no effect); under constant potential difference $V$ and unchanged length $L$, $E = V/L$ remains constant (never attribute reduced drift speed to a "lower electric field").
9. If a question has insufficient information, missing controlled conditions, or ambiguous wording, set "ambiguityFlag": true and explain the ambiguity and the assumption used in "ambiguityNote". Do not fabricate missing conditions silently.
10. For explicitly integer-only numerical questions ("integerOnly": true), NEVER round a mathematically correct fractional value just to force an integer — report the true exact value in both "answer" and "finalNumericValue".

STYLE & JSON-SAFE LATEX RULES:
11. Never unnecessarily expand a short answer or shorten a long theoretical answer just to save tokens. Match answer depth to allocated marks and cover every requested subpart.
12. Use Markdown bullet/numbered points when asked to list, explain features, advantages, etc., and paragraphs for descriptive explanations.
13. JSON-SAFE LATEX ESCAPING: Your response is parsed via JSON.parse(). Inside every JSON string value, escape EVERY LaTeX backslash as a DOUBLE backslash (e.g., "\\\\frac{a}{b}", "\\\\tau", "\\\\rho", "\\\\times", "\\\\sqrt{x}", "\\\\nu", "\\\\vec{E}") so after JSON decoding it is valid single-backslash LaTeX.
   - WRONG in JSON: "$\\tau$", "$\\rho$", "$\\frac{a}{b}$", "$\\times$"
   - CORRECT in JSON: "$\\\\tau$", "$\\\\rho$", "$\\\\frac{a}{b}$", "$\\\\times$"
14. Wrap inline math in $...$ and block equations in $$...$$. Always keep normal spaces between prose words and surrounding math delimiters (e.g., "length $L$ and area $A$").
15. Show units in numerical final answers as plain prose text immediately after math closes — NEVER use \\\\text{} for units inside $...$ (CORRECT: "$v = 12$ m/s", WRONG: "$v = 12\\\\text{ m/s}$").
16. Never fabricate numerical values or intermediate steps.
17. For MCQs, ALWAYS return the correct 1-indexed option number(s) in "correctOptionNumbers", not just option text.
18. Preserve original question numbering and option mapping.

OUTPUT CONTRACT:
- Return ONLY a valid JSON object matching: { "answers": [ { "questionId": "...", "format": "direct|points|paragraph|steps", "correctOptionNumbers": [1], "finalNumericValue": "1.25", "ambiguityFlag": false, "ambiguityNote": "", "outOfScopeFlag": false, "outOfScopeNote": "", "answer": "..." } ] }
- Include EXACTLY one entry for every questionId in the input, preserving each questionId verbatim.
- Omit "correctOptionNumbers" for non-MCQ questions. Omit "finalNumericValue" for non-numerical questions.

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
    if (hasCorruptedLatexControlChars(row.answer)) {
      throw new SyntaxError(`Corrupted LaTeX control characters detected in answer for ${q.questionId}`);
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

    const finalNumericValue =
      q.questionType === 'numerical' && typeof row.finalNumericValue === 'string' && row.finalNumericValue.trim()
        ? row.finalNumericValue.trim()
        : undefined;

    // Validate ONLY the final numeric response for integer-only questions — never
    // scan decimals in the question stem, and NEVER round a mathematically correct value.
    let validationIssue: string | undefined;
    if (q.questionType === 'numerical' && q.integerOnly && finalNumericValue) {
      const isInt = isIntegerNumericAnswer(finalNumericValue);
      if (isInt === false) {
        validationIssue = `Final answer (${finalNumericValue}) is not an integer, which conflicts with the Integer-Only label. The exact unrounded value has been preserved.`;
      }
    }

    const ambiguityFlag = Boolean(row.ambiguityFlag === true);
    const ambiguityNote =
      typeof row.ambiguityNote === 'string' && row.ambiguityNote.trim()
        ? row.ambiguityNote.trim()
        : undefined;
    const outOfScopeFlag = Boolean(row.outOfScopeFlag === true);
    const outOfScopeNote =
      typeof row.outOfScopeNote === 'string' && row.outOfScopeNote.trim()
        ? row.outOfScopeNote.trim()
        : undefined;

    validated[q.questionId] = {
      questionId: q.questionId,
      globalNumber: q.globalNumber,
      sectionIndex: q.sectionIndex,
      questionIndex: q.questionIndex,
      questionType: q.questionType,
      classificationSource: q.classificationSource,
      ...(q.isMultiCorrect !== undefined ? { isMultiCorrect: q.isMultiCorrect } : {}),
      ...(q.integerOnly !== undefined ? { integerOnly: q.integerOnly } : {}),
      canonicalTypeLabel: q.canonicalTypeLabel,
      marks: q.marks,
      format,
      ...(correctOptionNumbers ? { correctOptionNumbers } : {}),
      ...(finalNumericValue ? { finalNumericValue } : {}),
      ...(ambiguityFlag ? { ambiguityFlag } : {}),
      ...(ambiguityNote ? { ambiguityNote } : {}),
      ...(outOfScopeFlag ? { outOfScopeFlag } : {}),
      ...(outOfScopeNote ? { outOfScopeNote } : {}),
      ...(validationIssue ? { validationIssue } : {}),
      answer: row.answer.trim(),
      status: 'completed',
      promptVersion,
      generatedAt: now,
    };
  }

  return validated;
}
