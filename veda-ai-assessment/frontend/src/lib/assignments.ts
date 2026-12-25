import mongoose from 'mongoose';
import { connectToDatabase } from '@/lib/mongoose';
import Assignment from '@/lib/models/Assignment';
import Result from '@/lib/models/Result';

export type AnswerKeyStatus = 'not_requested' | 'pending' | 'processing' | 'completed' | 'partial' | 'failed';

export type PaperSummary = {
  _id: string;
  title: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdAt?: string;
  dueDate?: string;
  totalQuestions?: number;
  totalMarks?: number;
  includeAnswerKey?: boolean;
  answerKeyStatus?: AnswerKeyStatus;
  answerKeyCompletedCount?: number;
  answerKeyTotalQuestions?: number;
};

/**
 * Loads all assignments belonging to the signed-in user directly from MongoDB.
 */
export async function getUserAssignments(userId: string): Promise<PaperSummary[]> {
  await connectToDatabase();
  const docs = await Assignment.find({ userId })
    .sort({ createdAt: -1 })
    .select('title status createdAt dueDate totalQuestions totalMarks includeAnswerKey answerKeyStatus answerKeyCompletedCount answerKeyTotalQuestions')
    .lean();

  return docs.map((doc: any) => ({
    _id: String(doc._id),
    title: doc.title || 'Untitled Assignment',
    status: doc.status || 'completed',
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : undefined,
    dueDate: doc.dueDate,
    totalQuestions: typeof doc.totalQuestions === 'number' ? doc.totalQuestions : undefined,
    totalMarks: typeof doc.totalMarks === 'number' ? doc.totalMarks : undefined,
    includeAnswerKey: Boolean(doc.includeAnswerKey),
    answerKeyStatus: doc.answerKeyStatus || 'not_requested',
    answerKeyCompletedCount: typeof doc.answerKeyCompletedCount === 'number' ? doc.answerKeyCompletedCount : undefined,
    answerKeyTotalQuestions: typeof doc.answerKeyTotalQuestions === 'number' ? doc.answerKeyTotalQuestions : undefined,
  }));
}

/**
 * Loads a completed assignment result for the signed-in owner from MongoDB.
 */
export async function getUserAssignmentResult(userId: string, id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { status: 404 as const, body: { error: 'Assignment not found' } };
  }

  await connectToDatabase();
  const assignment: any = await Assignment.findOne({ _id: id, userId }).lean();
  if (!assignment) {
    return { status: 404 as const, body: { error: 'Assignment not found' } };
  }
  if (assignment.status === 'failed') {
    return { status: 400 as const, body: { error: 'Generation failed for this assignment. Please try regenerating.' } };
  }
  if (assignment.status && assignment.status !== 'completed') {
    return { status: 404 as const, body: { error: 'Result not found for this assignment' } };
  }

  const generationFilter =
    assignment.generationId === undefined
      ? { generationId: { $exists: false } }
      : { generationId: assignment.generationId };

  const result: any = await Result.findOne({ assignmentId: id, ...generationFilter }).lean();
  if (!result) {
    return { status: 404 as const, body: { error: 'Result not found for this assignment' } };
  }

  return {
    status: 200 as const,
    body: {
      ...result,
      _id: String(result._id),
      assignmentId: String(result.assignmentId),
      assignment: {
        ...assignment,
        _id: String(assignment._id),
      },
    },
  };
}
