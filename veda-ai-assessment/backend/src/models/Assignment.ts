import mongoose, { Document, Schema } from 'mongoose';

export type AnswerKeyStatus = 'not_requested' | 'pending' | 'processing' | 'completed' | 'partial' | 'failed';

export interface TokenUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageAvailable: boolean;
}

export interface IAssignment extends Document {
  userId: string;
  title: string;
  fileUrl?: string;
  fileData?: {
    type: string;
    mimeType?: string;
    data: string;
  };
  dueDate: string;
  questionTypes: Array<string | { type: string; count: number; marks: number }>;
  totalQuestions: number;
  totalMarks: number;
  instructions?: string;
  tokenUsage?: number;
  generationId?: string;
  failureCategory?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  includeAnswerKey?: boolean;
  answerKeyStatus?: AnswerKeyStatus;
  answerKeyPromptVersion?: string;
  answerKeyTotalQuestions?: number;
  answerKeyCompletedCount?: number;
  answerKeyTokenUsage?: TokenUsageSummary;
  answerKeyFailureCategory?: string;
}

const AssignmentSchema: Schema = new Schema({
  userId: { type: String, required: true },
  title: { type: String, required: true },
  fileUrl: { type: String },
  fileData: {
    type: { type: String },
    mimeType: { type: String },
    data: { type: String },
  },
  dueDate: { type: String, required: true },
  questionTypes: { type: [Schema.Types.Mixed], required: true },
  totalQuestions: { type: Number, required: true },
  totalMarks: { type: Number, required: true },
  instructions: { type: String },
  status: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed'],
    default: 'pending',
  },
  tokenUsage: { type: Number, default: 0 },
  generationId: { type: String },
  failureCategory: { type: String },
  includeAnswerKey: { type: Boolean, default: false },
  answerKeyStatus: {
    type: String,
    enum: ['not_requested', 'pending', 'processing', 'completed', 'partial', 'failed'],
    default: 'not_requested',
  },
  answerKeyPromptVersion: { type: String },
  answerKeyTotalQuestions: { type: Number, default: 0 },
  answerKeyCompletedCount: { type: Number, default: 0 },
  answerKeyTokenUsage: {
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    usageAvailable: { type: Boolean, default: false },
  },
  answerKeyFailureCategory: { type: String },
}, { timestamps: true });

AssignmentSchema.index({ userId: 1, createdAt: -1 });
export default mongoose.models.Assignment || mongoose.model<IAssignment>('Assignment', AssignmentSchema);
