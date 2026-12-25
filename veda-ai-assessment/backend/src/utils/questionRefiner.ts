import type { AssessmentResult } from './promptBuilder';

/**
 * Deterministic, zero-token LaTeX normalization and stable ID tagging.
 * Runs after Stage 1 validation so both question papers and answer keys share
 * canonical questionId / globalNumber mappings without any extra LLM call.
 */
function normalizeText(value: string): string {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\$\s+([^$\n]+?)\s+\$/g, (_match, inner: string) => `$${inner.trim()}$`)
    .trim();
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
