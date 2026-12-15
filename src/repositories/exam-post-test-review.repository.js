const {
	ExamSubmission,
	ExamSubmissionAnswer,
	ExamSubmissionResult,
	ExamQuestionSet,
	ExamQuestion,
	ExamOption,
	ExamAnswerKey,
	ExamAttemptQuestionOrder,
	ExamAttemptOptionOrder,
} = require('../models');

function findPostTestSubmission({ examId, menteeId }, transaction) {
	return ExamSubmission.findOne({
		where: { exam_id: examId, mentee_id: menteeId, stage: 'POST_TEST' },
		transaction,
		lock: transaction?.LOCK?.UPDATE,
	});
}

function findSubmissionResult(submissionId, transaction) {
	return ExamSubmissionResult.findOne({ where: { submission_id: submissionId }, transaction });
}

function findSubmissionAnswers(submissionId, transaction) {
	return ExamSubmissionAnswer.findAll({ where: { submission_id: submissionId }, transaction });
}

function findQuestionSet(questionSetId, transaction) {
	return ExamQuestionSet.findOne({
		where: { id: questionSetId, stage: 'POST_TEST' },
		include: [{
			model: ExamQuestion,
			as: 'questions',
			required: true,
			attributes: ['id', 'question_text', 'marks', 'order_number'],
			include: [
				{
					model: ExamOption,
					as: 'options',
					required: true,
					attributes: ['id', 'question_id', 'option_label', 'option_text'],
				},
				{
					model: ExamAnswerKey,
					as: 'answerKey',
					required: true,
					attributes: ['question_id', 'correct_option_id'],
					include: [{
						model: ExamOption,
						as: 'correctOption',
						required: true,
						attributes: ['id', 'question_id', 'option_label', 'option_text'],
					}],
				},
			],
		}],
		transaction,
	});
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

function markReviewViewed({ submissionId, menteeId, reviewedAt }, transaction) {
	return ExamSubmission.update(
		{ post_test_reviewed_at: reviewedAt },
		{
			where: {
				id: submissionId,
				mentee_id: menteeId,
				stage: 'POST_TEST',
				post_test_reviewed_at: null,
			},
			transaction,
		},
	);
}

module.exports = {
	findPostTestSubmission,
	findSubmissionResult,
	findSubmissionAnswers,
	findQuestionSet,
	findQuestionOrder,
	findOptionOrder,
	markReviewViewed,
};
