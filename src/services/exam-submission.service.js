const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const repository = require('../repositories/exams.repository');
const examEligibilityService = require('./exam-eligibility.service');
const notificationService = require('./notifications.service');

function isMentee(actor) {
	return String(actor?.role || '').toLowerCase() === 'mentee';
}

function round(value) {
	return Math.round((value + Number.EPSILON) * 100) / 100;
}

function alreadySubmitted(error) {
	return error?.name === 'SequelizeUniqueConstraintError';
}

async function publishExamResultNotification({ exam, submissionResult, menteeId, facilityId }) {
	const stage = String(submissionResult?.stage || '').toUpperCase();
	if (!submissionResult?.id || !['PRE_TEST', 'POST_TEST'].includes(stage)) return [];
	const resultId = Number(submissionResult.id);
	const examId = Number(submissionResult.exam_id || exam?.id);
	const eventType = stage === 'PRE_TEST' ? 'exam.pre_test_completed' : 'exam.post_test_completed';
	const earnedMarks = Number(submissionResult.earned_marks);
	const totalMarks = Number(submissionResult.total_marks);
	const percentage = Number(submissionResult.percentage);
	return notificationService.publishEventForActiveAssignment({
		eventType,
		eventKey: `exam-submission-result:${resultId}:completed`,
		referenceType: 'exam_submission_result',
		referenceId: resultId,
		menteeId: Number(menteeId || submissionResult.mentee_id),
		facilityId,
		cycleId: Number(exam?.cycle_id),
		thematicAreaId: Number(exam?.thematic_area_id),
		title: `${stage} completed`,
		body: `Your ${stage} result: ${earnedMarks} of ${totalMarks} marks (${percentage}%).`,
	});
}

function validateAnswers(exam, answers, { requireAll = true } = {}) {
	const questions = exam.questions || [];
	const questionMap = new Map(questions.map((question) => [Number(question.id), question]));
	if (!questions.length) throw new AppError('The examination has no questions.', 400, 'EXAM_INVALID');
	if (questions.reduce((total, question) => total + Number(question.marks || 0), 0) <= 0) {
		throw new AppError('The examination total marks must be greater than zero.', 400, 'EXAM_INVALID');
	}
	if (!Array.isArray(answers)) throw new AppError('Answers must be an array.', 400, 'VALIDATION_ERROR');
	if (requireAll && answers.length !== questions.length) {
		throw new AppError('An answer is required for every examination question.', 400, 'VALIDATION_ERROR');
	}
	if (!requireAll && answers.length > questions.length) {
		throw new AppError('The number of answers exceeds the examination question count.', 400, 'VALIDATION_ERROR');
	}

	let earnedMarks = 0;
	const answeredQuestions = new Set();
	for (const answer of answers) {
		const question = questionMap.get(Number(answer.questionId));
		if (!question) throw new AppError('Every answer must reference a question in this examination.', 400, 'VALIDATION_ERROR');
		if (answeredQuestions.has(Number(question.id))) {
			throw new AppError('Each question may only be answered once.', 400, 'VALIDATION_ERROR');
		}
		answeredQuestions.add(Number(question.id));
		const option = (question.options || []).find((candidate) => Number(candidate.id) === Number(answer.optionId));
		if (!option) throw new AppError('Every selected option must belong to its question.', 400, 'VALIDATION_ERROR');
		if (Number(question.answerKey?.correct_option_id) === Number(option.id)) earnedMarks += Number(question.marks || 0);
	}
	return {
		earnedMarks: round(earnedMarks),
		totalMarks: round(questions.reduce((total, question) => total + Number(question.marks || 0), 0)),
	};
}

async function submitExam({ examId, actor, submission }) {
	if (!isMentee(actor) || actor.facility_id == null) {
		throw new AppError('You do not have permission to submit an examination.', 403, 'FORBIDDEN');
	}

	const setRecord = await repository.findPublishedExamForSubmission(examId, submission.stage);
	if (!setRecord) throw new AppError('The examination question set was not found or is not available.', 404, 'EXAM_NOT_FOUND');
	const questionSet = setRecord?.get ? setRecord.get({ plain: true }) : setRecord;
	const exam = questionSet.exam;
	// A request may carry an old stage-specific Exam ID. New submissions always
	// store the canonical parent ID resolved by the question-set association.
	examId = exam.id;
	await examEligibilityService.assertExamEligibility({ actor, exam, stage: submission.stage });
	const score = validateAnswers(questionSet, submission.answers);
	const percentage = round((score.earnedMarks / score.totalMarks) * 100);
	const submittedAt = new Date();

	try {
		const result = await sequelize.transaction(async (transaction) => {
			if (await repository.findSubmission({ examId, menteeId: actor.id, stage: submission.stage }, transaction)) {
				throw new AppError('You have already submitted this examination stage.', 409, 'EXAM_ALREADY_SUBMITTED');
			}
			const record = await repository.createSubmission({ exam_id: examId, question_set_id: questionSet.id, mentee_id: actor.id, stage: submission.stage, submitted_at: submittedAt }, transaction);
			await repository.createSubmissionAnswers(submission.answers.map((answer) => ({
				submission_id: record.id,
				question_id: answer.questionId,
				selected_option_id: answer.optionId,
			})), transaction);
			const submissionResult = await repository.createSubmissionResult({
				submission_id: record.id,
				exam_id: examId,
				question_set_id: questionSet.id,
				mentee_id: actor.id,
				stage: submission.stage,
				earned_marks: score.earnedMarks,
				total_marks: score.totalMarks,
				percentage,
				passed: questionSet.pass_percentage == null ? false : percentage >= Number(questionSet.pass_percentage),
				evaluated_at: submittedAt,
			}, transaction);
			return {
				response: { examId, stage: submission.stage, earnedMarks: score.earnedMarks, totalMarks: score.totalMarks, percentage, submittedAt },
				submissionResult,
			};
		});
		const { response, submissionResult } = result;
		await publishExamResultNotification({
			exam,
			submissionResult,
			menteeId: actor.id,
			facilityId: actor.facility_id,
		});
		if (submission.stage === 'POST_TEST') {
			try {
				const assessmentsService = require('./assessments.service');
				await assessmentsService.syncPostTestFromExam({ exam, submissionResult });
			} catch (syncError) {
				console.error(`Assessment auto-sync after Exam ${examId} POST_TEST submission failed:`, syncError.message);
			}
		}
		return response;
	} catch (error) {
		if (error instanceof AppError) throw error;
		if (alreadySubmitted(error)) throw new AppError('You have already submitted this examination stage.', 409, 'EXAM_ALREADY_SUBMITTED');
		throw error;
	}
}

async function getMyResults({ examId, actor }) {
	if (!isMentee(actor)) throw new AppError('You do not have permission to view examination results.', 403, 'FORBIDDEN');
	const exam = await repository.findExamById(examId);
	if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
	await examEligibilityService.assertExamEligibility({ actor, exam, stage: 'RESULTS' });
	const results = await repository.findMenteeSubmissionResults({ examId, menteeId: actor.id });
	return {
		examId: exam.id,
		results: results.map((result) => ({
			stage: result.stage,
			earnedMarks: result.earned_marks,
			totalMarks: result.total_marks,
			percentage: result.percentage,
			submittedAt: result.evaluated_at,
		})),
	};
}

module.exports = { submitExam, getMyResults, validateAnswers, publishExamResultNotification };
