process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { sequelize, User, AIDocument, AIDocumentChunk } = require('../../src/models');
const repository = require('../../src/repositories/ai-assistant.repository');
const chatService = require('../../src/services/ai-chat.service');
const env = require('../../src/config/env');

let mentee;
let knowledgeDocument;
let knowledgeChunk;

const CHUNK = {
	chunk_id: null,
	document_id: null,
	document_version_id: null,
	document_title: 'IPC Mentorship Manual',
	document_version: '2024.1',
	chunk_index: 0,
	content: 'Hand hygiene is the first line of defense.',
	page_number: 4,
	section_heading: 'Standard Precautions',
	score: 0.9,
	distance: 0.1,
};

function mockRetriever() {
	return { retrieve: async () => [{ ...CHUNK, chunk_id: knowledgeChunk.id, document_id: knowledgeDocument.id }] };
}

// Queue-driven LLM mock: each generateContent call consumes the next item.
// items: { text?, actualModel?, error? }
function mockLlmQueue(items, modelIds) {
	const calls = [];
	let index = 0;
	return {
		calls,
		generationModels: () => modelIds || items.map((_, i) => `model-${i + 1}`),
		generateContent: async ({ model }) => {
			calls.push(model);
			const item = items[Math.min(index, items.length - 1)];
			index += 1;
			if (item.error) {
				const error = new Error(item.error);
				error.code = item.errorCode || 'AI_PROVIDER_ERROR';
				throw error;
			}
			return {
				text: item.text,
				model: item.actualModel || model || 'model-1',
				usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
				finishReason: 'STOP',
			};
		},
	};
}

function mockVerifier(verdicts) {
	const calls = [];
	let index = 0;
	return {
		calls,
		verifyAnswer: async ({ answer }) => {
			calls.push(answer);
			const verdict = verdicts[Math.min(index, verdicts.length - 1)] || { verdict: 'pass', grounded: true };
			index += 1;
			return { ...verdict, model: 'verifier/model:free', usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } };
		},
	};
}

async function newConversation() {
	return repository.createConversation({ userId: mentee.id });
}

before(async () => {
	await sequelize.sync({ force: false });
	mentee = await User.create({
		full_name: 'Fallback Mentee',
		email: 'ai-fallback-mentee@test.local',
		role: 'mentee',
		status: 'active',
	});
	knowledgeDocument = await AIDocument.create({
		title: 'IPC Mentorship Manual',
		status: 'approved',
		uploaded_by: mentee.id,
	});
	knowledgeChunk = await AIDocumentChunk.create({
		document_id: knowledgeDocument.id,
		chunk_index: 0,
		content: 'Hand hygiene is the first line of defense.',
	});
});

test('primary model answer that passes verification is returned without fallback', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([{ text: 'Wash hands [source 1].', actualModel: 'google/gemma-4-31b-it:free' }]);
	const verifier = mockVerifier([{ verdict: 'pass', grounded: true }]);

	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'How do I prevent infection?',
		llm,
		retriever: mockRetriever(),
		verifier,
	});

	assert.equal(llm.calls.length, 1);
	assert.equal(verifier.calls.length, 1);
	assert.equal(result.assistantMessage.model, 'google/gemma-4-31b-it:free');
	assert.equal(result.assistantMessage.verificationStatus, 'pass');
	assert.equal(result.assistantMessage.fallbackUsed, false);
	assert.equal(result.assistantMessage.generationAttempts, 1);
	assert.equal(result.usage.fallbackUsed, false);
});

test('unsupported primary answer triggers quality fallback to the next model', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([
		{ text: 'Invented policy claim [source 1].', actualModel: 'model-a' },
		{ text: 'Verified answer [source 1].', actualModel: 'model-b' },
	]);
	const verifier = mockVerifier([
		{ verdict: 'fail', grounded: false, unsupportedClaims: ['invented policy'] },
		{ verdict: 'pass', grounded: true },
	]);

	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'What is the CBCM policy?',
		llm,
		retriever: mockRetriever(),
		verifier,
	});

	assert.equal(llm.calls.length, 2);
	assert.equal(verifier.calls.length, 2);
	assert.equal(result.assistantMessage.model, 'model-b');
	assert.equal(result.assistantMessage.content, 'Verified answer [source 1].');
	assert.equal(result.assistantMessage.fallbackUsed, true);
	assert.equal(result.assistantMessage.generationAttempts, 2);
});

test('first and second candidates failing verification falls through to the third model', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([
		{ text: 'bad one', actualModel: 'model-a' },
		{ text: 'bad two', actualModel: 'model-b' },
		{ text: 'good three [source 1].', actualModel: 'model-c' },
	]);
	const verifier = mockVerifier([
		{ verdict: 'fail', grounded: false },
		{ verdict: 'needs_review', grounded: false },
		{ verdict: 'pass', grounded: true },
	]);

	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'question',
		llm,
		retriever: mockRetriever(),
		verifier,
	});

	assert.equal(llm.calls.length, 3);
	assert.equal(verifier.calls.length, 3);
	assert.equal(result.assistantMessage.model, 'model-c');
	assert.equal(result.assistantMessage.content, 'good three [source 1].');
	assert.equal(result.assistantMessage.verificationStatus, 'pass');
	assert.equal(result.assistantMessage.fallbackUsed, true);
	assert.equal(result.assistantMessage.generationAttempts, 3);
});

test('all candidates failing verification returns a safe abstention', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([
		{ text: 'bad one', actualModel: 'model-a' },
		{ text: 'bad two', actualModel: 'model-b' },
		{ text: 'bad three', actualModel: 'model-c' },
	]);
	const verifier = mockVerifier([
		{ verdict: 'fail', grounded: false },
		{ verdict: 'needs_review', grounded: false },
		{ verdict: 'fail', grounded: false },
	]);

	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'Unanswerable question?',
		llm,
		retriever: mockRetriever(),
		verifier,
	});

	// Default AI_QUALITY_MAX_FALLBACKS=2 → primary + 2 alternatives = 3 attempts.
	assert.equal(llm.calls.length, 3);
	assert.equal(result.assistantMessage.model, null);
	assert.equal(result.assistantMessage.verificationStatus, 'failed');
	assert.equal(result.assistantMessage.citations.length, 0);
	assert.match(result.assistantMessage.content, /could not verify/i);
	assert.equal(result.assistantMessage.fallbackUsed, true);
});

test('technical failure advances to the next configured model', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([
		{ error: 'AI_RATE_LIMITED', errorCode: 'AI_RATE_LIMITED' },
		{ text: 'backup answer', actualModel: 'model-b' },
	]);
	const verifier = mockVerifier([{ verdict: 'pass', grounded: true }]);

	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'question',
		llm,
		retriever: mockRetriever(),
		verifier,
	});

	assert.equal(llm.calls.length, 2);
	assert.equal(result.assistantMessage.model, 'model-b');
	assert.equal(result.assistantMessage.fallbackUsed, true);
});

test('all models failing technically propagates the provider error', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([
		{ error: 'AI_PROVIDER_ERROR', errorCode: 'AI_PROVIDER_ERROR' },
		{ error: 'AI_PROVIDER_ERROR', errorCode: 'AI_PROVIDER_ERROR' },
	]);

	await assert.rejects(
		chatService.sendMessage({
			user: mentee,
			conversationId: conversation.id,
			content: 'question',
			llm,
			retriever: mockRetriever(),
			verifier: mockVerifier([{ verdict: 'pass' }]),
		}),
		{ code: 'AI_PROVIDER_ERROR' }
	);
});

test('quality fallback count respects AI_QUALITY_MAX_FALLBACKS', async () => {
	const conversation = await newConversation();
	const original = env.AI_QUALITY_MAX_FALLBACKS;
	env.AI_QUALITY_MAX_FALLBACKS = 1;
	try {
		const llm = mockLlmQueue([
			{ text: 'bad', actualModel: 'model-a' },
			{ text: 'also bad', actualModel: 'model-b' },
			{ text: 'never reached', actualModel: 'model-c' },
		]);
		const verifier = mockVerifier([{ verdict: 'fail' }, { verdict: 'fail' }]);
		const result = await chatService.sendMessage({
			user: mentee,
			conversationId: conversation.id,
			content: 'question',
			llm,
			retriever: mockRetriever(),
			verifier,
		});
		assert.equal(llm.calls.length, 2);
		assert.equal(result.assistantMessage.verificationStatus, 'failed');
	} finally {
		env.AI_QUALITY_MAX_FALLBACKS = original;
	}
});

test('verification skipped when no verifier is active preserves legacy behavior', async () => {
	const conversation = await newConversation();
	const llm = mockLlmQueue([{ text: 'direct answer', actualModel: 'mock-gemini' }]);
	const result = await chatService.sendMessage({
		user: mentee,
		conversationId: conversation.id,
		content: 'question',
		llm,
		retriever: mockRetriever(),
	});
	assert.equal(result.assistantMessage.content, 'direct answer');
	assert.equal(result.assistantMessage.verificationStatus, 'skipped');
});
