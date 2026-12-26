import { roundMarks } from './marks';

export interface AssessmentPayload {
  questionTypes: Array<string | { type: string; count: number; marks: number }>;
  totalQuestions: number;
  totalMarks: number;
  instructions?: string;
}

export interface AssessmentResult {
  sections: Array<{
    title?: string;
    sectionTitle?: string;
    instruction?: string;
    instructions?: string;
    questions: Array<{
      questionId?: string;
      globalNumber?: number;
      questionType?: string;
      text?: string;
      questionText?: string;
      difficulty: string;
      marks: number;
      options?: string[];
    }>;
  }>;
}

const formatQuestionTypeLine = (
  q: string | { type: string; count: number; marks: number },
): string => {
  if (typeof q === 'string') return q;
  const marksEach = roundMarks(q.marks);
  const sectionTotal = roundMarks(q.count * q.marks);
  return `${q.count}x ${q.type} (${marksEach} ${marksEach === 1 ? 'mark' : 'marks'} each, ${sectionTotal} marks total)`;
};

export const buildStructuredPrompt = (payload: AssessmentPayload): string => {
  const { questionTypes, totalQuestions, totalMarks, instructions } = payload;

const promptTemplate = `You are an expert AI Assessment Creator.
Generate an assessment based on the user criteria provided below.

USER CRITERIA:
- Question Types: ${Array.isArray(questionTypes) ? questionTypes.map(formatQuestionTypeLine).join(', ') : questionTypes}
- Total Questions: ${totalQuestions}
- Total Marks: ${roundMarks(totalMarks)}
${instructions ? `- Additional Instructions: ${instructions}` : ''}

CRITICAL RULES:
1. JSON-SAFE LATEX ESCAPING: Your response is parsed as JSON via JSON.parse(). Inside every JSON string value, you MUST escape every LaTeX backslash as a DOUBLE backslash (e.g., "\\\\frac{a}{b}", "\\\\tau", "\\\\rho", "\\\\times", "\\\\sqrt{x}", "\\\\nu", "\\\\eta", "\\\\vec{E}") so that after JSON decoding it becomes valid single-backslash LaTeX (\\frac{a}{b}, \\tau, \\rho, \\times, \\sqrt{x}, \\nu, \\eta, \\vec{E}).
   - WRONG in JSON: "$\\tau$", "$\\rho$", "$\\frac{a}{b}$", "$\\times$" (causes JSON control-character corruption!)
   - CORRECT in JSON: "$\\\\tau$", "$\\\\rho$", "$\\\\frac{a}{b}$", "$\\\\times$"
2. MATH DELIMITERS & SPACING: Wrap inline equations in single dollar signs (e.g., "$E = mc^2$") and block equations in double dollar signs (e.g., "$$E = mc^2$$"). Always keep normal spaces between prose words and surrounding math delimiters (e.g., "length $L$ and cross-sectional area $A$", NOT "length$L$and cross-sectional area$A$").
3. SECTIONS & LABELS: Create exactly one section for each Question Type requested. Name them sequentially ("Section A", "Section B", etc.) and make the section instruction accurately match the requested type.
   - If the requested type is explicitly "Integer-Only" (or "Exact Integer"), title/describe it as Integer-Only AND ensure every question has an exact integer numerical answer (never require rounding a fractional result to force an integer).
   - If the requested type is "Numerical Value Type" (or ordinary numerical), label it "Numerical Value Type" (NOT "Integer Type").
4. MARKS ACCURACY: Every question's "marks" field is the mark value FOR THAT QUESTION. Each section's marks MUST sum exactly to that section's total, and the sum of ALL questions' marks across ALL sections MUST equal Total Marks (${roundMarks(totalMarks)}). Fractional marks (like 1.5) are allowed only when explicitly needed to match the requested marks.
5. CLEAR PHYSICAL/MATH CONDITIONS: Whenever a question asks which parameters affect a quantity (e.g., drift velocity, current, resistance, capacitance, force), explicitly state what is held constant (e.g., "at constant potential difference $V$", "at constant current $I$", "for a wire of fixed length $L$"). Never leave controlled conditions ambiguous.
6. OPTIONS: If the question type is NOT multiple choice (e.g., Short Answer, Numerical Value Type, Numerical Answer Type, Fill in the Blanks), you MUST leave the "options" array empty [].
7. UNITS: NEVER use \\\\text{} (or any \\\\text-based unit annotation) inside $...$ or $$...$$ for units. Units must always be written as plain prose text immediately after the math expression closes.
   WRONG: "$a = 2\\\\text{cm}$"
   CORRECT: "$a = 2$ cm"
   WRONG: "$f = 16\\\\text{GHz}$"
   CORRECT: "$f = 16$ GHz"

You MUST return ONLY a valid JSON object matching this EXACT schema. Do not include markdown formatting fences.

{
  "sections": [
    {
      "sectionTitle": "Section A",
      "instructions": "Multiple Choice Questions. Attempt all questions.",
      "questions": [
        {
          "questionText": "Question text string goes here",
          "difficulty": "Easy",
          "marks": 2,
          "options": ["Option A", "Option B", "Option C", "Option D"]
        }
      ]
    }
  ]
}`;

  return promptTemplate.trim();
};

export const parseAIResponse = (text: string): AssessmentResult => {
  const cleanedText = text
    .replace(/```json\n?/g, '')
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();

  try {
    let jsonString = cleanedText;
    const firstBrace = jsonString.indexOf('{');
    const lastBrace = jsonString.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1) {
      jsonString = jsonString.substring(firstBrace, lastBrace + 1);
    }
    const parsed = JSON.parse(jsonString);
    return parsed;
  } catch {
    throw new SyntaxError('Invalid JSON format from AI model');
  }
};
