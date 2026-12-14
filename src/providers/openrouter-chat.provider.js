const AppError = require('../errors/app-error');
const {
	openrouterConfig,
	assertOpenRouterConfigured,
	assertDataSharingApproved,
} = require('../config/openrouter.config');

const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 500;
const CATALOGUE_TTL_MS = 15 * 60 * 1000;

function providerError(message, statusCode, code, details = []) {
	return new AppError(message, statusCode, code, details);
}

function extractStatus(error) {
	const status = Number(error?.status ?? error?.code ?? error?.response?.status);
	return Number.isFinite(status) ? status : null;
}

function isRetryableError(error) {
	const status = extractStatus(error);
	if (status === 429 || (status !== null && status >= 500)) return true;
	const message = String(error?.message || error || '').toLowerCase();
	return /rate.?limit|resource_exhausted|unavailable|deadline|timeout|econnreset|socket hang up|fetch failed|network/.test(message);
}

function classifyError(error) {
	if (error instanceof AppError) return error;
	const status = extractStatus(error);
	if (status === 429) {
		return providerError('The AI service is rate limited. Please try again shortly.', 429, 'AI_RATE_LIMITED');
	}
	if (status === 400 || status === 401 || status === 403) {
		return providerError('The AI service rejected the request.', 502, 'AI_REQUEST_FAILED', [String(error?.message || '')]);
	}
	return providerError('The AI service is temporarily unavailable.', 502, 'AI_PROVIDER_ERROR');
}

function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function contentsToMessages(contents) {
	const list = Array.isArray(contents) ? contents : [{ role: 'user', parts: [{ text: String(contents || '') }] }];
	return list.map((entry) => {
		const role = entry?.role === 'assistant' ? 'assistant' : entry?.role === 'system' ? 'system' : 'user';
		const parts = Array.isArray(entry?.parts) ? entry.parts : [];
		const text = parts.map((part) => part?.text || '').join('');
		return { role, content: text };
	});
}

function isFreeModelEntry(entry) {
	const pricing = entry?.pricing || {};
	return Number(pricing.prompt) === 0 && Number(pricing.completion) === 0;
}

function createOpenRouterChatProvider(options = {}) {
	const config = {
		apiKey: options.apiKey ?? openrouterConfig.apiKey,
		baseUrl: options.baseUrl ?? openrouterConfig.baseUrl,
		models: Object.freeze([...(options.models ?? openrouterConfig.models)]),
		verifierModel: options.verifierModel ?? openrouterConfig.verifierModel,
		appName: options.appName ?? openrouterConfig.appName,
		dataSharingApproved: options.dataSharingApproved ?? openrouterConfig.dataSharingApproved,
		maxOutputTokens: options.maxOutputTokens ?? openrouterConfig.maxOutputTokens,
		temperature: options.temperature ?? openrouterConfig.temperature,
		requestTimeoutMs: options.requestTimeoutMs ?? openrouterConfig.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
		maxRetries: options.maxRetries ?? openrouterConfig.maxRetries ?? DEFAULT_MAX_RETRIES,
	};

	const fetchImpl = options.fetchImpl || globalThis.fetch;
	let catalogueCache = options.catalogue || null;

	function assertConfigured() {
		if (!config.apiKey) {
			throw providerError(
				'The AI assistant is not configured. An OpenRouter API key is required.',
				503,
				'AI_NOT_CONFIGURED'
			);
		}
		if (!config.models.length) {
			throw providerError(
				'The AI assistant is not configured. OPENROUTER_MODELS must list at least one model.',
				503,
				'AI_NOT_CONFIGURED'
			);
		}
		if (!config.dataSharingApproved) {
			assertDataSharingApproved();
		}
	}

	async function fetchCatalogue() {
		if (catalogueCache && Date.now() - catalogueCache.at < CATALOGUE_TTL_MS) {
			return catalogueCache.models;
		}
		const response = await fetchImpl(`${config.baseUrl}/models`, {
			headers: { Authorization: `Bearer ${config.apiKey}` },
		});
		if (!response || !response.ok) {
			throw providerError('The OpenRouter model catalogue could not be retrieved.', 502, 'AI_PROVIDER_ERROR');
		}
		const payload = await response.json();
		const entries = Array.isArray(payload?.data) ? payload.data : [];
		catalogueCache = { at: Date.now(), models: new Map(entries.map((entry) => [entry.id, entry])) };
		return catalogueCache.models;
	}

	// Free-tier enforcement: every configured generation/verifier model must be
	// present in the live catalogue and priced at zero for prompt and completion.
	// Provider pricing can change, so this is re-checked at most every 15 minutes.
	async function assertModelsAllowed(models) {
		const catalogue = await fetchCatalogue();
		for (const model of models) {
			const entry = catalogue.get(model);
			if (!entry) {
				throw providerError(
					`The configured OpenRouter model "${model}" is not available in the model catalogue.`,
					503,
					'AI_MODEL_NOT_ALLOWED'
				);
			}
			if (!isFreeModelEntry(entry)) {
				throw providerError(
					`The configured OpenRouter model "${model}" is not a verified free model. Only zero-priced models are permitted.`,
					503,
					'AI_MODEL_NOT_ALLOWED'
				);
			}
		}
	}

	async function withTimeout(promiseFactory, timeoutMs, label) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			return await promiseFactory(controller.signal);
		} catch (error) {
			if (error?.name === 'AbortError') {
				throw providerError(`The AI request timed out while ${label}.`, 504, 'AI_TIMEOUT');
			}
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}

	async function callWithRetry(operation, label) {
		let lastError;
		for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
			try {
				return await withTimeout(operation, config.requestTimeoutMs, label);
			} catch (error) {
				lastError = error;
				if (error instanceof AppError || !isRetryableError(error) || attempt === config.maxRetries) {
					break;
				}
				const backoff = RETRY_BASE_DELAY_MS * 2 ** attempt + Math.floor(Math.random() * 100);
				await delay(backoff);
			}
		}
		throw classifyError(lastError);
	}

	async function requestChatCompletion({ model, messages, maxTokens, temperature, responseFormat }) {
		assertConfigured();
		const body = {
			model,
			messages,
			temperature: temperature ?? config.temperature,
			max_tokens: maxTokens ?? config.maxOutputTokens,
			// Single-model request: quality-based fallback is orchestrated by the
			// application so every candidate answer is verified independently.
			// OpenRouter still applies provider-level failover inside the request.
		};
		if (responseFormat) body.response_format = responseFormat;
		const response = await callWithRetry(async (signal) => {
			const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${config.apiKey}`,
					'X-Title': config.appName,
				},
				body: JSON.stringify(body),
				signal,
			});
			if (!res.ok) {
				let detail = '';
				try { detail = (await res.text()).slice(0, 500); } catch { /* ignore */ }
				const error = new Error(`OpenRouter request failed with status ${res.status}: ${detail}`);
				error.status = res.status;
				throw error;
			}
			return res.json();
		}, 'generating a response');

		const choice = response?.choices?.[0];
		const text = choice?.message?.content;
		return {
			text: typeof text === 'string' ? text : '',
			model: response?.model || model,
			usage: response?.usage || null,
			finishReason: choice?.finish_reason || null,
		};
	}

	async function generateChat({ messages, model, responseFormat, maxTokens, temperature } = {}) {
		assertConfigured();
		const targetModel = model || config.models[0];
		await assertModelsAllowed([targetModel, ...(model ? [] : config.models.slice(1))]);
		return requestChatCompletion({
			model: targetModel,
			messages,
			maxTokens,
			temperature,
			responseFormat,
		});
	}

	async function generateContent({ contents, model, generationConfig = {} } = {}) {
		const messages = contentsToMessages(contents);
		if (!messages.length || !messages.some((message) => message.content.trim())) {
			throw providerError('Message contents are required.', 400, 'VALIDATION_ERROR');
		}
		return generateChat({
			messages,
			model,
			maxTokens: generationConfig.maxOutputTokens,
			temperature: generationConfig.temperature,
		});
	}

	function generationModels() {
		return [...config.models];
	}

	function verifierModel() {
		return config.verifierModel || null;
	}

	return {
		name: 'openrouter',
		generateContent,
		generateChat,
		generationModels,
		verifierModel,
		isConfigured: () => Boolean(config.apiKey && config.models.length && config.dataSharingApproved),
	};
}

let sharedProvider = null;

function getOpenRouterChatProvider() {
	if (!sharedProvider) {
		sharedProvider = createOpenRouterChatProvider();
	}
	return sharedProvider;
}

module.exports = {
	createOpenRouterChatProvider,
	getOpenRouterChatProvider,
};
