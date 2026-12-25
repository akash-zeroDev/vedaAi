import type { AssessmentResult } from './promptBuilder';

interface TextSegment {
  kind: 'prose' | 'math';
  block?: boolean;
  raw: string;
}

/**
 * Deterministic left-to-right tokenizer separating prose from $...$ and $$...$$
 * math spans (ignoring escaped \$). Prevents regex lookahead pitfalls such as
 * bridging across prose between two inline math spans ("$L$ and $A$") or
 * skipping leading control chars ("\t" from unescaped "\tau").
 */
export function splitMathAndProse(value: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let proseStart = 0;
  let i = 0;

  while (i < value.length) {
    if (value[i] === '\\' && value[i + 1] === '$') {
      i += 2;
      continue;
    }
    if (value[i] === '$') {
      const isBlock = value[i + 1] === '$';
      const delim = isBlock ? '$$' : '$';
      const searchFrom = i + delim.length;
      let close = -1;
      for (let j = searchFrom; j < value.length; j++) {
        if (value[j] === '\\' && value[j + 1] === '$') {
          j++;
          continue;
        }
        if (!isBlock && value[j] === '\n') break;
        if (isBlock ? (value[j] === '$' && value[j + 1] === '$') : value[j] === '$') {
          close = j;
          break;
        }
      }
      if (close !== -1) {
        if (i > proseStart) {
          segments.push({ kind: 'prose', raw: value.slice(proseStart, i) });
        }
        segments.push({ kind: 'math', block: isBlock, raw: value.slice(i, close + delim.length) });
        i = close + delim.length;
        proseStart = i;
        continue;
      }
    }
    i++;
  }

  if (proseStart < value.length) {
    segments.push({ kind: 'prose', raw: value.slice(proseStart) });
  }
  return segments;
}

/**
 * Deterministic, zero-token LaTeX normalization and stable ID tagging.
 * Runs after Stage 1 validation so both question papers and answer keys share
 * canonical questionId / globalNumber mappings without any extra LLM call.
 */
function normalizeText(value: string): string {
  return splitMathAndProse(value)
    .map(seg => {
      if (seg.kind === 'prose') {
        return seg.raw.replace(/\\n/g, '\n');
      }
      if (seg.block) {
        return seg.raw;
      }
      return `$${seg.raw.slice(1, -1).trim()}$`;
    })
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Raw JSON control chars produced when a model emits unescaped single-backslash
// LaTeX inside JSON strings (e.g. "\tau" -> TAB+"au", "\rho" -> CR+"ho",
// "\frac" -> FF+"rac", "\beta" -> BS+"eta"). Bare \r only (not \r\n CRLF) so
// valid multiline math with Windows line endings is never falsely rejected.
const CORRUPTED_MATH_CONTROL_RE = /[\u0008\u0009\u000c]|\u000d(?!\n)/;

/**
 * Checks strictly inside $...$ / $$...$$ math spans for raw control characters
 * that indicate corrupted JSON-decoded LaTeX commands. Never guesses about
 * tabs or whitespace in plain prose.
 */
export function findCorruptedLatexInMath(value: string): string[] {
  if (!value || typeof value !== 'string') return [];
  return splitMathAndProse(value)
    .filter(seg => seg.kind === 'math' && CORRUPTED_MATH_CONTROL_RE.test(seg.raw))
    .map(seg => seg.raw);
}

export function hasCorruptedLatexControlChars(value: string): boolean {
  return findCorruptedLatexInMath(value).length > 0;
}

export function assessmentHasCorruptedLatex(content: AssessmentResult): boolean {
  if (!Array.isArray(content?.sections)) return false;
  for (const section of content.sections) {
    if (hasCorruptedLatexControlChars(section.sectionTitle ?? section.title ?? '')) return true;
    if (hasCorruptedLatexControlChars(section.instructions ?? section.instruction ?? '')) return true;
    for (const q of section.questions ?? []) {
      if (hasCorruptedLatexControlChars(q.questionText ?? q.text ?? '')) return true;
      for (const opt of q.options ?? []) {
        if (hasCorruptedLatexControlChars(opt)) return true;
      }
    }
  }
  return false;
}

export function refineAndTagAssessment(content: AssessmentResult): AssessmentResult {
  let globalNumber = 1;
  const sections = content.sections.map((section, sIdx) => ({
    ...section,
    questions: (section.questions ?? []).map((question, qIdx) => {
      const currentNumber = globalNumber++;
      const existingId = typeof question.questionId === 'string' && question.questionId.trim()
        ? question.questionId.trim()
        : `S${sIdx + 1}-Q${qIdx + 1}`;
      const questionText = question.questionText ?? question.text ?? '';
      const normalizedQuestionText = normalizeText(questionText);
      const options = Array.isArray(question.options)
        ? question.options.map(option => normalizeText(option))
        : question.options;

      return {
        ...question,
        questionId: existingId,
        globalNumber: currentNumber,
        ...(question.questionText !== undefined ? { questionText: normalizedQuestionText } : {}),
        ...(question.text !== undefined ? { text: normalizeText(question.text) } : {}),
        ...(options !== undefined ? { options } : {}),
      };
    }),
  }));

  return { ...content, sections };
}

export function needsQuestionIds(content: AssessmentResult): boolean {
  if (!Array.isArray(content?.sections)) return false;
  return content.sections.some(section =>
    Array.isArray(section?.questions) &&
    section.questions.some(q => !q?.questionId || typeof q.globalNumber !== 'number'),
  );
}
