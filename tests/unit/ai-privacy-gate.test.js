const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createOpenRouterChatProvider } = require('../../src/providers/openrouter-chat.provider');
const verification = require('../../src/services/ai-answer-verification.service');
const { getLlmProvider } = require('../../src/providers/llm.provider');
const env = require('../../src/config/env');

const FREE_ENTRY = { id: 'test/model:free', pricing: { prompt: '0', completion: '0' } };

function gatedProvider(fetchImpl) {
	return createOpenRouterChatProvider({
		apiKey: 'test-key',
		baseUrl: 'https://openrouter.test/api/v1',
		models: ['test/model:free'],
		verifierModel: 'test/verifier:free',
		appName: 'CBCM-Test',
		dataSharingApproved: false,
		maxRetries: 2,
		requestTimeoutMs: 1000,
		// No catalogue injection: any catalogue fetch would hit fetchImpl.
		fetchImpl,
	});
}

test('privacy gate blocks generation before any HTTP request', async () => {
	let httpCalls = 0;
	const provider = gatedProvider(async () => {
		httpCalls += 1;
		return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
	});

	await assert.rejects(
		provider.generateContent({ contents: [{ role: 'user', parts: [{ text: 'secret prompt' }] }] }),
		(error) => error.code === 'AI_DATA_SHARING_NOT_APPROVED' && error.statusCode === 503
	);
	// Zero calls proves neither /chat/completions nor /models (catalogue
	// validation) was reached — assertConfigured runs before both.
	assert.equal(httpCalls, 0);
});

test('privacy gate blocks verification before any HTTP request', async () => {
	let httpCalls = 0;
	const provider = gatedProvider(async () => {
		httpCalls += 1;
		return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
	});

	const verdict = await verification.verifyAnswer({
		question: 'q',
		chunks: [{ chunk_id: 1, content: 'evidence' }],
		answer: 'A plain answer without citations.',
		role: 'mentee',
		chat: provider,
	});

	// Safe failure path: verdict fail, never an approval.
	assert.equal(verdict.verdict, 'fail');
	assert.equal(httpCalls, 0);
});

test('LLM dispatch uses OpenRouter for chat and fails closed without Gemini fallback', async () => {
	// env.LLM_PROVIDER=openrouter in the test .env; if it ever changes this
	// test should be updated to match the configured provider.
	const provider = getLlmProvider();
	assert.equal(provider.chatProviderName(), 'openrouter');
	// Embeddings remain on the Gemini path inside the same provider object.
	assert.equal(typeof provider.embedContent, 'function');

	if (env.OPENROUTER_DATA_SHARING_APPROVED !== true) {
		// Gate closed: generation must reject with the privacy error rather
		// than silently routing the prompt to Gemini.
		await assert.rejects(
			provider.generateContent({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
			(error) => error.code === 'AI_DATA_SHARING_NOT_APPROVED'
		);
	}
});
