const assert = require('node:assert/strict');
const { test } = require('node:test');
const verification = require('../../src/services/ai-answer-verification.service');

const CHUNKS = [
	{ chunk_id: 11, document_id: 5, document_title: 'IPC Manual', content: 'Hand hygiene is required before every patient contact.', page_number: 4 },
	{ chunk_id: 12, document_id: 5, document_title: 'IPC Manual', content: 'Gloves must be changed between patients.', page_number: 5 },
];

function verifierReturning(payload, { model = 'verifier/model:free', throwError = null } = {}) {
	const calls = [];
	return {
		calls,
		verifierModel: () => model,
		generateChat: async (request) => {
			calls.push(request);
			if (throwError) throw throwError;
			return {
				text: typeof payload === 'string' ? payload : JSON.stringify(payload),
				model,
				usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
			};
		},
	};
}

test('checkCitations flags source indices outside the retrieved set', () => {
	assert.deepEqual(verification.checkCitations('Per [source 1] and [source 2].', CHUNKS), []);
	assert.deepEqual(verification.checkCitations('Per [source 1] and [source 9].', CHUNKS), ['source 9']);
	assert.deepEqual(verification.checkCitations('No citations here.', CHUNKS), []);
	assert.deepEqual(verification.checkCitations('[source 0] bad', CHUNKS), ['source 0']);
});

test('verifyAnswer returns a normalized pass verdict', async () => {
	const chat = verifierReturning({
		verdict: 'pass',
		grounded: true,
		unsupportedClaims: [],
		contradictions: [],
		invalidCitations: [],
		reason: 'Claims match the retrieved evidence.',
	});
	const result = await verification.verifyAnswer({
		question: 'How do I prevent infection?',
		chunks: CHUNKS,
		answer: 'Wash your hands [source 1].',
		role: 'mentee',
		chat,
	});
	assert.equal(result.verdict, 'pass');
	assert.equal(result.grounded, true);
	assert.equal(result.model, 'verifier/model:free');
	assert.equal(chat.calls.length, 1);
	assert.equal(chat.calls[0].model, 'verifier/model:free');
	assert.equal(chat.calls[0].responseFormat.type, 'json_object');
});

test('verifyAnswer fails safely on fabricated citations without calling the verifier', async () => {
	const chat = verifierReturning({ verdict: 'pass' });
	const result = await verification.verifyAnswer({
		question: 'q',
		chunks: CHUNKS,
		answer: 'Trust me [source 42].',
		chat,
	});
	assert.equal(result.verdict, 'fail');
	assert.deepEqual(result.invalidCitations, ['source 42']);
	assert.equal(chat.calls.length, 0);
});

test('verifyAnswer fails safely on empty answers', async () => {
	const result = await verification.verifyAnswer({ question: 'q', chunks: CHUNKS, answer: '   ', chat: verifierReturning({}) });
	assert.equal(result.verdict, 'fail');
});

test('verifyAnswer parses fenced JSON and normalizes verdicts', async () => {
	const chat = verifierReturning('```json\n{"verdict":"needs_review","grounded":false,"unsupportedClaims":["dose claim"],"contradictions":[],"invalidCitations":[],"reason":"thin evidence"}\n```');
	const result = await verification.verifyAnswer({ question: 'q', chunks: CHUNKS, answer: 'answer', chat });
	assert.equal(result.verdict, 'needs_review');
	assert.deepEqual(result.unsupportedClaims, ['dose claim']);
});

test('verifyAnswer fails safely on malformed verifier output', async () => {
	for (const payload of ['not json at all', '{"verdict":"maybe"}', '']) {
		const result = await verification.verifyAnswer({
			question: 'q',
			chunks: CHUNKS,
			answer: 'answer',
			chat: verifierReturning(payload),
		});
		assert.equal(result.verdict, 'fail', `payload: ${payload}`);
	}
});

test('verifyAnswer fails safely when the verifier request fails', async () => {
	const error = new Error('boom');
	error.code = 'AI_PROVIDER_ERROR';
	const result = await verification.verifyAnswer({
		question: 'q',
		chunks: CHUNKS,
		answer: 'answer',
		chat: verifierReturning(null, { throwError: error }),
	});
	assert.equal(result.verdict, 'fail');
	assert.match(result.reason, /AI_PROVIDER_ERROR/);
});

test('verifyAnswer retries without response_format on request rejection', async () => {
	const calls = [];
	const chat = {
		verifierModel: () => 'verifier/model:free',
		generateChat: async (request) => {
			calls.push(request);
			if (request.responseFormat) {
				const error = new Error('response_format unsupported');
				error.code = 'AI_REQUEST_FAILED';
				throw error;
			}
			return { text: '{"verdict":"pass","grounded":true}', model: 'verifier/model:free', usage: null };
		},
	};
	const result = await verification.verifyAnswer({ question: 'q', chunks: CHUNKS, answer: 'answer', chat });
	assert.equal(result.verdict, 'pass');
	assert.equal(calls.length, 2);
	assert.equal(calls[1].responseFormat, undefined);
});

test('verification activity requires the env flag and a configured verifier', () => {
	// Test env has no OPENROUTER_* values, so the verifier is not configured.
	assert.equal(verification.isVerificationActive(), false);
});
