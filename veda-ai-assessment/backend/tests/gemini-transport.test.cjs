const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GoogleGenerativeAIFetchError } = require('@google/generative-ai');
const { generateAIContent, generateAIContentWithUsage } = require('../src/utils/llmRouter');
const { classifyFailure } = require('../src/utils/assessmentRetry');

test('Gemini transport preserves the model, schema, inline material and total tokens', async t => {
  const schema = { type: 'object', properties: { sections: { type: 'array' } } };
  const inline = { inlineData: { mimeType: 'application/pdf', data: 'mock-only' } };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    assert.ok(!url.includes('key='));
    const body = JSON.parse(options.body);
    assert.deepEqual(body.contents, [{ role: 'user', parts: [inline, { text: 'prompt unchanged' }] }]);
    assert.deepEqual(body.generationConfig, { responseMimeType: 'application/json', responseSchema: schema });
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"sections":[]}' }] } }], usageMetadata: { totalTokenCount: 12 } }));
  });
  assert.deepEqual(await generateAIContent([inline, 'prompt unchanged'], schema), { text: '{"sections":[]}', tokenUsage: 12 });
  assert.equal(calls, 1);
});

test('HTTP failure retains SDK errorDetails and Retry-After without logging URLs, prompts or keys', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: 'sensitive source and credentials', details: [
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '10s' },
    ] } }), { status: 429, headers: { 'Retry-After': '30' } });
  });
  await assert.rejects(generateAIContent(['sensitive source']), error => {
    assert.ok(error instanceof GoogleGenerativeAIFetchError);
    assert.equal(error.status, 429);
    assert.equal(error.errorDetails.length, 1);
    assert.equal(classifyFailure(error).retryAfterMs, 30000);
    assert.doesNotMatch(error.message, /sensitive|credentials|https|key=/);
    return true;
  });
  assert.equal(calls, 1, 'transport must never add hidden retries');
});

test('network error preserves structured cause for retry classification', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed', { cause: { code: 'ETIMEDOUT' } }); });
  await assert.rejects(generateAIContent(['prompt']), error => classifyFailure(error).retryable);
});

test('blocked or empty model output is permanent rather than repeatedly billed', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] })));
  await assert.rejects(generateAIContent(['prompt']), error => classifyFailure(error).category === 'invalid_response' && !classifyFailure(error).retryable);
});

test('BYOK fallback key takes over on primary 429 quota/rate error', async t => {
  const prev = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'primary-test-key';
  const usedKeys = [];
  t.after(() => { process.env.GEMINI_API_KEY = prev; });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const key = options.headers['x-goog-api-key'];
    usedKeys.push(key);
    if (key === 'primary-test-key') {
      return new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429 });
    }
    return new Response(JSON.stringify({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"sections":[]}' }] } }],
      usageMetadata: { totalTokenCount: 7 },
    }));
  });
  const result = await generateAIContent(['prompt'], undefined, 'user-byok-key');
  assert.deepEqual(usedKeys, ['primary-test-key', 'user-byok-key']);
  assert.deepEqual(result, { text: '{"sections":[]}', tokenUsage: 7 });
});

test('BYOK fallback key is used directly when primary server key is missing', async t => {
  const prev = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const usedKeys = [];
  t.after(() => { process.env.GEMINI_API_KEY = prev; });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    usedKeys.push(options.headers['x-goog-api-key']);
    return new Response(JSON.stringify({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"sections":[]}' }] } }],
      usageMetadata: { totalTokenCount: 5 },
    }));
  });
  const result = await generateAIContent(['prompt'], undefined, 'user-byok-only');
  assert.deepEqual(usedKeys, ['user-byok-only']);
  assert.deepEqual(result, { text: '{"sections":[]}', tokenUsage: 5 });
});

test('BYOK fallback is skipped for non-quota 400 invalid requests', async t => {
  const prev = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'primary-test-key';
  const usedKeys = [];
  t.after(() => { process.env.GEMINI_API_KEY = prev; });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    usedKeys.push(options.headers['x-goog-api-key']);
    return new Response(JSON.stringify({ error: { message: 'bad request' } }), { status: 400 });
  });
  await assert.rejects(generateAIContent(['prompt'], undefined, 'user-byok-key'), error => error.status === 400);
  assert.deepEqual(usedKeys, ['primary-test-key']);
});

test('generateAIContentWithUsage captures input, output, total tokens and passes maxOutputTokens', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.maxOutputTokens, 4096);
    return new Response(JSON.stringify({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"answers":[]}' }] } }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 340, totalTokenCount: 460 },
    }));
  });
  const res = await generateAIContentWithUsage(['prompt'], { type: 'object' }, undefined, { maxOutputTokens: 4096 });
  assert.deepEqual(res, {
    text: '{"answers":[]}',
    tokenUsage: 460,
    usage: { inputTokens: 120, outputTokens: 340, totalTokens: 460, available: true },
  });
});

test('generateAIContentWithUsage marks usage unavailable when metadata is absent', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"answers":[]}' }] } }],
  })));
  const res = await generateAIContentWithUsage(['prompt']);
  assert.deepEqual(res.usage, { inputTokens: 0, outputTokens: 0, totalTokens: 0, available: false });
});
