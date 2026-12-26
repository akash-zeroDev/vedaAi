export interface AcademicContext {
  instructions?: string;
  classLevel?: string;
  subject?: string;
  boardOrCurriculum?: string;
  textbookOrSource?: string;
  chaptersOrTopics?: string;
  academicSession?: string;
  exclusions?: string;
  difficulty?: string;
  language?: string;
  sourceExcerpt?: string;
  hasInlineAttachment?: boolean;
}

export interface AssignmentContextSource {
  instructions?: string;
  fileData?: {
    type?: string;
    data?: string;
    mimeType?: string;
  } | null;
}

const MAX_SOURCE_EXCERPT_CHARS = 1500;

function extractMatch(text: string, regex: RegExp): string | undefined {
  const match = text.match(regex);
  if (!match) return undefined;
  const value = (match[1] ?? match[0]).trim().replace(/[.,;]+$/, '').trim();
  return value || undefined;
}

/**
 * Extracts a compact, deterministic academic context strictly from the saved
 * assessment's own instructions and text source material.
 * Never infers chapter restrictions from Assignment.title or live form state.
 */
export function buildAcademicContext(source?: AssignmentContextSource | null): AcademicContext {
  const rawInstructions = typeof source?.instructions === 'string' ? source.instructions.trim() : '';
  const instructions = rawInstructions && rawInstructions.toLowerCase() !== 'none'
    ? rawInstructions
    : undefined;

  const ctx: AcademicContext = {};
  if (instructions) {
    ctx.instructions = instructions;
    ctx.classLevel = extractMatch(instructions, /\b((?:class|grade|std)\s*(?:[ivxlcdm]+|\d{1,2}))\b/i);
    ctx.boardOrCurriculum = extractMatch(instructions, /\b(CBSE|ICSE|ISC|IB|IGCSE|State\s+Board|JEE|NEET)\b/i);
    ctx.textbookOrSource = extractMatch(instructions, /\b(NCERT(?:\s+Exemplar)?(?:\s+textbook)?)\b/i);
    ctx.subject = extractMatch(instructions, /\b(Physics|Chemistry|Mathematics|Maths|Biology|Science|English|History|Geography|Economics|Computer\s+Science|Accountancy|Business\s+Studies)\b/i);
    ctx.academicSession = extractMatch(instructions, /\b(?:session|academic\s*year)\s*[:\-]?\s*(\d{4}\s*[-–]\s*\d{2,4})\b/i);
    ctx.chaptersOrTopics = extractMatch(instructions, /\b(?:chapters?|topics?|syllabus)\s*[:\-]\s*([^\n.;]+)/i);
    ctx.exclusions = extractMatch(instructions, /\b(?:exclude|excluding|omit|deleted\s+topics?)\s*[:\-]?\s*([^\n.;]+)/i);
    ctx.difficulty = extractMatch(instructions, /\b(easy|moderate|medium|hard|board[\s-]level|conceptual)\b/i);
    ctx.language = extractMatch(instructions, /\b(?:language|medium)\s*[:\-]\s*([a-zA-Z]+)/i);
  }

  const file = source?.fileData;
  if (file?.type === 'text' && typeof file.data === 'string' && file.data.trim()) {
    const trimmed = file.data.trim();
    ctx.sourceExcerpt = trimmed.length > MAX_SOURCE_EXCERPT_CHARS
      ? `${trimmed.slice(0, MAX_SOURCE_EXCERPT_CHARS).trimEnd()}…`
      : trimmed;
  } else if (file?.type === 'inline') {
    ctx.hasInlineAttachment = true;
  }

  return ctx;
}

export function formatAcademicContextBlock(ctx?: AcademicContext): string {
  if (!ctx) {
    return 'ACADEMIC CONTEXT:\n- No explicit class, board, session, or textbook scope was saved for this paper. Do not claim verified current-year syllabus compliance.';
  }

  const lines: string[] = [];
  if (ctx.classLevel) lines.push(`- Class / Grade: ${ctx.classLevel}`);
  if (ctx.subject) lines.push(`- Subject: ${ctx.subject}`);
  if (ctx.boardOrCurriculum) lines.push(`- Board / Curriculum: ${ctx.boardOrCurriculum}`);
  if (ctx.textbookOrSource) lines.push(`- Prescribed Textbook / Source: ${ctx.textbookOrSource}`);
  if (ctx.chaptersOrTopics) lines.push(`- Saved Chapter / Topic Scope: ${ctx.chaptersOrTopics}`);
  if (ctx.academicSession) lines.push(`- Academic Session: ${ctx.academicSession}`);
  if (ctx.exclusions) lines.push(`- Syllabus Exclusions: ${ctx.exclusions}`);
  if (ctx.difficulty) lines.push(`- Difficulty / Style: ${ctx.difficulty}`);
  if (ctx.language) lines.push(`- Language: ${ctx.language}`);
  if (ctx.instructions) lines.push(`- Saved User Instructions: ${ctx.instructions}`);
  if (ctx.sourceExcerpt) lines.push(`- Saved Source Material Excerpt:\n${ctx.sourceExcerpt}`);
  if (ctx.hasInlineAttachment) lines.push('- Source Attachment: Question paper was generated from an uploaded binary PDF/image.');

  if (lines.length === 0) {
    lines.push('- No explicit class, board, session, or textbook scope was saved for this paper.');
  }
  if (!ctx.academicSession) {
    lines.push('- Session Verification: No academic session was specified; do not claim verified current-year syllabus compliance.');
  }

  return `ACADEMIC CONTEXT:\n${lines.join('\n')}`;
}
