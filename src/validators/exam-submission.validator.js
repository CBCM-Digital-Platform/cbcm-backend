const AppError = require('../errors/app-error');

function parsePositiveInteger(value, field) {
	const number = Number(value);
	if (!Number.isSafeInteger(number) || number <= 0) {
		throw new AppError(`${field} must be a positive integer.`, 400, 'VALIDATION_ERROR');
	}
	return number;
}

function parseExamSubmission(body = {}) {
	const stage = String(body.stage || '').trim().toUpperCase();
	if (!['PRE_TEST', 'POST_TEST'].includes(stage)) {
		throw new AppError('stage must be PRE_TEST or POST_TEST.', 400, 'VALIDATION_ERROR');
	}
	if (!Array.isArray(body.answers) || body.answers.length === 0) {
		throw new AppError('answers must be a non-empty array.', 400, 'VALIDATION_ERROR');
	}

	const questionIds = new Set();
	const answers = body.answers.map((answer, index) => {
		const questionId = parsePositiveInteger(answer?.questionId ?? answer?.question_id, `answers[${index}].questionId`);
		const optionId = parsePositiveInteger(answer?.optionId ?? answer?.option_id, `answers[${index}].optionId`);
		if (questionIds.has(questionId)) {
			throw new AppError('Each question may only be answered once.', 400, 'VALIDATION_ERROR');
		}
		questionIds.add(questionId);
		return { questionId, optionId };
	});

	return { stage, answers };
}

module.exports = { parseExamSubmission };
