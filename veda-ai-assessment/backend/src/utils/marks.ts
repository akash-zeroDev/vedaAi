import type { AssessmentResult } from './promptBuilder';

/**
 * Precision-safe rounding to 2 decimal places so fractional marks like 1.5, 0.5,
 * or 0.25 never suffer IEEE-754 drift (e.g., 0.1 + 0.2 !== 0.30000000000000004).
 */
export function roundMarks(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function formatMarksLabel(value: number): string {
  const rounded = roundMarks(value);
  return `${rounded} ${rounded === 1 ? 'Mark' : 'Marks'}`;
}

export interface MarksAudit {
  actualTotalMarks: number;
  requestedTotalMarks: number;
  sectionTotals: number[];
  isMismatch: boolean;
  difference: number;
}

export function calculateAssessmentMarks(
  content: AssessmentResult,
  requestedTotalMarks?: number,
): MarksAudit {
  const sectionTotals = (content.sections ?? []).map(section =>
    roundMarks(
      (section.questions ?? []).reduce((sum, question) => {
        const m = typeof question.marks === 'number' && Number.isFinite(question.marks) ? question.marks : 0;
        return sum + m;
      }, 0),
    ),
  );
  const actualTotalMarks = roundMarks(sectionTotals.reduce((sum, total) => sum + total, 0));
  const hasRequested = typeof requestedTotalMarks === 'number' && Number.isFinite(requestedTotalMarks);
  const safeRequested = hasRequested ? roundMarks(requestedTotalMarks!) : actualTotalMarks;
  const difference = roundMarks(actualTotalMarks - safeRequested);

  return {
    actualTotalMarks,
    requestedTotalMarks: safeRequested,
    sectionTotals,
    isMismatch: hasRequested ? Math.abs(difference) > 1e-6 : false,
    difference,
  };
}

/**
 * Parses a numeric final answer string (e.g. "1.25", "-4", "3/2", "12 m/s", "$1.25$")
 * without scanning decimals in the question stem.
 */
export function parseFinalNumericValue(raw: string | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/\$/g, '').trim();
  const fractionMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)/);
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
  }
  const numberMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)/);
  if (!numberMatch) return null;
  const value = Number(numberMatch[1]);
  return Number.isFinite(value) ? value : null;
}

export function isIntegerNumericAnswer(raw: string | undefined): boolean | null {
  const value = parseFinalNumericValue(raw);
  if (value === null) return null;
  return Math.abs(value - Math.round(value)) < 1e-9;
}
