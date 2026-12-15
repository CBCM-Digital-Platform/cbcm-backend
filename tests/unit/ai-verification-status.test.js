const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const REPO_ROOT = path.join(__dirname, '..', '..');

const STATUS_SCRIPT = `
(async () => {
	const service = require('./src/services/ai-assistant.service');
	const status = await service.getStatus();
	console.log('STATUS_JSON:' + JSON.stringify({
		answerVerification: status.answerVerification,
		privacyGate: status.privacyGate,
		ready: status.ready,
	}));
})().catch((error) => { console.error(error); process.exit(1); });
`;

// Each scenario runs in a fresh process so env.js / openrouter.config.js
// re-read process.env before dotenv merges .env (dotenv never overrides
// variables already present in the environment).
function statusFor(overrides = {}) {
	const output = execFileSync(process.execPath, ['-e', STATUS_SCRIPT], {
		cwd: REPO_ROOT,
		env: { ...process.env, ...overrides },
		encoding: 'utf8',
	});
	const line = output.split(/\r?\n/).find((entry) => entry.startsWith('STATUS_JSON:'));
	assert.ok(line, `status script produced no JSON. Output:\n${output}`);
	return JSON.parse(line.slice('STATUS_JSON:'.length));
}

test('status recognizes a configured verifier model even while the privacy gate is closed', () => {
	const { answerVerification, privacyGate } = statusFor();
	assert.equal(answerVerification.verifierConfigured, true);
	assert.equal(typeof answerVerification.verifierModel, 'string');
	assert.ok(answerVerification.verifierModel.length > 0);
	assert.equal(answerVerification.enabled, true);
	// Verification must NOT report active while data sharing is unapproved.
	assert.equal(answerVerification.active, false);
	assert.equal(privacyGate.openRouterDataSharingApproved, false);
});

test('status reports verification active once the privacy gate is approved', () => {
	const { answerVerification } = statusFor({ OPENROUTER_DATA_SHARING_APPROVED: 'true' });
	assert.equal(answerVerification.enabled, true);
	assert.equal(answerVerification.verifierConfigured, true);
	assert.equal(answerVerification.active, true);
});

test('missing verifier model reports verifierConfigured false', () => {
	const { answerVerification } = statusFor({ OPENROUTER_VERIFIER_MODEL: '' });
	assert.equal(answerVerification.verifierConfigured, false);
	assert.equal(answerVerification.verifierModel, null);
	assert.equal(answerVerification.active, false);
});

test('verification disabled flag reports enabled false', () => {
	const { answerVerification } = statusFor({
		AI_ANSWER_VERIFICATION_ENABLED: 'false',
		OPENROUTER_DATA_SHARING_APPROVED: 'true',
	});
	assert.equal(answerVerification.enabled, false);
	assert.equal(answerVerification.verifierConfigured, true);
	assert.equal(answerVerification.active, false);
});

test('missing OpenRouter API key reports verifierConfigured false', () => {
	const { answerVerification } = statusFor({
		OPENROUTER_API_KEY: '',
		OPENROUTER_DATA_SHARING_APPROVED: 'true',
	});
	assert.equal(answerVerification.verifierConfigured, false);
	assert.equal(answerVerification.active, false);
});

test('environment values are loaded before configuration modules initialize', () => {
	const sentinel = 'test/verifier-sentinel:free';
	const { answerVerification } = statusFor({ OPENROUTER_VERIFIER_MODEL: sentinel });
	assert.equal(answerVerification.verifierModel, sentinel);
	assert.equal(answerVerification.verifierConfigured, true);
});
