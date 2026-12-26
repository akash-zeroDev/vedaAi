import type { AssessmentResult } from './promptBuilder';
import type { AnswerKeyItem, AnswerQuestionType, ClassificationSource } from '../models/Result';

export type AnswerBucketName = 'compact' | 'theory' | 'numerical' | 'derivation';

export interface ClassifiedQuestion {
  questionId: string;
  globalNumber: number;
  sectionIndex: number;
  questionIndex: number;
  questionType: AnswerQuestionType;
  classificationSource: ClassificationSource;
  isMultiCorrect?: boolean;
  integerOnly?: boolean;
  canonicalTypeLabel: string;
  marks: number;
  questionText: string;
  options?: string[];
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  complexityScore: number;
}

export interface AnswerKeyBatch {
  batchId: string;
  bucket: AnswerBucketName;
  questions: ClassifiedQuestion[];
  totalMarks: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  maxOutputTokens: number;
}

interface ClassificationResult {
  questionType: AnswerQuestionType;
  classificationSource: ClassificationSource;
  isMultiCorrect?: boolean;
  integerOnly?: boolean;
  canonicalTypeLabel: string;
}

const BASE_OUTPUT_TOKENS: Record<AnswerQuestionType, number> = {
  mcq: 110,
  very_short: 90,
  short: 260,
  long: 620,
  numerical: 520,
  derivation: 1200,
};

interface BucketConfig {
  maxQuestions: number;
  targetEstimatedOutputTokens: number;
  maxTotalMarks?: number;
  floorMaxOutputTokens: number;
  ceilingMaxOutputTokens: number;
}

const BUCKET_CONFIGS: Record<AnswerBucketName, BucketConfig> = {
  compact: {
    maxQuestions: 10,
    targetEstimatedOutputTokens: 1500,
    floorMaxOutputTokens: 1024,
    ceilingMaxOutputTokens: 3072,
  },
  theory: {
    maxQuestions: 4,
    targetEstimatedOutputTokens: 2800,
    maxTotalMarks: 14,
    floorMaxOutputTokens: 2048,
    ceilingMaxOutputTokens: 6144,
  },
  numerical: {
    maxQuestions: 3,
    targetEstimatedOutputTokens: 2800,
    floorMaxOutputTokens: 2048,
    ceilingMaxOutputTokens: 6144,
  },
  derivation: {
    maxQuestions: 1,
    targetEstimatedOutputTokens: 4500,
    floorMaxOutputTokens: 4096,
    ceilingMaxOutputTokens: 8192,
  },
};

function matchExplicitType(rawType?: string): Omit<ClassificationResult, 'classificationSource'> | null {
  if (!rawType || typeof rawType !== 'string') return null;
  const normalized = rawType.trim();
  if (!normalized) return null;

  if (/multiple\s*correct|multi[\s-]*select/i.test(normalized)) {
    return { questionType: 'mcq', isMultiCorrect: true, canonicalTypeLabel: 'Multiple Correct MCQ' };
  }
  if (/single\s*correct|mcq|multiple\s*choice|objective/i.test(normalized)) {
    return { questionType: 'mcq', isMultiCorrect: false, canonicalTypeLabel: 'Single Correct MCQ' };
  }
  if (/very\s*short|one[\s-]word|fill\s*in/i.test(normalized)) {
    return { questionType: 'very_short', canonicalTypeLabel: 'Very Short Answer' };
  }
  if (/derivation|proof/i.test(normalized)) {
    return { questionType: 'derivation', canonicalTypeLabel: 'Derivation' };
  }
  if (/integer[\s-]*only|exact\s+integer|nearest\s+integer/i.test(normalized)) {
    return { questionType: 'numerical', integerOnly: true, canonicalTypeLabel: 'Integer-Only' };
  }
  if (/numerical\s*value/i.test(normalized)) {
    return { questionType: 'numerical', integerOnly: false, canonicalTypeLabel: 'Numerical Value Type' };
  }
  if (/\binteger\b/i.test(normalized)) {
    return { questionType: 'numerical', integerOnly: false, canonicalTypeLabel: 'Integer Type' };
  }
  if (/numerical|numeric|problem/i.test(normalized)) {
    return { questionType: 'numerical', integerOnly: false, canonicalTypeLabel: 'Numerical Answer Type' };
  }
  if (/long|essay|descriptive/i.test(normalized)) {
    return { questionType: 'long', canonicalTypeLabel: 'Long Theoretical' };
  }
  if (/short/i.test(normalized)) {
    return { questionType: 'short', canonicalTypeLabel: 'Short Answer' };
  }
  return null;
}

/**
 * Classifies a question using explicit type metadata first, then structural
 * options, then explicit textual intent cues. NEVER classifies using marks alone.
 */
export function classifyQuestion(params: {
  questionTypeMetadata?: string;
  sectionTypeMetadata?: string;
  sectionTitle?: string;
  sectionInstructions?: string;
  questionText: string;
  options?: string[];
}): ClassificationResult {
  // 1. Explicit question-level or section-level type metadata
  const fromMetadata =
    matchExplicitType(params.questionTypeMetadata) ??
    matchExplicitType(params.sectionTypeMetadata);
  if (fromMetadata) {
    return { ...fromMetadata, classificationSource: 'metadata' };
  }

  // 2. Structural options array implies MCQ (check section hints for multi-correct)
  if (Array.isArray(params.options) && params.options.length > 0) {
    const context = `${params.sectionTitle ?? ''} ${params.sectionInstructions ?? ''}`;
    const isMultiCorrect = /multiple\s*correct|more\s*than\s*one|multi[\s-]*select/i.test(context);
    return {
      questionType: 'mcq',
      isMultiCorrect,
      canonicalTypeLabel: isMultiCorrect ? 'Multiple Correct MCQ' : 'Single Correct MCQ',
      classificationSource: 'options',
    };
  }

  // 3. Explicit textual intent cues ONLY (never marks)
  const text = params.questionText || '';
  if (/\b(derive|prove|show that|obtain an expression|deduce|establish)\b/i.test(text)) {
    return { questionType: 'derivation', canonicalTypeLabel: 'Derivation', classificationSource: 'heuristic' };
  }
  const hasCalculationVerb = /\b(calculate|compute|find the value|evaluate|determine the magnitude|how much|how many)\b/i.test(text);
  const hasNumericCue = /\d/.test(text) || /\$[^$]+\$/.test(text);
  if (hasCalculationVerb && hasNumericCue) {
    return { questionType: 'numerical', integerOnly: false, canonicalTypeLabel: 'Numerical Answer Type', classificationSource: 'heuristic' };
  }
  if (/\b(in one word|one[\s-]word|fill in the blank|name the|state the unit)\b/i.test(text)) {
    return { questionType: 'very_short', canonicalTypeLabel: 'Very Short Answer', classificationSource: 'heuristic' };
  }
  if (/\b(discuss in detail|explain in detail|elaborate|comprehensive|essay)\b/i.test(text)) {
    return { questionType: 'long', canonicalTypeLabel: 'Long Theoretical', classificationSource: 'heuristic' };
  }

  // 4. Safe fallback without consulting marks
  return { questionType: 'short', canonicalTypeLabel: 'Short Answer', classificationSource: 'default' };
}

export function bucketForQuestionType(questionType: AnswerQuestionType): AnswerBucketName {
  if (questionType === 'mcq' || questionType === 'very_short') return 'compact';
  if (questionType === 'numerical') return 'numerical';
  if (questionType === 'derivation') return 'derivation';
  return 'theory';
}

function marksDepthMultiplier(marks: number): number {
  const safeMarks = Number.isFinite(marks) && marks > 0 ? marks : 2;
  if (safeMarks <= 1) return 0.85;
  if (safeMarks === 2) return 1.0;
  if (safeMarks === 3) return 1.25;
  if (safeMarks === 4) return 1.5;
  return Math.min(2.6, 1.8 + 0.15 * (safeMarks - 5));
}

function complexityMultiplier(questionText: string, options?: string[]): { multiplier: number; score: number } {
  let bonus = 0;
  let score = 1;

  const hasSubParts = /\(\s*[a-d]\s*\)|\(\s*i{1,3}\s*\)|\?\s+[^?]+\?/i.test(questionText);
  if (hasSubParts) {
    bonus += 0.25;
    score += 1;
  }

  const mathDelimiters = (questionText.match(/\$/g) || []).length;
  const hasHeavyLatex = mathDelimiters >= 4 || /\\(frac|int|sum|sqrt|lim|matrix|begin)/i.test(questionText);
  if (hasHeavyLatex) {
    bonus += 0.2;
    score += 1;
  }

  const totalChars = questionText.length + (options ? options.join(' ').length : 0);
  if (totalChars > 280) {
    bonus += 0.15;
    score += 1;
  }

  return { multiplier: Math.min(1.8, 1 + bonus), score };
}

export function estimateQuestionTokens(params: {
  questionType: AnswerQuestionType;
  marks: number;
  questionText: string;
  options?: string[];
}): { estimatedInputTokens: number; estimatedOutputTokens: number; complexityScore: number } {
  const optionsText = params.options ? params.options.join(' ') : '';
  const estimatedInputTokens = Math.ceil((params.questionText.length + optionsText.length) / 4) + 60;
  const baseOut = BASE_OUTPUT_TOKENS[params.questionType];
  const marksMul = marksDepthMultiplier(params.marks);
  const { multiplier: compMul, score: complexityScore } = complexityMultiplier(params.questionText, params.options);
  const estimatedOutputTokens = Math.ceil(baseOut * marksMul * compMul);

  return { estimatedInputTokens, estimatedOutputTokens, complexityScore };
}

function computeMaxOutputTokens(bucket: AnswerBucketName, estimatedOutputTokens: number): number {
  const cfg = BUCKET_CONFIGS[bucket];
  const buffered = Math.ceil((estimatedOutputTokens * 1.6) / 256) * 256;
  return Math.max(cfg.floorMaxOutputTokens, Math.min(cfg.ceilingMaxOutputTokens, buffered));
}

function getSectionTypeMetadata(
  questionTypes: Array<string | { type: string; count: number; marks: number }> | undefined,
  sectionIndex: number,
): string | undefined {
  if (!Array.isArray(questionTypes)) return undefined;
  const entry = questionTypes[sectionIndex];
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry.type === 'string') return entry.type;
  return undefined;
}

export function classifyQuestions(
  content: AssessmentResult,
  questionTypes?: Array<string | { type: string; count: number; marks: number }>,
): ClassifiedQuestion[] {
  const classified: ClassifiedQuestion[] = [];
  let runningGlobalNumber = 1;

  for (let sIdx = 0; sIdx < (content.sections ?? []).length; sIdx++) {
    const section = content.sections[sIdx];
    const sectionTypeMetadata = getSectionTypeMetadata(questionTypes, sIdx);

    for (let qIdx = 0; qIdx < (section.questions ?? []).length; qIdx++) {
      const q = section.questions[qIdx];
      const questionText = (q.questionText ?? q.text ?? '').trim();
      const globalNumber = typeof q.globalNumber === 'number' ? q.globalNumber : runningGlobalNumber;
      runningGlobalNumber = Math.max(runningGlobalNumber + 1, globalNumber + 1);
      const questionId = typeof q.questionId === 'string' && q.questionId.trim()
        ? q.questionId.trim()
        : `S${sIdx + 1}-Q${qIdx + 1}`;
      const options = Array.isArray(q.options) && q.options.length > 0 ? q.options : undefined;
      const marks = typeof q.marks === 'number' && Number.isFinite(q.marks) ? q.marks : 0;

      const cls = classifyQuestion({
        questionTypeMetadata: q.questionType,
        sectionTypeMetadata,
        sectionTitle: section.sectionTitle ?? section.title,
        sectionInstructions: section.instructions ?? section.instruction,
        questionText,
        options,
      });

      const estimate = estimateQuestionTokens({
        questionType: cls.questionType,
        marks,
        questionText,
        options,
      });

      classified.push({
        questionId,
        globalNumber,
        sectionIndex: sIdx,
        questionIndex: qIdx,
        questionType: cls.questionType,
        classificationSource: cls.classificationSource,
        ...(cls.isMultiCorrect !== undefined ? { isMultiCorrect: cls.isMultiCorrect } : {}),
        ...(cls.integerOnly !== undefined ? { integerOnly: cls.integerOnly } : {}),
        canonicalTypeLabel: cls.canonicalTypeLabel,
        marks,
        questionText,
        ...(options ? { options } : {}),
        ...estimate,
      });
    }
  }

  return classified;
}

/**
 * Packs classified questions into adaptive token-aware batches bounded by
 * initial question count caps, marks caps, and estimated output token budgets.
 */
export function buildAdaptiveBatches(questions: ClassifiedQuestion[]): AnswerKeyBatch[] {
  const grouped: Record<AnswerBucketName, ClassifiedQuestion[]> = {
    compact: [],
    theory: [],
    numerical: [],
    derivation: [],
  };

  for (const question of questions) {
    grouped[bucketForQuestionType(question.questionType)].push(question);
  }

  const batches: AnswerKeyBatch[] = [];
  const bucketOrder: AnswerBucketName[] = ['compact', 'theory', 'numerical', 'derivation'];

  for (const bucket of bucketOrder) {
    const items = grouped[bucket];
    if (items.length === 0) continue;

    const cfg = BUCKET_CONFIGS[bucket];
    let current: ClassifiedQuestion[] = [];
    let currentMarks = 0;
    let currentEstIn = 0;
    let currentEstOut = 0;
    let batchIndex = 0;

    const flush = () => {
      if (current.length === 0) return;
      batches.push({
        batchId: `${bucket}-${batchIndex++}`,
        bucket,
        questions: current,
        totalMarks: currentMarks,
        estimatedInputTokens: currentEstIn,
        estimatedOutputTokens: currentEstOut,
        maxOutputTokens: computeMaxOutputTokens(bucket, currentEstOut),
      });
      current = [];
      currentMarks = 0;
      currentEstIn = 0;
      currentEstOut = 0;
    };

    for (const item of items) {
      const wouldExceedCount = current.length >= cfg.maxQuestions;
      const wouldExceedOutput = current.length > 0 && (currentEstOut + item.estimatedOutputTokens) > cfg.targetEstimatedOutputTokens;
      const wouldExceedMarks = cfg.maxTotalMarks !== undefined && current.length > 0 && (currentMarks + item.marks) > cfg.maxTotalMarks;

      if (wouldExceedCount || wouldExceedOutput || wouldExceedMarks) {
        flush();
      }

      current.push(item);
      currentMarks += item.marks;
      currentEstIn += item.estimatedInputTokens;
      currentEstOut += item.estimatedOutputTokens;
    }

    flush();
  }

  return batches;
}

export function classifyAndBatchQuestions(
  content: AssessmentResult,
  questionTypes?: Array<string | { type: string; count: number; marks: number }>,
): AnswerKeyBatch[] {
  return buildAdaptiveBatches(classifyQuestions(content, questionTypes));
}

export function filterPendingQuestions(
  questions: ClassifiedQuestion[],
  existingItems?: Record<string, AnswerKeyItem>,
): ClassifiedQuestion[] {
  if (!existingItems) return questions;
  return questions.filter(q => existingItems[q.questionId]?.status !== 'completed');
}

export function filterPendingBatches(
  batches: AnswerKeyBatch[],
  existingItems?: Record<string, AnswerKeyItem>,
): AnswerKeyBatch[] {
  if (!existingItems) return batches;
  return batches
    .map(batch => {
      const pending = filterPendingQuestions(batch.questions, existingItems);
      if (pending.length === 0) return null;
      const estimatedInputTokens = pending.reduce((sum, q) => sum + q.estimatedInputTokens, 0);
      const estimatedOutputTokens = pending.reduce((sum, q) => sum + q.estimatedOutputTokens, 0);
      const totalMarks = pending.reduce((sum, q) => sum + q.marks, 0);
      return {
        ...batch,
        questions: pending,
        totalMarks,
        estimatedInputTokens,
        estimatedOutputTokens,
        maxOutputTokens: computeMaxOutputTokens(batch.bucket, estimatedOutputTokens),
      };
    })
    .filter((b): b is AnswerKeyBatch => b !== null);
}
