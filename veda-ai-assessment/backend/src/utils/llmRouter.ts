import { GoogleGenerativeAIFetchError, GoogleGenerativeAIResponseError } from '@google/generative-ai';
import { parseRetryAfter } from './assessmentRetry';

export const GEMINI_TIMEOUT_MS = 60_000;
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

export interface TokenUsageBreakdown {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  available: boolean;
}

export interface GeminiCallOptions {
  maxOutputTokens?: number;
}

function extractTokenUsage(usageMetadata: any): TokenUsageBreakdown {
  if (!usageMetadata || typeof usageMetadata !== 'object') {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0, available: false };
  }
  const hasPrompt = typeof usageMetadata.promptTokenCount === 'number' && Number.isFinite(usageMetadata.promptTokenCount);
  const hasCandidates = typeof usageMetadata.candidatesTokenCount === 'number' && Number.isFinite(usageMetadata.candidatesTokenCount);
  const hasTotal = typeof usageMetadata.totalTokenCount === 'number' && Number.isFinite(usageMetadata.totalTokenCount);
  const inputTokens = hasPrompt ? Math.max(0, usageMetadata.promptTokenCount) : 0;
  const outputTokens = hasCandidates ? Math.max(0, usageMetadata.candidatesTokenCount) : 0;
  const totalTokens = hasTotal ? Math.max(0, usageMetadata.totalTokenCount) : inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    available: hasPrompt || hasCandidates || hasTotal,
  };
}

async function callGeminiRaw(
  apiKey: string,
  contents: any[],
  useJsonSchema?: any,
  options?: GeminiCallOptions,
): Promise<{ text: string; tokenUsage: number; usage: TokenUsageBreakdown }> {
  // @google/generative-ai 0.24.1 discards HTTP headers when constructing its
  // FetchError. Use the same REST request/schema, preserving Retry-After and the
  // SDK's structured status/errorDetails. Keep the API key in a header, never in a URL.
  const generationConfig: Record<string, any> = {};
  if (useJsonSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = useJsonSchema;
  }
  if (typeof options?.maxOutputTokens === 'number' && Number.isFinite(options.maxOutputTokens) && options.maxOutputTokens > 0) {
    generationConfig.maxOutputTokens = Math.floor(options.maxOutputTokens);
  }
  const response = await fetch(GEMINI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: contents.map(part => typeof part === 'string' ? { text: part } : part) }],
      ...(Object.keys(generationConfig).length > 0 && { generationConfig }),
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as any;
    const error = new GoogleGenerativeAIFetchError('Gemini request failed', response.status, response.statusText, body.error?.details) as GoogleGenerativeAIFetchError & { retryAfterMs?: number };
    error.retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
    throw error;
  }
  const body = await response.json() as any;
  const candidate = body.candidates?.[0];
  const text = candidate?.content?.parts?.map((part: any) => part.text || '').join('') || '';
  if (!text || (candidate.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason))) {
    throw new GoogleGenerativeAIResponseError('Gemini returned no usable assessment', {});
  }
  const usage = extractTokenUsage(body.usageMetadata);
  return {
    text,
    tokenUsage: usage.totalTokens,
    usage,
  };
}

function shouldTryFallback(error: unknown): boolean {
  return (
    error instanceof GoogleGenerativeAIFetchError &&
    (error.status === 401 || error.status === 403 || error.status === 429)
  );
}

export async function generateAIContentWithUsage(
  contents: any[],
  useJsonSchema?: any,
  fallbackApiKey?: string,
  options?: GeminiCallOptions,
): Promise<{ text: string; tokenUsage: number; usage: TokenUsageBreakdown }> {
  const primaryKey = process.env.GEMINI_API_KEY?.trim() || '';
  const userKey = fallbackApiKey?.trim() || '';

  if (!primaryKey && userKey) {
    return callGeminiRaw(userKey, contents, useJsonSchema, options);
  }

  try {
    return await callGeminiRaw(primaryKey, contents, useJsonSchema, options);
  } catch (error) {
    if (userKey && userKey !== primaryKey && shouldTryFallback(error)) {
      return await callGeminiRaw(userKey, contents, useJsonSchema, options);
    }
    throw error;
  }
}

export async function generateAIContent(
  contents: any[],
  useJsonSchema?: any,
  fallbackApiKey?: string,
): Promise<{ text: string; tokenUsage: number }> {
  const result = await generateAIContentWithUsage(contents, useJsonSchema, fallbackApiKey);
  return { text: result.text, tokenUsage: result.tokenUsage };
}
