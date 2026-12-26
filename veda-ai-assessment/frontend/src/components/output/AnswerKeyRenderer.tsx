import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import type { Section } from '@/components/output/AssessmentRenderer';
import type { AnswerKeyData, AnswerKeyItem, AnswerQuestionType } from '@/store/useAssessmentStore';
import { normalizeDisplayText } from '@/lib/markdownText';

interface AnswerKeyRendererProps {
  sections: Section[];
  answerKey: AnswerKeyData | null | undefined;
  variant?: 'default' | 'vintage';
}

const TYPE_LABELS: Record<AnswerQuestionType, string> = {
  mcq: 'MCQ',
  very_short: 'Very Short',
  short: 'Short Answer',
  long: 'Long Answer',
  numerical: 'Numerical',
  derivation: 'Derivation',
};

function formatOptionBadge(numbers: number[]): string {
  const formatted = numbers.map(num => {
    const label = num >= 1 && num <= 26 ? String.fromCharCode(64 + num) : String(num);
    return `${num} (${label})`;
  });
  return numbers.length === 1 ? `Option ${formatted[0]}` : `Options ${formatted.join(', ')}`;
}

const AnswerKeyRenderer: React.FC<AnswerKeyRendererProps> = ({ sections, answerKey, variant = 'default' }) => {
  const isVintage = variant === 'vintage';
  const inkClass = isVintage ? 'text-[#2b2114]' : 'text-[#202020]';
  const mutedClass = isVintage ? 'text-[#5b4933]' : 'text-[#525252]';
  const badgeClass = isVintage
    ? 'bg-[#e8dcc0]/85 text-[#4b3820] border border-[#8c7350]/35'
    : 'bg-gray-100 text-gray-700 border border-gray-200';
  const mcqBadgeClass = isVintage
    ? 'bg-[#dce3cc]/90 text-[#2c401f] border border-[#6e825a]/40'
    : 'bg-emerald-50 text-emerald-800 border border-emerald-200';
  const cardBorder = isVintage ? 'border-[#8c7350]/30' : 'border-gray-200';

  const items = answerKey?.items ?? {};
  const failedIds = new Set(answerKey?.failedQuestionIds ?? []);
  const isInFlight = answerKey?.status === 'pending' || answerKey?.status === 'processing';
  let globalIndex = 1;

  if (!Array.isArray(sections) || sections.length === 0) {
    return null;
  }

  return (
    <div className={`w-full flex flex-col gap-[24px] md:gap-[28px] ${isVintage ? 'font-serif text-[#2b2114]' : 'font-sans text-black'}`}>
      <div className={`flex flex-col items-center text-center pb-3 border-b ${cardBorder}`}>
        <h2 className={`text-[18px] md:text-[24px] font-bold tracking-[-0.02em] ${inkClass}`}>
          Answer Key
        </h2>
        {answerKey?.promptVersion && (
          <p className={`text-[11px] md:text-[12px] mt-1 ${mutedClass} print:hidden`}>
            {answerKey.completedCount ?? 0} of {answerKey.totalQuestions ?? 0} answered · Prompt v{answerKey.promptVersion}
            {answerKey.tokenUsage?.usageAvailable
              ? ` · ${answerKey.tokenUsage.totalTokens.toLocaleString()} tokens (${answerKey.tokenUsage.inputTokens.toLocaleString()} in / ${answerKey.tokenUsage.outputTokens.toLocaleString()} out)`
              : ''}
          </p>
        )}
      </div>

      {sections.map((section, sIdx) => (
        <div key={sIdx} className="flex flex-col gap-4">
          <h3 className={`text-[15px] md:text-[20px] font-semibold text-center ${inkClass}`}>
            {section.sectionTitle}
          </h3>

          <div className="flex flex-col gap-4">
            {(section.questions ?? []).map((question, qIdx) => {
              const currentNumber = globalIndex++;
              const qId = (question as { questionId?: string }).questionId || `S${sIdx + 1}-Q${qIdx + 1}`;
              const entry: AnswerKeyItem | undefined = items[qId];
              const isCompleted = entry?.status === 'completed';
              const isFailed = !isCompleted && (failedIds.has(qId) || answerKey?.status === 'failed');

              return (
                <div
                  key={qId}
                  className={`flex flex-col gap-2 pb-4 border-b border-dashed ${cardBorder} last:border-b-0 break-inside-avoid`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-[13px] md:text-[16px] font-bold ${inkClass}`}>
                        {currentNumber}.
                      </span>
                      {isCompleted && entry.correctOptionNumbers && entry.correctOptionNumbers.length > 0 && (
                        <span className={`rounded px-2 py-0.5 text-[11px] md:text-[12px] font-bold ${mcqBadgeClass}`}>
                          {formatOptionBadge(entry.correctOptionNumbers)}
                        </span>
                      )}
                      {isCompleted && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-medium print:hidden ${badgeClass}`}>
                          {entry.canonicalTypeLabel || TYPE_LABELS[entry.questionType] || entry.questionType}
                        </span>
                      )}
                      {isCompleted && entry.ambiguityFlag && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-semibold ${isVintage ? 'bg-[#efe0b2]/90 text-[#5d4214] border border-[#a17b32]/45' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
                          Ambiguous
                        </span>
                      )}
                      {isCompleted && entry.outOfScopeFlag && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-semibold ${isVintage ? 'bg-[#eed0c2]/90 text-[#6b261b] border border-[#9b3d2e]/45' : 'bg-orange-50 text-orange-800 border border-orange-200'}`}>
                          Scope mismatch
                        </span>
                      )}
                      {isCompleted && entry.validationIssue && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-semibold ${isVintage ? 'bg-[#eed0c2]/90 text-[#6b261b] border border-[#9b3d2e]/45' : 'bg-red-50 text-red-800 border border-red-200'}`}>
                          Check type
                        </span>
                      )}
                    </div>
                    <span className={`text-[12px] md:text-[14px] ${mutedClass} whitespace-nowrap`}>
                      [{Math.round(question.marks * 100) / 100} {Math.round(question.marks * 100) / 100 === 1 ? 'Mark' : 'Marks'}]
                    </span>
                  </div>

                  {isCompleted ? (
                    <div className="flex flex-col gap-2 pl-5">
                      <div
                        className={`text-[12px] md:text-[15px] leading-[1.6] ${inkClass} [&>p]:mb-2 [&>p:last-child]:mb-0 [&>ul]:list-disc [&>ul]:pl-5 [&>ul]:my-1.5 [&>ol]:list-decimal [&>ol]:pl-5 [&>ol]:my-1.5 [&>li]:mb-1.5`}
                      >
                        <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                          {normalizeDisplayText(entry.answer)}
                        </ReactMarkdown>
                      </div>
                      {entry.ambiguityFlag && entry.ambiguityNote && (
                        <p className={`text-[11px] md:text-[13px] px-2.5 py-1.5 border-l-2 ${isVintage ? 'border-[#a17b32] bg-[#efe0b2]/45 text-[#5d4214]' : 'border-amber-500 bg-amber-50 text-amber-900'}`}>
                          <strong>Note on ambiguity:</strong> {entry.ambiguityNote}
                        </p>
                      )}
                      {entry.outOfScopeFlag && entry.outOfScopeNote && (
                        <p className={`text-[11px] md:text-[13px] px-2.5 py-1.5 border-l-2 ${isVintage ? 'border-[#96251d] bg-[#eed0c2]/45 text-[#6b261b]' : 'border-orange-500 bg-orange-50 text-orange-900'}`}>
                          <strong>Scope notice:</strong> {entry.outOfScopeNote}
                        </p>
                      )}
                      {entry.validationIssue && (
                        <p className={`text-[11px] md:text-[13px] px-2.5 py-1.5 border-l-2 ${isVintage ? 'border-[#96251d] bg-[#eed0c2]/45 text-[#6b261b]' : 'border-red-500 bg-red-50 text-red-900'}`}>
                          <strong>Validation notice:</strong> {entry.validationIssue}
                        </p>
                      )}
                    </div>
                  ) : isFailed ? (
                    <p className={`text-[12px] md:text-[14px] italic pl-5 ${isVintage ? 'text-[#7d1e17]' : 'text-red-700'}`}>
                      Answer failed to generate. Use “Retry failed answers” to generate only the missing questions.
                    </p>
                  ) : (
                    <p className={`text-[12px] md:text-[14px] italic pl-5 ${mutedClass}`}>
                      {isInFlight ? 'Drafting answer…' : 'Answer not generated yet.'}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};

export default AnswerKeyRenderer;
