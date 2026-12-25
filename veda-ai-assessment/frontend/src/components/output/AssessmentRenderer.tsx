import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

export interface Question {
  text?: string;
  questionText?: string;
  options?: string[];
  difficulty: 'Easy' | 'Moderate' | 'Medium' | 'Hard';
  marks: number;
}

export interface Section {
  sectionTitle: string;
  instructions: string;
  questions: Question[];
}

interface AssessmentRendererProps {
  data: Section[];
  variant?: 'default' | 'vintage';
}

const AssessmentRenderer: React.FC<AssessmentRendererProps> = ({ data, variant = 'default' }) => {
  let globalQuestionIndex = 1;
  const isVintage = variant === 'vintage';

  const getBadgeColor = (difficulty: string) => {
    if (isVintage) {
      switch (difficulty.toLowerCase()) {
        case 'easy':
          return 'bg-[#dce3cc]/80 text-[#334625] border border-[#6e825a]/35';
        case 'moderate':
        case 'medium':
          return 'bg-[#efe0b2]/90 text-[#5d4214] border border-[#a17b32]/35';
        case 'hard':
          return 'bg-[#eed0c2]/85 text-[#6b261b] border border-[#9b3d2e]/35';
        default:
          return 'bg-[#e8dcc0]/80 text-[#4d3d28] border border-[#8c7350]/35';
      }
    }
    switch (difficulty.toLowerCase()) {
      case 'easy':
        return 'bg-green-100 text-green-700';
      case 'moderate':
      case 'medium':
        return 'bg-yellow-100 text-yellow-700';
      case 'hard':
        return 'bg-red-100 text-red-700';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  if (!Array.isArray(data)) return null;

  const inkClass = isVintage ? 'text-[#2b2114]' : 'text-[#303030]';
  const mutedInkClass = isVintage ? 'text-[#5b4933]' : 'text-[#303030]';

  return (
    <div className={`w-full flex flex-col gap-[24px] md:gap-[32px] ${isVintage ? 'font-serif text-[#2b2114]' : 'font-sans text-black'}`}>
      {data.map((section, sectionIndex) => (
        <div key={sectionIndex} className="flex flex-col gap-4 md:gap-6">
          <div className="flex flex-col gap-[6px] md:gap-[8px] items-center text-center">
            <h2 className={`text-[16px] md:text-[24px] font-semibold tracking-[-0.5px] md:tracking-[-0.96px] leading-[24px] md:leading-[38.4px] ${inkClass}`}>
              {section.sectionTitle}
            </h2>
            {section.instructions && (
              <p className={`text-[12px] md:text-[16px] italic ${mutedInkClass} leading-[18px] md:leading-[25.6px] whitespace-pre-wrap`}>
                {section.instructions.replace(/\\n(?![a-zA-Z])/g, '\n')}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-[16px] md:gap-[24px] w-full">
            {section.questions?.map((question, qIndex) => {
              const currentQuestionNumber = globalQuestionIndex++;
              const formattedMarks = Math.round(question.marks * 100) / 100;
              return (
                <div key={qIndex} className="flex flex-col md:flex-row justify-between items-start gap-[8px] md:gap-[16px] w-full break-inside-avoid">
                  <div className="flex flex-row gap-[8px] md:gap-[10px]">
                    <span className={`text-[12px] md:text-[16px] font-normal tracking-[-0.3px] md:tracking-[-0.64px] leading-[20px] md:leading-[25.6px] ${inkClass} shrink-0`}>{currentQuestionNumber}.</span>
                    <div className="flex flex-col gap-[6px] md:gap-[8px] w-full">
                      <div className={`text-[12px] md:text-[16px] font-normal tracking-[-0.3px] md:tracking-[-0.64px] leading-[20px] md:leading-[25.6px] ${inkClass} whitespace-pre-wrap [&>p]:m-0`}>
                        <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                          {(question.questionText || question.text || '').replace(/\\n(?![a-zA-Z])/g, '\n').replace(/\*?\*?(Sub-questions?|Sub-parts?|Sub questions?):?\*?\*?/gi, '').replace(/\n{3,}/g, '\n\n').trim()}
                        </ReactMarkdown>
                      </div>
                      {question.options && question.options.length > 0 && (
                        <div className="flex flex-col gap-[6px] md:gap-[8px] mt-[8px] md:mt-[12px] pl-[8px] md:pl-[12px]">
                          {question.options.map((opt, optIdx) => {
                            const cleanOpt = opt.trim().replace(/^(?:Option\s+)?[A-Z][\.\)]\s*/i, '').trim();
                            return (
                              <div key={optIdx} className="flex flex-row gap-[6px] md:gap-[8px] items-start">
                                <span className={`text-[12px] md:text-[16px] font-semibold ${inkClass} shrink-0 mt-[2px]`}>
                                  {String.fromCharCode(65 + optIdx)}.
                                </span>
                                <div className={`text-[12px] md:text-[16px] font-normal tracking-[-0.3px] md:tracking-[-0.64px] leading-[20px] md:leading-[25.6px] ${inkClass} whitespace-pre-wrap [&>p]:m-0`}>
                                  <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {cleanOpt.replace(/\\n(?![a-zA-Z])/g, '\n')}
                                  </ReactMarkdown>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-row items-center justify-start md:justify-end w-full md:w-auto gap-[8px] md:gap-[12px] shrink-0 ml-[20px] md:ml-0 md:mt-[4px]">
                    <span className={`rounded-full text-[10px] md:text-xs font-medium px-2 py-0.5 print:hidden ${getBadgeColor(question.difficulty)}`}>
                      {question.difficulty}
                    </span>
                    <span className={`text-[12px] md:text-[16px] font-normal tracking-[-0.3px] md:tracking-[-0.64px] leading-[20px] md:leading-[25.6px] ${mutedInkClass} whitespace-nowrap`}>[{formattedMarks} {formattedMarks === 1 ? 'Mark' : 'Marks'}]</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};

export default AssessmentRenderer;
