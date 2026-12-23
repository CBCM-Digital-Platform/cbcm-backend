const { finalizeExpiredBatch } = require('../services/exam-attempts.service');

const POLL_INTERVAL_MS = Number(process.env.EXAM_EXPIRY_POLL_MS) || 5000;
const BATCH_SIZE = 50;
let timer = null;
let running = false;

async function pollExpiredAttempts() {
	if (running) return;
	running = true;
	try {
		let processed;
		do {
			processed = await finalizeExpiredBatch(BATCH_SIZE);
		} while (processed === BATCH_SIZE);
	} catch (error) {
		console.error('Exam expiry worker failed:', error.stack || error);
	} finally {
		running = false;
	}
}

function startExamExpiryJob() {
	if (timer) return;
	timer = setInterval(pollExpiredAttempts, POLL_INTERVAL_MS);
	timer.unref?.();
	void pollExpiredAttempts();
}

function stopExamExpiryJob() {
	if (timer) clearInterval(timer);
	timer = null;
}

module.exports = { startExamExpiryJob, stopExamExpiryJob, pollExpiredAttempts };
