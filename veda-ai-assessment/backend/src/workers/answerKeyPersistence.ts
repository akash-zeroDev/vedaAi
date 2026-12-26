import Assignment, { type AnswerKeyStatus, type TokenUsageSummary } from '../models/Assignment';
import Result, { type AnswerKeyBatchUsage, type AnswerKeyData, type AnswerKeyItem } from '../models/Result';
import type { AcademicContext } from '../utils/academicContext';
import { generationFilter } from './assessmentPersistence';
import type { AnswerKeyStore, AssignmentForAnswerKey } from './answerKeyProcessor';

function emptyUsage(): TokenUsageSummary {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: false };
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function countCompletedItems(items: Record<string, AnswerKeyItem>): number {
  return Object.values(items).filter(item => item?.status === 'completed').length;
}

function deriveStatus(params: {
  totalQuestions: number;
  totalBatches: number;
  completedCount: number;
  completedBatches: string[];
  failedBatches: string[];
  failedQuestionIds: string[];
}): Exclude<AnswerKeyStatus, 'not_requested'> {
  const { totalQuestions, totalBatches, completedCount, completedBatches, failedBatches, failedQuestionIds } = params;
  const resolvedBatches = new Set([...completedBatches, ...failedBatches]).size;

  if (totalQuestions > 0 && completedCount >= totalQuestions && failedQuestionIds.length === 0) {
    return 'completed';
  }
  if (resolvedBatches >= totalBatches) {
    if (failedBatches.length === 0 && failedQuestionIds.length === 0) return 'completed';
    return completedCount > 0 ? 'partial' : 'failed';
  }
  return 'processing';
}

function paperGenerationFilter(questionPaperGenerationId: string) {
  return questionPaperGenerationId === 'legacy'
    ? generationFilter(undefined)
    : generationFilter(questionPaperGenerationId);
}

export async function initializeAnswerKey(params: {
  assignmentId: string;
  questionPaperGenerationId: string;
  promptVersion: string;
  academicContext?: AcademicContext;
  totalQuestions: number;
  totalBatches: number;
  forceReset?: boolean;
}): Promise<AnswerKeyData> {
  const { assignmentId, questionPaperGenerationId, promptVersion, academicContext, totalQuestions, totalBatches, forceReset } = params;
  const filter = { assignmentId, ...paperGenerationFilter(questionPaperGenerationId) };
  const existing = await Result.findOne(filter).lean<{ answerKey?: AnswerKeyData; previousAnswerKey?: AnswerKeyData } | null>();

  if (
    !forceReset &&
    existing?.answerKey &&
    existing.answerKey.questionPaperGenerationId === questionPaperGenerationId &&
    existing.answerKey.promptVersion === promptVersion
  ) {
    // Preserve all completed answers; only refresh batch count / status for retry resumes.
    const items = existing.answerKey.items ?? {};
    const completedCount = countCompletedItems(items);
    const nextTotalBatches = Math.max(existing.answerKey.totalBatches ?? 0, totalBatches);
    const nextStatus: Exclude<AnswerKeyStatus, 'not_requested'> =
      completedCount >= totalQuestions ? 'completed' : 'pending';
    await Result.updateOne(filter, {
      $set: {
        'answerKey.status': nextStatus,
        ...(academicContext ? { 'answerKey.academicContext': academicContext } : {}),
        'answerKey.totalQuestions': totalQuestions,
        'answerKey.completedCount': completedCount,
        'answerKey.totalBatches': nextTotalBatches,
        'answerKey.updatedAt': new Date(),
      },
    });
    await Assignment.updateOne(
      { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
      {
        $set: {
          answerKeyStatus: nextStatus,
          answerKeyPromptVersion: promptVersion,
          answerKeyTotalQuestions: totalQuestions,
          answerKeyCompletedCount: completedCount,
        },
        $unset: { answerKeyFailureCategory: 1 },
      },
    );
    return {
      ...existing.answerKey,
      status: nextStatus,
      totalQuestions,
      completedCount,
      totalBatches: nextTotalBatches,
      updatedAt: new Date(),
    };
  }

  const initial: AnswerKeyData = {
    status: 'pending',
    questionPaperGenerationId,
    promptVersion,
    ...(academicContext ? { academicContext } : {}),
    totalQuestions,
    completedCount: 0,
    totalBatches,
    completedBatches: [],
    failedBatches: [],
    failedQuestionIds: [],
    tokenUsage: emptyUsage(),
    batchUsage: {},
    items: {},
    updatedAt: new Date(),
  };

  // Preserve an existing usable answer key (e.g. v1.0.0) until a replacement
  // completes successfully. Never overwrite an existing previousAnswerKey with
  // a partially generated replacement on a subsequent regeneration attempt.
  const hasExistingBackup = Boolean(existing?.previousAnswerKey);
  const preserveBackup = Boolean(
    forceReset &&
    !hasExistingBackup &&
    existing?.answerKey &&
    (existing.answerKey.completedCount ?? countCompletedItems(existing.answerKey.items ?? {})) > 0,
  );

  await Result.updateOne(
    filter,
    {
      $set: {
        answerKey: initial,
        ...(preserveBackup ? { previousAnswerKey: existing!.answerKey } : {}),
      },
    },
  );
  await Assignment.updateOne(
    { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
    {
      $set: {
        answerKeyStatus: 'pending',
        answerKeyPromptVersion: promptVersion,
        answerKeyTotalQuestions: totalQuestions,
        answerKeyCompletedCount: 0,
        answerKeyTokenUsage: emptyUsage(),
      },
      $unset: { answerKeyFailureCategory: 1 },
    },
  );
  return initial;
}

export const answerKeyStore: AnswerKeyStore = {
  loadAssignment: async id => Assignment.findById(id).lean<AssignmentForAnswerKey | null>(),

  loadAnswerKey: async (assignmentId, questionPaperGenerationId) => {
    const doc = await Result.findOne(
      { assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
      { answerKey: 1 },
    ).lean<{ answerKey?: AnswerKeyData } | null>();
    return doc?.answerKey ?? null;
  },

  markProcessing: async (assignmentId, questionPaperGenerationId, promptVersion) => {
    const filter = {
      assignmentId,
      ...paperGenerationFilter(questionPaperGenerationId),
      'answerKey.questionPaperGenerationId': questionPaperGenerationId,
      'answerKey.promptVersion': promptVersion,
      'answerKey.status': 'pending',
    };
    await Result.updateOne(filter, {
      $set: { 'answerKey.status': 'processing', 'answerKey.updatedAt': new Date() },
    });
    await Assignment.updateOne(
      { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId), answerKeyStatus: 'pending' },
      { $set: { answerKeyStatus: 'processing' } },
    );
  },

  saveBatchAnswers: async ({ assignmentId, questionPaperGenerationId, promptVersion, batchId, items, batchUsage }) => {
    const filter = {
      assignmentId,
      ...paperGenerationFilter(questionPaperGenerationId),
      'answerKey.questionPaperGenerationId': questionPaperGenerationId,
      'answerKey.promptVersion': promptVersion,
    };

    const doc = await Result.findOne(filter, { answerKey: 1 }).lean<{ answerKey?: AnswerKeyData } | null>();
    const current = doc?.answerKey;
    if (!current) return null;

    // Atomic non-overwriting merge: never replace an already-completed item.
    const existingItems = current.items ?? {};
    const setFields: Record<string, unknown> = {
      'answerKey.updatedAt': new Date(),
      [`answerKey.batchUsage.${batchId}`]: batchUsage,
    };
    const mergedItems: Record<string, AnswerKeyItem> = { ...existingItems };
    const newlyCompletedIds: string[] = [];

    for (const [qId, item] of Object.entries(items)) {
      if (item.status !== 'completed') continue;
      if (existingItems[qId]?.status === 'completed') continue;
      setFields[`answerKey.items.${qId}`] = item;
      mergedItems[qId] = item;
      newlyCompletedIds.push(qId);
    }

    const completedBatches = uniqueStrings([...(current.completedBatches ?? []), batchId]);
    const failedBatches = (current.failedBatches ?? []).filter(id => id !== batchId);
    const completedIdsSet = new Set(
      Object.values(mergedItems).filter(i => i?.status === 'completed').map(i => i.questionId),
    );
    const failedQuestionIds = (current.failedQuestionIds ?? []).filter(id => !completedIdsSet.has(id));
    const completedCount = completedIdsSet.size;
    const status = deriveStatus({
      totalQuestions: current.totalQuestions,
      totalBatches: current.totalBatches,
      completedCount,
      completedBatches,
      failedBatches,
      failedQuestionIds,
    });

    const prevUsage = current.tokenUsage ?? emptyUsage();
    const nextUsage: TokenUsageSummary = {
      inputTokens: prevUsage.inputTokens + batchUsage.inputTokens,
      outputTokens: prevUsage.outputTokens + batchUsage.outputTokens,
      totalTokens: prevUsage.totalTokens + batchUsage.totalTokens,
      usageAvailable: Boolean(prevUsage.usageAvailable || batchUsage.usageAvailable),
    };

    setFields['answerKey.completedCount'] = completedCount;
    setFields['answerKey.completedBatches'] = completedBatches;
    setFields['answerKey.failedBatches'] = failedBatches;
    setFields['answerKey.failedQuestionIds'] = failedQuestionIds;
    setFields['answerKey.status'] = status;
    setFields['answerKey.tokenUsage.usageAvailable'] = nextUsage.usageAvailable;

    // Filter out completed IDs at MongoDB level as well to prevent concurrent clobbering.
    const conditionalGuard: Record<string, unknown> = { ...filter };
    for (const qId of newlyCompletedIds) {
      conditionalGuard[`answerKey.items.${qId}.status`] = { $ne: 'completed' };
    }

    const updated = await Result.findOneAndUpdate(
      conditionalGuard,
      {
        $set: setFields,
        $inc: {
          'answerKey.tokenUsage.inputTokens': batchUsage.inputTokens,
          'answerKey.tokenUsage.outputTokens': batchUsage.outputTokens,
          'answerKey.tokenUsage.totalTokens': batchUsage.totalTokens,
        },
        ...(status === 'completed' ? { $unset: { previousAnswerKey: 1 } } : {}),
      },
      { new: true },
    ).lean<{ answerKey?: AnswerKeyData } | null>();

    // If a concurrent retry already wrote one of these completed items, reload the winning state.
    const finalState = updated?.answerKey ?? (await Result.findOne(filter, { answerKey: 1 }).lean<{ answerKey?: AnswerKeyData } | null>())?.answerKey;
    if (!finalState) return null;

    await Assignment.updateOne(
      { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
      {
        $set: {
          answerKeyStatus: finalState.status,
          answerKeyPromptVersion: promptVersion,
          answerKeyTotalQuestions: finalState.totalQuestions,
          answerKeyCompletedCount: finalState.completedCount,
          answerKeyTokenUsage: finalState.tokenUsage,
        },
        ...(finalState.status === 'completed' ? { $unset: { answerKeyFailureCategory: 1 } } : {}),
      },
    );

    return finalState;
  },

  markBatchFailed: async ({ assignmentId, questionPaperGenerationId, promptVersion, batchId, questionIds, failureCategory }) => {
    const filter = {
      assignmentId,
      ...paperGenerationFilter(questionPaperGenerationId),
      'answerKey.questionPaperGenerationId': questionPaperGenerationId,
      'answerKey.promptVersion': promptVersion,
    };

    const doc = await Result.findOne(filter, { answerKey: 1, previousAnswerKey: 1 }).lean<{ answerKey?: AnswerKeyData; previousAnswerKey?: AnswerKeyData } | null>();
    const current = doc?.answerKey;
    if (!current) return null;

    // NEVER mark already-completed questions as failed or overwrite their items.
    const existingItems = current.items ?? {};
    const unresolvedInBatch = questionIds.filter(qId => existingItems[qId]?.status !== 'completed');
    const completedBatches = current.completedBatches ?? [];
    const alreadyBatchCompleted = completedBatches.includes(batchId);

    if (unresolvedInBatch.length === 0 || alreadyBatchCompleted) {
      return current;
    }

    const failedBatches = uniqueStrings([...(current.failedBatches ?? []), batchId]);
    const failedQuestionIds = uniqueStrings([...(current.failedQuestionIds ?? []), ...unresolvedInBatch]);
    const completedCount = countCompletedItems(existingItems);
    const status = deriveStatus({
      totalQuestions: current.totalQuestions,
      totalBatches: current.totalBatches,
      completedCount,
      completedBatches,
      failedBatches,
      failedQuestionIds,
    });

    // On terminal failure with zero new answers, keep previousAnswerKey backed up
    // AND restore it into answerKey only when no partial progress exists.
    // On partial failure, keep BOTH partial answerKey progress and the intact
    // previousAnswerKey backup until the replacement finishes completely.
    if (status === 'failed' && completedCount === 0 && doc?.previousAnswerKey) {
      const restored = doc.previousAnswerKey;
      await Result.updateOne(
        filter,
        {
          $set: { answerKey: restored },
        },
      );
      await Assignment.updateOne(
        { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
        {
          $set: {
            answerKeyStatus: restored.status,
            answerKeyPromptVersion: restored.promptVersion,
            answerKeyCompletedCount: restored.completedCount,
            answerKeyTotalQuestions: restored.totalQuestions,
            answerKeyTokenUsage: restored.tokenUsage,
            answerKeyFailureCategory: failureCategory,
          },
        },
      );
      return restored;
    }

    const updated = await Result.findOneAndUpdate(
      filter,
      {
        $set: {
          'answerKey.failedBatches': failedBatches,
          'answerKey.failedQuestionIds': failedQuestionIds,
          'answerKey.completedCount': completedCount,
          'answerKey.status': status,
          'answerKey.updatedAt': new Date(),
        },
      },
      { new: true },
    ).lean<{ answerKey?: AnswerKeyData } | null>();

    const finalState = updated?.answerKey;
    if (!finalState) return null;

    // Strictly update ONLY answerKey metadata — NEVER touch Assignment.status or Result.content.
    await Assignment.updateOne(
      { _id: assignmentId, ...paperGenerationFilter(questionPaperGenerationId) },
      {
        $set: {
          answerKeyStatus: finalState.status,
          answerKeyCompletedCount: finalState.completedCount,
          answerKeyTotalQuestions: finalState.totalQuestions,
          answerKeyFailureCategory: failureCategory,
        },
      },
    );

    return finalState;
  },
};
