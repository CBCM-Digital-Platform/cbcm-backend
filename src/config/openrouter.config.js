const env = require('./env');
const AppError = require('../errors/app-error');

function parseModelList(raw) {
	return String(raw || '')
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean);
}

const openrouterConfig = Object.freeze({
	apiKey: env.OPENROUTER_API_KEY,
	baseUrl: env.OPENROUTER_BASE_URL,
	models: Object.freeze(parseModelList(env.OPENROUTER_MODELS)),
	verifierModel: env.OPENROUTER_VERIFIER_MODEL || null,
	appName: env.OPENROUTER_APP_NAME,
	dataSharingApproved: env.OPENROUTER_DATA_SHARING_APPROVED,
	maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
	temperature: env.AI_TEMPERATURE,
	requestTimeoutMs: env.AI_REQUEST_TIMEOUT,
	maxRetries: env.AI_MAX_RETRIES,
});

function isOpenRouterConfigured() {
	return Boolean(openrouterConfig.apiKey && openrouterConfig.models.length);
}

function isOpenRouterChatEnabled() {
	return env.LLM_PROVIDER === 'openrouter';
}

function isVerifierConfigured() {
	return Boolean(openrouterConfig.apiKey && openrouterConfig.verifierModel);
}

function assertDataSharingApproved() {
	if (!openrouterConfig.dataSharingApproved) {
		throw new AppError(
			'OpenRouter data sharing has not been approved for this environment. CBCM prompts and retrieved knowledge cannot be sent to external model providers.',
			503,
			'AI_DATA_SHARING_NOT_APPROVED'
		);
	}
}

function assertOpenRouterConfigured() {
	if (!openrouterConfig.apiKey) {
		throw new AppError(
			'The AI assistant is not configured. An OpenRouter API key is required.',
			503,
			'AI_NOT_CONFIGURED'
		);
	}
	if (!openrouterConfig.models.length) {
		throw new AppError(
			'The AI assistant is not configured. OPENROUTER_MODELS must list at least one model.',
			503,
			'AI_NOT_CONFIGURED'
		);
	}
	assertDataSharingApproved();
}

module.exports = {
	openrouterConfig,
	parseModelList,
	isOpenRouterConfigured,
	isOpenRouterChatEnabled,
	isVerifierConfigured,
	assertDataSharingApproved,
	assertOpenRouterConfigured,
};
