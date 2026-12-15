const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createOpenRouterChatProvider } = require('../../src/providers/openrouter-chat.provider');

const FREE_ENTRY = { id: 'test/model:free', pricing: { prompt: '0', completion: '0' }, context_length: 128000 };
const PAID_ENTRY = { id: 'test/model-paid', pricing: { prompt: '0.000001', completion: '0.000002' }, context_length: 128000 };

function catalogueMap(entries) {
	return { at: Date.now(), models: new Map(entries.map((entry) => [entry.id, entry])) };
}

function jsonResponse(payload, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => payload,
		text: async () => JSON.stringify(payload),
	};
}

function chatPayload({ model = 'test/model:free', text = 'hello', usage } = {}) {
	return {
		model,
		choices: [{ message: { content: text }, finish_reason: 'stop' }],
		usage: usage || { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
	};
}

function providerWith(fetchImpl, overrides = {}) {
	return createOpenRouterChatProvider({
		apiKey: 'test-key',
		baseUrl: 'https://openrouter.test/api/v1',
		models: ['test/model:free'],
		verifierModel: 'test/verifier:free',
		appName: 'CBCM-Test',
		dataSharingApproved: true,
		maxRetries: 0,
		requestTimeoutMs: 1000,
		catalogue: catalogueMap([FREE_ENTRY, { ...PAID_ENTRY }]),
		fetchImpl,
		...overrides,
	});
}

test('openrouter provider rejects missing api key, models, and privacy gate', async () => {
	const noKey = providerWith(async () => jsonResponse({}), { apiKey: '' });
	await assert.rejects(noKey.generateChat({ messages: [{ role: 'user', content: 'hi' }] }), { code: 'AI_NOT_CONFIGURED' });

	const noModels = providerWith(async () => jsonResponse({}), { models: [] });
	await assert.rejects(noModels.generateChat({ messages: [{ role: 'user', content: 'hi' }] }), { code: 'AI_NOT_CONFIGURED' });

	const gated = providerWith(async () => jsonResponse({}), { dataSharingApproved: false });
	await assert.rejects(gated.generateChat({ messages: [{ role: 'user', content: 'hi' }] }), { code: 'AI_DATA_SHARING_NOT_APPROVED' });
});

test('openrouter provider sends a chat completion and maps the response', async () => {
	const requests = [];
	const provider = providerWith(async (url, options) => {
		requests.push({ url, options });
		return jsonResponse(chatPayload({ model: 'test/model:free', text: 'grounded answer' }));
	});

	const result = await provider.generateContent({
		contents: [{ role: 'user', parts: [{ text: 'full prompt' }] }],
	});

	assert.equal(result.text, 'grounded answer');
	assert.equal(result.model, 'test/model:free');
	assert.equal(result.usage.total_tokens, 18);
	assert.equal(result.finishReason, 'stop');
	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'https://openrouter.test/api/v1/chat/completions');
	assert.equal(requests[0].options.headers.Authorization, 'Bearer test-key');
	const body = JSON.parse(requests[0].options.body);
	assert.equal(body.model, 'test/model:free');
	assert.equal(body.messages.length, 1);
	assert.equal(body.messages[0].content, 'full prompt');
	assert.equal(body.max_tokens, 2048);
	assert.equal(body.models, undefined);
	assert.equal(body.route, undefined);
});

test('openrouter provider retries retryable failures then succeeds', async () => {
	let calls = 0;
	const provider = providerWith(async () => {
		calls += 1;
		if (calls === 1) return jsonResponse({ error: 'rate limited' }, 429);
		return jsonResponse(chatPayload({ text: 'recovered' }));
	}, { maxRetries: 2 });

	const result = await provider.generateChat({ messages: [{ role: 'user', content: 'hi' }] });
	assert.equal(result.text, 'recovered');
	assert.equal(calls, 2);
});

test('openrouter provider maps persistent failures to AI error codes', async () => {
	const rateLimited = providerWith(async () => jsonResponse({ error: 'slow down' }, 429), { maxRetries: 1 });
	await assert.rejects(
		rateLimited.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_RATE_LIMITED' }
	);

	const serverError = providerWith(async () => jsonResponse({ error: 'boom' }, 500), { maxRetries: 0 });
	await assert.rejects(
		serverError.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_PROVIDER_ERROR' }
	);

	const badRequest = providerWith(async () => jsonResponse({ error: 'bad' }, 400), { maxRetries: 0 });
	await assert.rejects(
		badRequest.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_REQUEST_FAILED' }
	);
});

test('openrouter provider retries network failures then classifies the error', async () => {
	let calls = 0;
	const networkDown = providerWith(async () => {
		calls += 1;
		const error = new Error('socket hang up');
		error.code = 'ECONNRESET';
		throw error;
	}, { maxRetries: 2 });

	await assert.rejects(
		networkDown.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_PROVIDER_ERROR' }
	);
	assert.equal(calls, 3); // initial attempt + 2 retries, all exhausted
});

test('openrouter provider times out slow requests', async () => {
	const provider = providerWith((_url, options) => new Promise((_resolve, reject) => {
		options.signal.addEventListener('abort', () => {
			const error = new Error('aborted');
			error.name = 'AbortError';
			reject(error);
		});
	}), { requestTimeoutMs: 10 });

	await assert.rejects(
		provider.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_TIMEOUT' }
	);
});

test('openrouter provider rejects models missing from catalogue or not free', async () => {
	const unknown = providerWith(async () => jsonResponse(chatPayload()), {
		models: ['test/not-in-catalogue:free'],
	});
	await assert.rejects(
		unknown.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_MODEL_NOT_ALLOWED' }
	);

	const paid = providerWith(async () => jsonResponse(chatPayload()), {
		models: ['test/model-paid'],
	});
	await assert.rejects(
		paid.generateChat({ messages: [{ role: 'user', content: 'hi' }] }),
		{ code: 'AI_MODEL_NOT_ALLOWED' }
	);
});

test('openrouter provider exposes generation and verifier model lists', () => {
	const provider = providerWith(async () => jsonResponse(chatPayload()), {
		models: ['a/model:free', 'b/model:free'],
		verifierModel: 'c/verifier:free',
	});
	assert.deepEqual(provider.generationModels(), ['a/model:free', 'b/model:free']);
	assert.equal(provider.verifierModel(), 'c/verifier:free');
	assert.equal(provider.isConfigured(), true);
});
