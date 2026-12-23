const { Op } = require('sequelize');
const {
	Exam,
	ExamQuestionSet,
	ExamQuestion,
	ExamOption,
	ExamAnswerKey,
	ExamAttemptSession,
	ExamAttemptSessionAnswer,
	ExamAttemptQuestionOrder,
	ExamAttemptOptionOrder,
	ExamSubmission,
	ExamSubmissionAnswer,
	ExamSubmissionResult,
} = require('../models');

async function findQuestionSetForDuration({ examId, questionSetId }, transaction, lock = false) {
	const exam = await Exam.findByPk(examId, { attributes: ['id', 'canonical_exam_id'], transaction });
	if (!exam) return null;
	return ExamQuestionSet.findOne({
		where: { id: questionSetId, exam_id: Number(exam.canonical_exam_id || exam.id) },
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

async function findLatestPublishedQuestionSet({ examId, stage }, transaction, lock = false) {
	const exam = await Exam.findByPk(examId, { attributes: ['id', 'canonical_exam_id'], transaction });
	if (!exam) return null;
	const canonicalExamId = Number(exam.canonical_exam_id || exam.id);
	const questionSet = await ExamQuestionSet.findOne({
		where: { exam_id: canonicalExamId, stage, is_published: true, is_authorized: true },
		order: [['version', 'DESC']],
		include: [{ model: Exam, as: 'exam', required: true, attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'] }],
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
	if (!questionSet) return null;
	const value = questionSet.get({ plain: true });
	const questions = await ExamQuestion.findAll({
		where: { question_set_id: questionSet.id },
		order: [['order_number', 'ASC']],
		include: [
			{ model: ExamOption, as: 'options', required: true, attributes: ['id', 'question_id'] },
			{ model: ExamAnswerKey, as: 'answerKey', required: true, attributes: ['correct_option_id'] },
		],
		transaction,
	});
	return {
		...value,
		exam: value.exam,
		questions: questions.map((question) => question.get({ plain: true })),
	};
}

function findQuestionSetForAttemptResponse(questionSetId, transaction) {
	return ExamQuestionSet.findByPk(questionSetId, {
		include: [{
			model: ExamQuestion,
			as: 'questions',
			required: true,
			attributes: ['id', 'question_text', 'marks', 'order_number'],
			include: [{
				model: ExamOption,
				as: 'options',
				required: true,
				attributes: ['id', 'question_id', 'option_text'],
			}],
		}],
		transaction,
	});
}

function findSubmission({ examId, menteeId, stage }, transaction) {
	return ExamSubmission.findOne({ where: { exam_id: examId, mentee_id: menteeId, stage }, transaction });
}

function findActiveAttempt({ examId, menteeId, stage }, transaction, lock = false) {
	return ExamAttemptSession.findOne({
		where: { exam_id: examId, mentee_id: menteeId, stage, status: 'IN_PROGRESS' },
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function findAttemptByOwner({ attemptId, examId, menteeId }, transaction, lock = false) {
	return ExamAttemptSession.findOne({
		where: { id: attemptId, exam_id: examId, mentee_id: menteeId },
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function findAttemptByIdForMentee(attemptId, menteeId) {
	return ExamAttemptSession.findOne({
		where: { id: attemptId, mentee_id: menteeId },
	});
}

function findAttemptById(attemptId, transaction, lock = false) {
	return ExamAttemptSession.findByPk(attemptId, {
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function createAttempt(data, transaction) {
	return ExamAttemptSession.create(data, { transaction });
}

function createQuestionOrder(rows, transaction) {
	return ExamAttemptQuestionOrder.bulkCreate(rows, { transaction });
}

function createOptionOrder(rows, transaction) {
	return ExamAttemptOptionOrder.bulkCreate(rows, { transaction });
}

function findQuestionOrder(attemptSessionId, transaction) {
	return ExamAttemptQuestionOrder.findAll({
		where: { attempt_session_id: attemptSessionId },
		order: [['display_order', 'ASC']],
		transaction,
	});
}

function findOptionOrder(attemptSessionId, transaction) {
	return ExamAttemptOptionOrder.findAll({
		where: { attempt_session_id: attemptSessionId },
		order: [['question_id', 'ASC'], ['display_order', 'ASC']],
		transaction,
	});
}

function findAttemptAnswers(attemptSessionId, transaction) {
	return ExamAttemptSessionAnswer.findAll({
		where: { attempt_session_id: attemptSessionId },
		order: [['question_id', 'ASC']],
		transaction,
	});
}

function findAttemptAnswer({ attemptSessionId, questionId }, transaction, lock = false) {
	return ExamAttemptSessionAnswer.findOne({
		where: { attempt_session_id: attemptSessionId, question_id: questionId },
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function createAttemptAnswer(data, transaction) {
	return ExamAttemptSessionAnswer.create(data, { transaction });
}

function updateAttemptAnswer(answer, data, transaction) {
	return answer.update(data, { transaction });
}

function findQuestionSetForScoring(questionSetId, transaction, lock = false) {
	return ExamQuestionSet.findByPk(questionSetId, {
		include: [
			{ model: Exam, as: 'exam', required: true, attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'] },
			{
				model: ExamQuestion,
				as: 'questions',
				required: true,
				include: [
					{ model: ExamOption, as: 'options', required: true, attributes: ['id', 'question_id'] },
					{ model: ExamAnswerKey, as: 'answerKey', required: true, attributes: ['correct_option_id'] },
				],
			},
		],
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function findSubmissionForAttempt(attemptSessionId, transaction) {
	return ExamSubmission.findOne({ where: { attempt_session_id: attemptSessionId }, transaction });
}

function findSubmissionResultForAttempt(submissionId, transaction) {
	return ExamSubmissionResult.findOne({ where: { submission_id: submissionId }, transaction });
}

function createSubmission(data, transaction) {
	return ExamSubmission.create(data, { transaction });
}

function createSubmissionAnswers(data, transaction) {
	return ExamSubmissionAnswer.bulkCreate(data, { transaction });
}

function createSubmissionResult(data, transaction) {
	return ExamSubmissionResult.create(data, { transaction });
}

function updateAttempt(attempt, values, transaction) {
	return attempt.update(values, { transaction });
}

function findExpiredAttempts(now, transaction, limit = 50) {
	return ExamAttemptSession.findAll({
		where: { status: 'IN_PROGRESS', deadline_at: { [Op.lte]: now } },
		order: [['deadline_at', 'ASC'], ['id', 'ASC']],
		limit,
		transaction,
		lock: transaction?.LOCK?.UPDATE,
		skipLocked: true,
		logging: false,
	});
}

function findQuestionOrderRow({ attemptSessionId, questionSetId, questionId }, transaction) {
	return ExamAttemptQuestionOrder.findOne({
		where: {
			attempt_session_id: attemptSessionId,
			question_set_id: questionSetId,
			question_id: questionId,
		},
		transaction,
	});
}

function findOptionOrderRow({ attemptSessionId, questionId, optionId }, transaction) {
	return ExamAttemptOptionOrder.findOne({
		where: { attempt_session_id: attemptSessionId, question_id: questionId, option_id: optionId },
		transaction,
	});
}

module.exports = {
	findQuestionSetForDuration,
	findLatestPublishedQuestionSet,
	findSubmission,
	findActiveAttempt,
	findAttemptByOwner,
	findAttemptByIdForMentee,
	findAttemptById,
	createAttempt,
	createQuestionOrder,
	createOptionOrder,
	findQuestionOrder,
	findOptionOrder,
	findAttemptAnswers,
	findAttemptAnswer,
	createAttemptAnswer,
	updateAttemptAnswer,
	findQuestionSetForScoring,
	findQuestionSetForAttemptResponse,
	findSubmissionForAttempt,
	findSubmissionResultForAttempt,
	createSubmission,
	createSubmissionAnswers,
	createSubmissionResult,
	updateAttempt,
	findExpiredAttempts,
	findQuestionOrderRow,
	findOptionOrderRow,
};
