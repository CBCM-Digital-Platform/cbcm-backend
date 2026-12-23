const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const env = require('../config/env');
const { getLlmProvider } = require('../providers/llm.provider');
const { getRagRetriever } = require('../providers/rag-retriever.provider');
const repository = require('../repositories/ai-assistant.repository');
const safetyService = require('./ai-safety.service');
const usageService = require('./ai-usage.service');
const contextService = require('./ai-context.service');
const assistantService = require('./ai-assistant.service');
const verificationService = require('./ai-answer-verification.service');
const accessService = require('./ai-access.service');
const examQuestionIndex = require('./exam-question-index.service');
const { buildMenteePrompt } = require('../prompts/mentee.prompt');
const { buildMentorPrompt } = require('../prompts/mentor.prompt');
const { buildSourcesFooter, EXAM_PROTECTION_NOTICE } = require('../prompts/system.prompt');

const CHAT_ROLES = Object.freeze([Role.MENTEE, Role.MENTOR, Role.FACILITY_ADMIN, Role.ADMIN]);

const SAFE_ABSTENTION = 'I could not verify an answer against the approved CBCM knowledge base, so I do not want to give you information I cannot stand behind. Please rephrase your question, consult your mentor or supervisor, or review the approved learning materials.';

function toCitation(chunk) {
	return {
		source: chunk.document_title || 'CBCM Knowledge Base',
		excerpt: String(chunk.content || '').slice(0, 500),
		document_id: chunk.document_id,
		document_version_id: chunk.document_version_id || null,
		chunk_id: chunk.chunk_id,
		page_number: chunk.page_number ?? null,
		section_heading: chunk.section_heading || null,
	};
}

function dedupeChunks(chunks) {
	const seen = new Set();
	return (chunks || []).filter((chunk) => {
		const key = `${chunk.document_id}:${chunk.chunk_id}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * Generation + verification pipeline.
 *
 * Technical failures (429/5xx/timeouts) advance to the next configured model.
 * Successful-but-unverified answers also advance — quality fallback is
 * application-level because OpenRouter's models[] routing cannot detect
 * hallucinated-but-HTTP-200 responses.
 *
 * Returns { generated, attempts, verifications, verification, exhausted }.
 * `exhausted` means candidates were produced but none passed verification;
 * the caller must abstain rather than return an unverified answer.
 */
async function runGenerationPipeline({ provider, prompt, question, chunks, role, verifier, maxFallbacks }) {
	const verifyActive = verifier ? true : verificationService.isVerificationActive();
	const verify = verifier || verificationService;
	const models = typeof provider.generationModels === 'function' ? provider.generationModels() : [];
	const candidates = models.length ? models.slice(0, 1 + maxFallbacks) : [undefined];
	const attempts = [];
	const verifications = [];
	let lastTechnicalError = null;
	let sawCandidate = false;

	for (const model of candidates) {
		let generated;
		try {
			generated = await provider.generateContent({
				contents: [{ role: 'user', parts: [{ text: prompt }] }],
				model,
			});
		} catch (error) {
			attempts.push({
				model: model || null,
				outcome: 'technical_error',
				code: error?.code || 'AI_ERROR',
			});
			lastTechnicalError = error;
			continue;
		}
		sawCandidate = true;
		const generationAttempt = {
			model: generated.model || model || null,
			outcome: 'candidate',
			usage: generated.usage || null,
		};
		attempts.push(generationAttempt);
		if (!verifyActive) {
			return {
				generated,
				attempts,
				verifications,
				verification: null,
				exhausted: false,
				fallbackUsed: attempts.length > 1,
			};
		}
		const verdict = await verify.verifyAnswer({
			question,
			chunks,
			answer: generated.text,
			role,
		});
		verifications.push({
			model: verdict?.model || null,
			verdict: verdict?.verdict || 'fail',
			usage: verdict?.usage || null,
		});
		generationAttempt.outcome = verdict?.verdict === 'pass' ? 'accepted' : (verdict?.verdict || 'rejected');
		if (verdict?.verdict === 'pass') {
			return {
				generated,
				attempts,
				verifications,
				verification: verdict,
				exhausted: false,
				fallbackUsed: attempts.length > 1,
			};
		}
	}

	if (sawCandidate) {
		return { generated: null, attempts, verifications, verification: null, exhausted: true };
	}
	throw lastTechnicalError;
}

async function sendMessage({ user, conversationId, content, llm, retriever, verifier, accessScope, examIndex } = {}) {
	const role = String(user?.role || '').toLowerCase();
	if (!CHAT_ROLES.includes(role)) {
		throw new AppError('Your role does not have access to the AI assistant.', 403, 'FORBIDDEN');
	}
	const text = String(content || '').trim();
	if (!text) {
		throw new AppError('Message content is required.', 400, 'VALIDATION_ERROR');
	}
	if (text.length > 4000) {
		throw new AppError('Message content must not exceed 4000 characters.', 400, 'VALIDATION_ERROR');
	}

	const conversation = await repository.findConversationById(Number(conversationId), user.id);
	if (!conversation) {
		throw new AppError('Conversation not found.', 404, 'NOT_FOUND');
	}
	if (conversation.status !== 'active') {
		throw new AppError('This conversation is archived.', 409, 'CONVERSATION_ARCHIVED');
	}

	// Safety gate runs before any provider call.
	const safety = await safetyService.evaluateMessage({
		content: text,
		userId: user.id,
		conversationId: conversation.id,
	});

	const startedAt = Date.now();
	const provider = llm || getLlmProvider();

	// Persist the user message first so history includes it on retry paths.
	const userMessage = await sequelize.transaction(async (transaction) => {
		const message = await repository.createMessage({
			conversation_id: conversation.id,
			role: 'user',
			content: text,
		}, transaction);
		await repository.touchConversation(conversation.id, transaction);
		return message;
	});

	// Emergency short-circuit: no provider call, no retrieval.
	if (safety.finding?.category === 'emergency') {
		const assistantMessage = await repository.createMessage({
			conversation_id: conversation.id,
			role: 'assistant',
			content: safety.response,
			model: 'safety-filter',
		});
		await usageService.logUsage({
			user_id: user.id,
			conversation_id: conversation.id,
			message_id: assistantMessage.id,
			model: 'safety-filter',
			status: 'blocked',
			error_code: 'SAFETY_EMERGENCY',
			latency_ms: Date.now() - startedAt,
		});
		return {
			conversationId: conversation.id,
			userMessageId: userMessage.id,
			assistantMessage: {
				id: assistantMessage.id,
				role: 'assistant',
				content: safety.response,
				citations: [],
				sources: [],
				safetyNotice: true,
				createdAt: assistantMessage.created_at,
			},
			sources: [],
			usage: null,
		};
	}

	try {
		const context = await contextService.buildAssistantContext(user);
		const rag = retriever || getRagRetriever();
		const resolved = accessScope || await accessService.resolveRetrievalScope(user);
		const scope = typeof resolved === 'string'
			? { accessScope: resolved, allowedThematicAreaIds: null }
			: resolved;
		const index = examIndex === undefined ? examQuestionIndex : examIndex;

		// Retrieval and exam-question recognition run in parallel. Exam matches
		// never enter the retrieval context — they only switch the response
		// into conceptual-guidance mode.
		const [rawChunks, examMatch] = await Promise.all([
			rag.retrieve({
				query: text,
				filters: {
					accessScope: scope.accessScope,
					allowedThematicAreaIds: scope.allowedThematicAreaIds,
					excludeExamContent: true,
				},
			}),
			index
				? index.matchExamQuestion({ query: text, llm: provider }).catch((error) => {
					console.error('Exam question matching failed:', error?.message || error);
					return { matched: false };
				})
				: Promise.resolve({ matched: false }),
		]);
		const chunks = dedupeChunks(rawChunks);
		const examProtection = examMatch?.matched
			? {
				questionClassification: 'protected_exam_related',
				directAnswerAllowed: false,
				responseMode: 'conceptual_guidance',
				examStage: examMatch.stage || null,
				matchScore: examMatch.score != null ? Number(examMatch.score.toFixed(4)) : null,
			}
			: null;

		const history = (await repository.listMessages(conversation.id, { limit: assistantService.HISTORY_LIMIT }))
			.filter((message) => message.id !== userMessage.id && ['user', 'assistant'].includes(message.role))
			.reverse()
			.map((message) => ({ role: message.role, content: message.content }));

		const mentorContext = context.personalized && role === Role.MENTOR
			? 'Mentor profile context is available per privacy configuration.'
			: null;

		let prompt = role === Role.MENTOR || role === Role.FACILITY_ADMIN || role === Role.ADMIN
			? buildMentorPrompt({ question: text, history, chunks, mentorContext })
			: buildMenteePrompt({ question: text, history, chunks, learnerScope: scope.learnerScope || null });

		if (safety.notice) {
			// Patient-data notice is appended as a system-style instruction line.
			prompt += `\n\nAdditional instruction: ${safety.notice}`;
		}
		if (examProtection) {
			prompt += `\n\n${EXAM_PROTECTION_NOTICE}`;
		}

		const pipeline = await runGenerationPipeline({
			provider,
			prompt,
			question: text,
			chunks,
			role,
			verifier,
			maxFallbacks: env.AI_QUALITY_MAX_FALLBACKS,
		});

		// Every candidate failed evidence verification: persist a safe
		// abstention instead of returning an unverified answer.
		if (pipeline.exhausted) {
			const abstainMessage = await repository.createMessage({
				conversation_id: conversation.id,
				role: 'assistant',
				content: SAFE_ABSTENTION,
				model: null,
			});
			await repository.touchConversation(conversation.id);
			await usageService.logUsage({
				user_id: user.id,
				conversation_id: conversation.id,
				message_id: abstainMessage.id,
				model: null,
				latency_ms: Date.now() - startedAt,
				status: 'abstained',
				error_code: 'AI_VERIFICATION_FAILED',
			});
			for (const verification of pipeline.verifications) {
				await usageService.logUsage({
					user_id: user.id,
					conversation_id: conversation.id,
					model: verification.model || null,
					...usageService.extractTokenUsage(verification.usage),
					latency_ms: Date.now() - startedAt,
					status: verification.verdict === 'pass' ? 'success' : 'error',
					error_code: `AI_VERIFICATION_${String(verification.verdict || 'fail').toUpperCase()}`,
				});
			}
			return {
				conversationId: conversation.id,
				userMessageId: userMessage.id,
				assistantMessage: {
					id: abstainMessage.id,
					role: 'assistant',
					content: SAFE_ABSTENTION,
					model: null,
					citations: [],
					sources: [],
					safetyNotice: Boolean(safety.notice),
					verificationStatus: 'failed',
					fallbackUsed: pipeline.attempts.length > 1,
					generationAttempts: pipeline.attempts.length,
					createdAt: abstainMessage.created_at,
				},
				sources: [],
				usage: {
					model: null,
					latencyMs: Date.now() - startedAt,
					retrievedChunks: chunks.length,
					verificationStatus: 'failed',
					fallbackUsed: pipeline.attempts.length > 1,
					generationAttempts: pipeline.attempts.length,
				},
			};
		}

		const generated = pipeline.generated;
		const citations = chunks.map(toCitation);
		const sources = buildSourcesFooter(chunks)
			? JSON.parse(buildSourcesFooter(chunks))
			: [];

		// Audit every generation attempt that was not accepted, plus each
		// verification call, so fallback activity is visible in ai_usage_logs.
		for (const attempt of pipeline.attempts) {
			if (attempt.outcome === 'accepted') continue;
			await usageService.logUsage({
				user_id: user.id,
				conversation_id: conversation.id,
				model: attempt.model || null,
				...usageService.extractTokenUsage(attempt.usage),
				latency_ms: Date.now() - startedAt,
				status: 'error',
				error_code: attempt.outcome === 'technical_error' ? attempt.code : `AI_VERIFICATION_${String(attempt.outcome || 'fail').toUpperCase()}`,
			});
		}
		for (const verification of pipeline.verifications) {
			if (verification.verdict === 'pass') continue;
			await usageService.logUsage({
				user_id: user.id,
				conversation_id: conversation.id,
				model: verification.model || null,
				...usageService.extractTokenUsage(verification.usage),
				latency_ms: Date.now() - startedAt,
				status: 'error',
				error_code: `AI_VERIFICATION_${String(verification.verdict || 'fail').toUpperCase()}`,
			});
		}

		const tokenUsage = usageService.extractTokenUsage(generated.usage);
		const assistantMessage = await sequelize.transaction(async (transaction) => {
			const message = await repository.createMessage({
				conversation_id: conversation.id,
				role: 'assistant',
				content: generated.text,
				model: generated.model,
				token_usage: generated.usage || null,
			}, transaction);
			await repository.createCitations(message.id, citations, transaction);
			await repository.touchConversation(conversation.id, transaction);
			return message;
		});

		await usageService.logUsage({
			user_id: user.id,
			conversation_id: conversation.id,
			message_id: assistantMessage.id,
			model: generated.model,
			...tokenUsage,
			latency_ms: Date.now() - startedAt,
			status: 'success',
		});

		return {
			conversationId: conversation.id,
			userMessageId: userMessage.id,
			assistantMessage: {
				id: assistantMessage.id,
				role: 'assistant',
				content: generated.text,
				model: generated.model,
				tokenUsage: generated.usage || null,
				citations,
				sources,
				safetyNotice: Boolean(safety.notice),
				verificationStatus: pipeline.verification ? pipeline.verification.verdict : 'skipped',
				verificationModel: pipeline.verification?.model || null,
				fallbackUsed: Boolean(pipeline.fallbackUsed),
				generationAttempts: pipeline.attempts.length,
				...(examProtection || {}),
				createdAt: assistantMessage.created_at,
			},
			sources,
			usage: {
				model: generated.model,
				...tokenUsage,
				latencyMs: Date.now() - startedAt,
				retrievedChunks: chunks.length,
				verificationStatus: pipeline.verification ? pipeline.verification.verdict : 'skipped',
				fallbackUsed: Boolean(pipeline.fallbackUsed),
				generationAttempts: pipeline.attempts.length,
			},
		};
	} catch (error) {
		await usageService.logUsage({
			user_id: user.id,
			conversation_id: conversation.id,
			model: null,
			latency_ms: Date.now() - startedAt,
			status: 'error',
			error_code: error?.code || 'AI_ERROR',
		});
		throw error;
	}
}

module.exports = {
	sendMessage,
	toCitation,
	dedupeChunks,
	SAFE_ABSTENTION,
};
