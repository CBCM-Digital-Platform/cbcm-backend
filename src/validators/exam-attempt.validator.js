const AppError = require('../errors/app-error');

function parsePositiveInteger(value, field) {
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed <= 0) {
		throw new AppError(`${field} must be a positive integer.`, 400, 'VALIDATION_ERROR');
	}
	return parsed;
}

function parseStage(value) {
	const stage = String(value || '').trim().toUpperCase();
	if (!['PRE_TEST', 'POST_TEST'].includes(stage)) {
		throw new AppError('stage must be PRE_TEST or POST_TEST.', 400, 'VALIDATION_ERROR');
	}
	return stage;
}

function parseDurationConfiguration(body = {}) {
	const durationMinutes = Number(body.durationMinutes ?? body.duration_minutes);
	if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 180) {
		throw new AppError('durationMinutes must be an integer from 1 to 180.', 400, 'VALIDATION_ERROR');
	}
	return { durationMinutes };
}

function parseStartAttempt(body = {}) {
	return { stage: parseStage(body.stage) };
}

function parseAttemptIdBody(body = {}) {
	return { attemptId: parsePositiveInteger(body.attemptId ?? body.attempt_id, 'attemptId') };
}

function parseAttemptQuestionQuery(query = {}) {
	return { attemptId: parsePositiveInteger(query.attempt_id ?? query.attemptId, 'attempt_id') };
}

function parseAnswerUpdate(body = {}) {
	const optionId = parsePositiveInteger(body.optionId ?? body.option_id, 'optionId');
	const expectedRevision = Number(body.expectedRevision ?? body.expected_revision);
	if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
		throw new AppError('expectedRevision must be a non-negative integer.', 400, 'VALIDATION_ERROR');
	}
	return { optionId, expectedRevision };
}

module.exports = {
	parsePositiveInteger,
	parseStage,
	parseDurationConfiguration,
	parseStartAttempt,
	parseAttemptIdBody,
	parseAttemptQuestionQuery,
	parseAnswerUpdate,
};
