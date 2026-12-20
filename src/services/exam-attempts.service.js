const { randomInt } = require('node:crypto');
const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const examsRepository = require('../repositories/exams.repository');
const repository = require('../repositories/exam-attempts.repository');
const eligibilityService = require('./exam-eligibility.service');
const { validateAnswers, publishExamResultNotification } = require('./exam-submission.service');

const MAX_DURATION_MINUTES = 180;
const ACTIVE_STATUS = 'IN_PROGRESS';

function isMentee(actor) {
	return String(actor?.role || '').toLowerCase() === 'mentee' && actor.facility_id != null;
}

function plain(record) {
	return record?.get ? record.get({ plain: true }) : record;
}

function shuffle(items) {
	const result = [...items];
	for (let index = result.length - 1; index > 0; index -= 1) {
		const swapIndex = randomInt(index + 1);
		[result[index], result[swapIndex]] = [result[swapIndex], result[index]];
	}
	return result;
}

function assertMentee(actor, message) {
	if (!isMentee(actor)) throw new AppError(message, 403, 'FORBIDDEN');
}

function assertDuration(durationMinutes) {
	if (!Number.isSafeInteger(Number(durationMinutes))
		|| Number(durationMinutes) < 1
		|| Number(durationMinutes) > MAX_DURATION_MINUTES) {
		throw new AppError('durationMinutes must be an integer from 1 to 180.', 400, 'VALIDATION_ERROR');
	}
	return Number(durationMinutes);
}

function assertStage(stage) {
	const normalized = String(stage || '').trim().toUpperCase();
	if (!['PRE_TEST', 'POST_TEST'].includes(normalized)) {
		throw new AppError('stage must be PRE_TEST or POST_TEST.', 400, 'VALIDATION_ERROR');
	}
	return normalized;
}

function assertAttempt(attempt) {
	if (!attempt) throw new AppError('The examination attempt was not found.', 404, 'EXAM_ATTEMPT_NOT_FOUND');
	return plain(attempt);
}

function remainingSeconds(attempt, now = new Date()) {
	if (attempt.status !== ACTIVE_STATUS) return 0;
	return Math.max(0, Math.ceil((new Date(attempt.deadline_at).getTime() - now.getTime()) / 1000));
}

async function configureDuration({ examId, questionSetId, durationMinutes, actor, createOnly = false }) {
	if (String(actor?.role || '').toLowerCase() !== Role.ADMIN) {
		throw new AppError('Only a System Admin can configure examination duration.', 403, 'FORBIDDEN');
	}
	const duration = assertDuration(durationMinutes);
	const updated = await sequelize.transaction(async (transaction) => {
		const set = await repository.findQuestionSetForDuration({ examId, questionSetId }, transaction, true);
		if (!set) throw new AppError('The examination question set was not found.', 404, 'EXAM_QUESTION_SET_NOT_FOUND');
		if (createOnly && set.duration_minutes != null) {
			throw new AppError('The examination question set already has a configured duration.', 409, 'EXAM_DURATION_ALREADY_CONFIGURED');
		}
		await set.update({ duration_minutes: duration, updated_by: actor.id }, { transaction });
		return set;
	});
	return {
		examId: Number(updated.exam_id),
		questionSetId: Number(updated.id),
		stage: updated.stage,
		version: Number(updated.version),
		durationMinutes: Number(updated.duration_minutes),
	};
}

async function syncPostTestResult(exam, submissionResult) {
	if (!exam || !submissionResult) return;
	try {
		const assessmentsService = require('./assessments.service');
		await assessmentsService.syncPostTestFromExam({ exam, submissionResult });
	} catch (error) {
		console.error(`Assessment auto-sync after Exam ${exam.id} POST_TEST submission failed:`, error.message);
	}
}

async function publishFinalizedResult(result) {
	if (!result?.submissionResult || !result?.attempt?.stage) return;
	const exam = result.exam || await examsRepository.findExamById(result.submissionResult.exam_id);
	await publishExamResultNotification({
		exam,
		submissionResult: result.submissionResult,
		menteeId: result.attempt.mentee_id,
	});
}

async function finalizeAttemptInTransaction(attempt, { expired, submittedAt }, transaction) {
	const value = assertAttempt(attempt);
	if (value.status !== ACTIVE_STATUS) {
		const previousSubmission = await repository.findSubmissionForAttempt(value.id, transaction);
		const previousResult = previousSubmission
			? await repository.findSubmissionResultForAttempt(previousSubmission.id, transaction)
			: null;
		return {
			attempt: value,
			submission: plain(previousSubmission),
			submissionResult: plain(previousResult),
			exam: null,
			alreadyFinalized: true,
		};
	}

	const finalizedAt = new Date();
	const effectiveSubmittedAt = submittedAt || (expired ? new Date(value.deadline_at) : finalizedAt);
	const questionSetRecord = await repository.findQuestionSetForScoring(value.question_set_id, transaction, true);
	if (!questionSetRecord) throw new AppError('The attempt question set was not found.', 404, 'EXAM_QUESTION_SET_NOT_FOUND');
	const questionSet = plain(questionSetRecord);
	const answerRecords = (await repository.findAttemptAnswers(value.id, transaction)).map(plain);
	const answers = answerRecords.map((answer) => ({
		questionId: Number(answer.question_id),
		optionId: Number(answer.selected_option_id),
	}));
	const score = validateAnswers(questionSet, answers, { requireAll: !expired });
	const percentage = Math.round(((score.earnedMarks / score.totalMarks) + Number.EPSILON) * 10000) / 100;
	const examRecord = await examsRepository.findExamById(value.exam_id, transaction);
	if (!examRecord) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');

	const submission = await repository.createSubmission({
		exam_id: value.exam_id,
		question_set_id: value.question_set_id,
		attempt_session_id: value.id,
		mentee_id: value.mentee_id,
		stage: value.stage,
		submitted_at: effectiveSubmittedAt,
	}, transaction);
	if (answers.length) {
		await repository.createSubmissionAnswers(answers.map((answer) => ({
			submission_id: submission.id,
			question_id: answer.questionId,
			selected_option_id: answer.optionId,
		})), transaction);
	}
	const submissionResult = await repository.createSubmissionResult({
		submission_id: submission.id,
		exam_id: value.exam_id,
		question_set_id: value.question_set_id,
		mentee_id: value.mentee_id,
		stage: value.stage,
		earned_marks: score.earnedMarks,
		total_marks: score.totalMarks,
		percentage,
		passed: questionSet.pass_percentage == null ? false : percentage >= Number(questionSet.pass_percentage),
		evaluated_at: finalizedAt,
	}, transaction);
	const durationSeconds = Number(value.duration_minutes) * 60;
	const elapsedSeconds = Math.max(0, Math.floor(
		(effectiveSubmittedAt.getTime() - new Date(value.started_at).getTime()) / 1000,
	));
	await repository.updateAttempt(attempt, {
		status: expired ? 'EXPIRED' : 'SUBMITTED',
		submitted_at: effectiveSubmittedAt,
		finalized_at: finalizedAt,
		time_spent_seconds: expired ? durationSeconds : Math.min(elapsedSeconds, durationSeconds),
	}, transaction);

	return {
		attempt: {
			...value,
			status: expired ? 'EXPIRED' : 'SUBMITTED',
			submitted_at: effectiveSubmittedAt,
			finalized_at: finalizedAt,
			time_spent_seconds: expired ? durationSeconds : Math.min(elapsedSeconds, durationSeconds),
		},
		submission: plain(submission),
		submissionResult: plain(submissionResult),
		exam: plain(examRecord),
		alreadyFinalized: false,
	};
}

async function finalizeAttempt({ attempt, expired }) {
	const result = await sequelize.transaction(async (transaction) => {
		const lockedAttempt = await repository.findAttemptById(attempt.id, transaction, true);
		return finalizeAttemptInTransaction(lockedAttempt, { expired }, transaction);
	});
	await publishFinalizedResult(result);
	if (result.attempt.stage === 'POST_TEST' && !result.alreadyFinalized) {
		await syncPostTestResult(result.exam, result.submissionResult);
	}
	return result;
}

async function createAttemptOrders({ attempt, questionSet, transaction }) {
	const attemptId = Number(attempt.id);
	const setId = Number(questionSet.id);
	const questionRows = shuffle(questionSet.questions || []);
	const questionOrderRows = questionRows.map((question, index) => ({
		attempt_session_id: attemptId,
		question_set_id: setId,
		question_id: Number(question.id),
		display_order: index + 1,
	}));
	if (!questionOrderRows.length) {
		throw new AppError('The examination has no questions.', 400, 'EXAM_INVALID');
	}
	await repository.createQuestionOrder(questionOrderRows, transaction);

	const optionRows = [];
	for (const question of questionRows) {
		const options = shuffle(question.options || []);
		if (!options.length) {
			throw new AppError('An examination question has no answer options.', 400, 'EXAM_INVALID');
		}
		options.forEach((option, index) => optionRows.push({
			attempt_session_id: attemptId,
			question_set_id: setId,
			question_id: Number(question.id),
			option_id: Number(option.id),
			display_order: index + 1,
		}));
	}
	await repository.createOptionOrder(optionRows, transaction);
}

async function startAttempt({ examId, stage, actor }) {
	assertMentee(actor, 'You do not have permission to start an examination.');
	const normalizedStage = assertStage(stage);
	let expiredResult = null;
	let result;
	try {
		result = await sequelize.transaction(async (transaction) => {
			const exam = await examsRepository.findExamById(examId, transaction);
			if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
			const canonicalExamId = Number(exam.id);
			const existing = await repository.findActiveAttempt({
				examId: canonicalExamId,
				menteeId: actor.id,
				stage: normalizedStage,
			}, transaction, true);
			if (existing) {
				if (new Date(existing.deadline_at).getTime() <= Date.now()) {
					expiredResult = await finalizeAttemptInTransaction(existing, { expired: true }, transaction);
					return { expired: true };
				}
				await eligibilityService.assertMenteeExamScope({ actor, exam, transaction });
				return { attempt: existing, created: false };
			}
			if (await repository.findSubmission({ examId: canonicalExamId, menteeId: actor.id, stage: normalizedStage }, transaction)) {
				throw new AppError('You have already submitted this examination stage.', 409, 'EXAM_ALREADY_SUBMITTED');
			}

			const questionSet = await repository.findLatestPublishedQuestionSet({
				examId: canonicalExamId,
				stage: normalizedStage,
			}, transaction, true);
			if (!questionSet) {
				throw new AppError('The examination question set was not found or is not available.', 404, 'EXAM_NOT_FOUND');
			}
			if (questionSet.duration_minutes == null) {
				throw new AppError('An administrator must configure the examination duration before it can be started.', 409, 'EXAM_DURATION_NOT_CONFIGURED');
			}
			await eligibilityService.assertExamEligibility({
				actor,
				exam: questionSet.exam,
				stage: normalizedStage,
				transaction,
			});

			const startedAt = new Date();
			const durationMinutes = assertDuration(Number(questionSet.duration_minutes));
			const deadlineAt = new Date(startedAt.getTime() + durationMinutes * 60 * 1000);
			const attempt = await repository.createAttempt({
				exam_id: canonicalExamId,
				question_set_id: questionSet.id,
				mentee_id: actor.id,
				stage: normalizedStage,
				question_set_version: questionSet.version,
				duration_minutes: durationMinutes,
				started_at: startedAt,
				deadline_at: deadlineAt,
				status: ACTIVE_STATUS,
			}, transaction);
			await createAttemptOrders({ attempt, questionSet, transaction });
			return { attempt, created: true };
		});
	} catch (error) {
		if (error?.name === 'SequelizeUniqueConstraintError'
			&& /uq_exam_attempt_sessions_active_scope/i.test(String(error?.original?.constraint || error?.constraint || ''))) {
			const exam = await examsRepository.findExamById(examId);
			const existing = exam && await repository.findActiveAttempt({
				examId: exam.id,
				menteeId: actor.id,
				stage: normalizedStage,
			});
			if (existing && new Date(existing.deadline_at).getTime() > Date.now()) {
				await eligibilityService.assertMenteeExamScope({ actor, exam });
				return getAttempt({ examId: exam.id, attemptId: existing.id, actor });
			}
			throw new AppError('You have already submitted this examination stage.', 409, 'EXAM_ALREADY_SUBMITTED');
		}
		throw error;
	}
	if (expiredResult) {
		await publishFinalizedResult(expiredResult);
		if (expiredResult.attempt.stage === 'POST_TEST' && !expiredResult.alreadyFinalized) {
			await syncPostTestResult(expiredResult.exam, expiredResult.submissionResult);
		}
		throw new AppError('The previous examination attempt has expired.', 409, 'EXAM_ATTEMPT_EXPIRED');
	}
	return {
		...(await getAttempt({ examId: result.attempt.exam_id, attemptId: result.attempt.id, actor })),
		created: result.created,
	};
}

async function getAttempt({ examId, attemptId, actor }) {
	assertMentee(actor, 'You do not have permission to retrieve this examination attempt.');
	const exam = await examsRepository.findExamById(examId);
	if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
	let attempt = await repository.findAttemptByOwner({ attemptId, examId: exam.id, menteeId: actor.id });
	if (!attempt) throw new AppError('The examination attempt was not found.', 404, 'EXAM_ATTEMPT_NOT_FOUND');
	if (attempt.status === ACTIVE_STATUS && new Date(attempt.deadline_at).getTime() <= Date.now()) {
		const finalized = await finalizeAttempt({ attempt, expired: true });
		attempt = finalized.attempt;
	}
	const value = plain(attempt);
	await eligibilityService.assertMenteeExamScope({
		actor,
		exam,
	});
	const [questionSetRecord, questionOrders, optionOrders, answerRows, submission] = await Promise.all([
		repository.findQuestionSetForAttemptResponse(value.question_set_id),
		repository.findQuestionOrder(value.id),
		repository.findOptionOrder(value.id),
		repository.findAttemptAnswers(value.id),
		repository.findSubmissionForAttempt(value.id),
	]);
	const questionSet = plain(questionSetRecord);
	const questionById = new Map((questionSet?.questions || []).map((question) => [Number(question.id), question]));
	const optionsByQuestion = new Map();
	for (const order of optionOrders) {
		const key = Number(order.question_id);
		if (!optionsByQuestion.has(key)) optionsByQuestion.set(key, []);
		optionsByQuestion.get(key).push(order);
	}
	const answersByQuestion = new Map(answerRows.map((answer) => [Number(answer.question_id), answer]));
	const questions = questionOrders.map((order) => {
		const question = questionById.get(Number(order.question_id));
		if (!question) throw new AppError('The attempt contains an invalid question order.', 500, 'EXAM_ATTEMPT_INVALID');
		const sourceOptions = new Map((question.options || []).map((option) => [Number(option.id), option]));
		return {
			id: Number(question.id),
			text: question.question_text,
			marks: question.marks,
			order: Number(order.display_order),
			options: (optionsByQuestion.get(Number(question.id)) || []).map((optionOrder, index) => {
				const option = sourceOptions.get(Number(optionOrder.option_id));
				if (!option) throw new AppError('The attempt contains an invalid option order.', 500, 'EXAM_ATTEMPT_INVALID');
				return {
					id: Number(option.id),
					label: String.fromCharCode(65 + index),
					text: option.option_text,
				};
			}),
			answer: answersByQuestion.has(Number(question.id))
				? {
					optionId: Number(answersByQuestion.get(Number(question.id)).selected_option_id),
					revision: Number(answersByQuestion.get(Number(question.id)).revision),
				}
				: null,
		};
	});
	const resultRecord = submission
		? await repository.findSubmissionResultForAttempt(submission.id)
		: null;
	const resultValue = plain(resultRecord);
	const now = new Date();
	return {
		attempt: {
			id: Number(value.id),
			examId: Number(value.exam_id),
			menteeId: Number(value.mentee_id),
			stage: value.stage,
			questionSetId: Number(value.question_set_id),
			questionSetVersion: Number(value.question_set_version),
			durationMinutes: Number(value.duration_minutes),
			startedAt: value.started_at,
			deadlineAt: value.deadline_at,
			submittedAt: value.submitted_at,
			finalizedAt: value.finalized_at,
			timeSpentSeconds: value.time_spent_seconds,
			status: value.status,
			serverNow: now,
			remainingSeconds: remainingSeconds(value, now),
		},
		questions: value.status === ACTIVE_STATUS ? questions : [],
		result: resultValue ? {
			earnedMarks: resultValue.earned_marks,
			totalMarks: resultValue.total_marks,
			percentage: resultValue.percentage,
			passed: resultValue.passed,
		} : null,
	};
}

async function getAttemptStatus({ examId, attemptId, actor }) {
	const response = await getAttempt({ examId, attemptId, actor });
	return { attempt: response.attempt, result: response.result };
}

async function getAttemptQuestions({ attemptId, actor }) {
	assertMentee(actor, 'You do not have permission to retrieve examination questions.');
	const attempt = await repository.findAttemptByIdForMentee(attemptId, actor.id);
	if (!attempt) throw new AppError('The examination attempt was not found.', 404, 'EXAM_ATTEMPT_NOT_FOUND');
	return getAttempt({ examId: attempt.exam_id, attemptId, actor });
}

async function saveAnswer({ examId, attemptId, questionId, optionId, expectedRevision, actor }) {
	assertMentee(actor, 'You do not have permission to save examination answers.');
	if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
		throw new AppError('expectedRevision must be a non-negative integer.', 400, 'VALIDATION_ERROR');
	}
	let expiredResult = null;
	const saved = await sequelize.transaction(async (transaction) => {
		const exam = await examsRepository.findExamById(examId, transaction);
		if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
		const attempt = await repository.findAttemptByOwner({ attemptId, examId: exam.id, menteeId: actor.id }, transaction, true);
		const value = assertAttempt(attempt);
		await eligibilityService.assertMenteeExamScope({ actor, exam, transaction });
		if (value.status !== ACTIVE_STATUS) throw new AppError('Answers cannot be changed after an attempt is finalized.', 409, 'EXAM_ATTEMPT_FINALIZED');
		if (new Date(value.deadline_at).getTime() <= Date.now()) {
			expiredResult = await finalizeAttemptInTransaction(attempt, { expired: true }, transaction);
			return null;
		}
		if (!await repository.findQuestionOrderRow({
			attemptSessionId: value.id, questionSetId: value.question_set_id, questionId,
		}, transaction)) {
			throw new AppError('The question does not belong to this attempt question set.', 400, 'VALIDATION_ERROR');
		}
		if (!await repository.findOptionOrderRow({
			attemptSessionId: value.id, questionId, optionId,
		}, transaction)) {
			throw new AppError('The selected option does not belong to this question in this attempt.', 400, 'VALIDATION_ERROR');
		}
		const existing = await repository.findAttemptAnswer({
			attemptSessionId: value.id, questionId,
		}, transaction, true);
		const currentRevision = existing ? Number(existing.revision) : 0;
		if (currentRevision !== expectedRevision) {
			throw new AppError('This answer was changed elsewhere. Reload the attempt before saving again.', 409, 'EXAM_ANSWER_REVISION_CONFLICT');
		}
		const savedAt = new Date();
		const answer = existing
			? await repository.updateAttemptAnswer(existing, {
				selected_option_id: optionId,
				revision: currentRevision + 1,
				saved_at: savedAt,
			}, transaction)
			: await repository.createAttemptAnswer({
				attempt_session_id: value.id,
				question_set_id: value.question_set_id,
				question_id: questionId,
				selected_option_id: optionId,
				revision: 1,
				saved_at: savedAt,
			}, transaction);
		return {
			attemptId: Number(value.id),
			questionId: Number(questionId),
			optionId: Number(optionId),
			revision: Number(answer.revision),
			savedAt: answer.saved_at,
		};
	});
	if (expiredResult) {
		await publishFinalizedResult(expiredResult);
		if (expiredResult.attempt.stage === 'POST_TEST' && !expiredResult.alreadyFinalized) {
			await syncPostTestResult(expiredResult.exam, expiredResult.submissionResult);
		}
		throw new AppError('The examination deadline has passed.', 409, 'EXAM_ATTEMPT_EXPIRED');
	}
	return saved;
}

async function submitAttempt({ examId, attemptId, actor }) {
	assertMentee(actor, 'You do not have permission to submit this examination.');
	let expiredResult = null;
	let finalized;
	await sequelize.transaction(async (transaction) => {
		const exam = await examsRepository.findExamById(examId, transaction);
		if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
		const attempt = await repository.findAttemptByOwner({ attemptId, examId: exam.id, menteeId: actor.id }, transaction, true);
		const value = assertAttempt(attempt);
		await eligibilityService.assertMenteeExamScope({ actor, exam, transaction });
		if (value.status !== ACTIVE_STATUS) {
			if (value.status === 'SUBMITTED') {
				finalized = await finalizeAttemptInTransaction(attempt, { expired: false }, transaction);
				return;
			}
			throw new AppError('The examination deadline has passed.', 409, 'EXAM_ATTEMPT_EXPIRED');
		}
		if (new Date(value.deadline_at).getTime() <= Date.now()) {
			expiredResult = await finalizeAttemptInTransaction(attempt, { expired: true }, transaction);
			return;
		}
		finalized = await finalizeAttemptInTransaction(attempt, { expired: false }, transaction);
	});
	if (expiredResult) {
		await publishFinalizedResult(expiredResult);
		if (expiredResult.attempt.stage === 'POST_TEST' && !expiredResult.alreadyFinalized) {
			await syncPostTestResult(expiredResult.exam, expiredResult.submissionResult);
		}
		throw new AppError('The examination deadline has passed.', 409, 'EXAM_ATTEMPT_EXPIRED');
	}
	await publishFinalizedResult(finalized);
	if (finalized?.attempt.stage === 'POST_TEST' && !finalized.alreadyFinalized) {
		await syncPostTestResult(finalized.exam, finalized.submissionResult);
	}
	return {
		examId: Number(finalized.attempt.exam_id),
		stage: finalized.attempt.stage,
		attemptId: Number(finalized.attempt.id),
		status: finalized.attempt.status,
		submittedAt: finalized.attempt.submitted_at,
		finalizedAt: finalized.attempt.finalized_at,
		timeSpentSeconds: finalized.attempt.time_spent_seconds,
		result: finalized.submissionResult ? {
			earnedMarks: finalized.submissionResult.earned_marks,
			totalMarks: finalized.submissionResult.total_marks,
			percentage: finalized.submissionResult.percentage,
			passed: finalized.submissionResult.passed,
		} : null,
	};
}

async function finalizeExpiredBatch(limit = 50) {
	return sequelize.transaction({ logging: false }, async (transaction) => {
		const now = new Date();
		const attempts = await repository.findExpiredAttempts(now, transaction, limit);
		const finalized = [];
		for (const attempt of attempts) {
			const result = await finalizeAttemptInTransaction(attempt, { expired: true }, transaction);
			if (!result.alreadyFinalized) finalized.push(result);
		}
		return finalized;
	}).then(async (results) => {
		for (const result of results) {
			await publishFinalizedResult(result);
			if (result.attempt.stage === 'POST_TEST') await syncPostTestResult(result.exam, result.submissionResult);
		}
		return results.length;
	});
}

module.exports = {
	MAX_DURATION_MINUTES,
	assertDuration,
	configureDuration,
	startAttempt,
	getAttempt,
	getAttemptStatus,
	getAttemptQuestions,
	saveAnswer,
	submitAttempt,
	finalizeExpiredBatch,
};
