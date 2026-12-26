import mongoose, { Document, Schema } from 'mongoose';
import type { AnswerKeyStatus, TokenUsageSummary } from './Assignment';
import type { AcademicContext } from '../utils/academicContext';

export type AnswerQuestionType = 'mcq' | 'very_short' | 'short' | 'long' | 'numerical' | 'derivation';
export type ClassificationSource = 'metadata' | 'options' | 'heuristic' | 'default';

export interface AnswerKeyItem {
  questionId: string;
  globalNumber: number;
  sectionIndex: number;
  questionIndex: number;
  questionType: AnswerQuestionType;
  classificationSource: ClassificationSource;
  isMultiCorrect?: boolean;
  integerOnly?: boolean;
  canonicalTypeLabel?: string;
  marks: number;
  format: 'direct' | 'points' | 'paragraph' | 'steps';
  correctOptionNumbers?: number[];
  finalNumericValue?: string;
  ambiguityFlag?: boolean;
  ambiguityNote?: string;
  outOfScopeFlag?: boolean;
  outOfScopeNote?: string;
  validationIssue?: string;
  answer: string;
  status: 'completed' | 'failed';
  promptVersion: string;
  generatedAt: Date | string;
}

export interface AnswerKeyBatchUsage {
  batchId: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageAvailable: boolean;
  estimatedOutputTokens: number;
  maxOutputTokens: number;
  completedAt: Date | string;
}

export interface AnswerKeyData {
  status: Exclude<AnswerKeyStatus, 'not_requested'>;
  questionPaperGenerationId: string;
  promptVersion: string;
  academicContext?: AcademicContext;
  totalQuestions: number;
  completedCount: number;
  totalBatches: number;
  completedBatches: string[];
  failedBatches: string[];
  failedQuestionIds: string[];
  tokenUsage: TokenUsageSummary;
  batchUsage: Record<string, AnswerKeyBatchUsage>;
  items: Record<string, AnswerKeyItem>;
  updatedAt: Date | string;
}

export interface IResult extends Document {
  assignmentId: mongoose.Types.ObjectId;
  content: Record<string, unknown>;
  answerKey?: AnswerKeyData;
  previousAnswerKey?: AnswerKeyData;
  generationId?: string;
  tokenUsage?: number;
}

const ResultSchema: Schema = new Schema({
  assignmentId: { type: Schema.Types.ObjectId, ref: 'Assignment', required: true },
  content: { type: Schema.Types.Mixed, required: true },
  answerKey: { type: Schema.Types.Mixed },
  previousAnswerKey: { type: Schema.Types.Mixed },
  generationId: { type: String },
  tokenUsage: { type: Number, default: 0 },
}, { timestamps: true });
ResultSchema.index({ assignmentId: 1 });
export default mongoose.models.Result || mongoose.model<IResult>('Result', ResultSchema);
