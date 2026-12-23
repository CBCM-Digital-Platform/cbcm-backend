const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const examsRepository = require('../repositories/exams.repository');
const repository = require('../repositories/exam-post-test-review.repository');

const ALREADY_VIEWED_MESSAGE = 'You have already viewed your POST_TEST answer review.';

function plain(record) {
	return record?.get ? record.get({ plain: true }) : record;
}

function assertMentee(actor) {
	if (String(actor?.role || '').toLowerCase() !== 'mentee') {
		throw new AppError('Only the mentee who submitted POST_TEST can view its answer review.', 403, 'FORBIDDEN');
	}
	if (actor.id == null) throw new AppError('The authenticated mentee could not be identified.', 403, 'FORBIDDEN');
}

function invalidReviewData() {
	return new AppError('The finalized POST_TEST review data is incomplete or inconsistent.', 500, 'EXAM_REVIEW_DATA_INVALID');
}

function buildReview({ examId, submission, result, questionSet, answers, questionOrders, optionOrders }) {
	const questionValues = (questionSet.questions || []).map(plain);
	const questionById = new Map(questionValues.map((question) => [Number(question.id), question]));
	const answerByQuestionId = new Map();
	for (const answerRecord of answers.map(plain)) {
		const questionId = Number(answerRecord.question_id);
		if (!questionById.has(questionId) || answerByQuestionId.has(questionId)) throw invalidReviewData();
		answerByQuestionId.set(questionId, answerRecord);
	}

	const orderedQuestionIds = questionOrders
		? questionOrders.map(plain).map((row) => Number(row.question_id))
		: questionValues
			.slice()
			.sort((left, right) => Number(left.order_number) - Number(right.order_number))
			.map((question) => Number(question.id));
	if (orderedQuestionIds.length !== questionValues.length
		|| new Set(orderedQuestionIds).size !== questionValues.length
		|| orderedQuestionIds.some((id) => !questionById.has(id))) {
		throw invalidReviewData();
	}

	const optionOrderByQuestionId = new Map();
	if (optionOrders) {
		const expectedOptionCount = questionValues.reduce((count, question) => count + (question.options || []).length, 0);
		if (optionOrders.length !== expectedOptionCount) throw invalidReviewData();
		for (const row of optionOrders.map(plain)) {
			const questionId = Number(row.question_id);
			const ordered = optionOrderByQuestionId.get(questionId) || [];
			ordered.push(Number(row.option_id));
			optionOrderByQuestionId.set(questionId, ordered);
		}
	}

	const questions = orderedQuestionIds.map((questionId, index) => {
		const question = questionById.get(questionId);
		const options = (question.options || []).map(plain);
		const optionById = new Map(options.map((option) => [Number(option.id), option]));
		const correctOptionId = Number(question.answerKey?.correct_option_id);
		const correctOption = optionById.get(correctOptionId);
		if (!correctOption || Number(question.answerKey?.question_id) !== questionId) throw invalidReviewData();

		let orderedOptionIds;
		if (optionOrders) {
			orderedOptionIds = optionOrderByQuestionId.get(questionId) || [];
			if (orderedOptionIds.length !== options.length
				|| new Set(orderedOptionIds).size !== options.length
				|| orderedOptionIds.some((id) => !optionById.has(id))) {
				throw invalidReviewData();
			}
		} else {
			orderedOptionIds = options
				.slice()
				.sort((left, right) => String(left.option_label).localeCompare(String(right.option_label)))
				.map((option) => Number(option.id));
		}

		const answer = answerByQuestionId.get(questionId);
		const selectedOption = answer ? optionById.get(Number(answer.selected_option_id)) : null;
		if (answer && !selectedOption) throw invalidReviewData();
		const isCorrect = answer ? Number(selectedOption.id) === correctOptionId : null;
		return {
			questionId,
			text: question.question_text,
			order: index + 1,
			marks: Number(question.marks),
			options: orderedOptionIds.map((optionId) => {
				const option = optionById.get(optionId);
				return { optionId, label: option.option_label, text: option.option_text };
			}),
			selectedAnswer: selectedOption ? {
				optionId: Number(selectedOption.id),
				label: selectedOption.option_label,
				text: selectedOption.option_text,
			} : null,
			correctAnswer: {
				optionId: Number(correctOption.id),
				label: correctOption.option_label,
				text: correctOption.option_text,
			},
			isCorrect,
			status: answer ? (isCorrect ? 'CORRECT' : 'INCORRECT') : 'UNANSWERED',
		};
	});

	return {
		examId: Number(examId),
		submissionId: Number(submission.id),
		stage: 'POST_TEST',
		result: {
			earnedMarks: Number(result.earned_marks),
			totalMarks: Number(result.total_marks),
			percentage: Number(result.percentage),
			passed: Boolean(result.passed),
		},
		questions,
	};
}

async function getPostTestReview({ examId, actor }) {
	assertMentee(actor);
	return sequelize.transaction(async (transaction) => {
		const exam = await examsRepository.findExamById(examId, transaction);
		if (!exam) throw new AppError('The examination was not found.', 404, 'EXAM_NOT_FOUND');
		const submission = plain(await repository.findPostTestSubmission({
			examId: Number(exam.id),
			menteeId: Number(actor.id),
		}, transaction));
		if (!submission) {
			throw new AppError('A finalized POST_TEST submission was not found for this mentee.', 404, 'EXAM_SUBMISSION_NOT_FOUND');
		}
		if (submission.stage !== 'POST_TEST'
			|| Number(submission.exam_id) !== Number(exam.id)
			|| Number(submission.mentee_id) !== Number(actor.id)) {
			throw new AppError('A finalized POST_TEST submission was not found for this mentee.', 404, 'EXAM_SUBMISSION_NOT_FOUND');
		}
		if (submission.post_test_reviewed_at) {
			throw new AppError(ALREADY_VIEWED_MESSAGE, 409, 'POST_TEST_REVIEW_ALREADY_VIEWED');
		}

		const [resultRecord, questionSetRecord, answerRecords] = await Promise.all([
			repository.findSubmissionResult(submission.id, transaction),
			repository.findQuestionSet(submission.question_set_id, transaction),
			repository.findSubmissionAnswers(submission.id, transaction),
		]);
		const result = plain(resultRecord);
		const questionSet = plain(questionSetRecord);
		if (!result || !questionSet || !questionSet.questions?.length) {
			throw new AppError('The POST_TEST submission has not been finalized for review.', 409, 'EXAM_REVIEW_NOT_AVAILABLE');
		}
		if (Number(result.exam_id) !== Number(submission.exam_id)
			|| Number(result.mentee_id) !== Number(submission.mentee_id)
			|| result.stage !== 'POST_TEST'
			|| Number(result.question_set_id) !== Number(submission.question_set_id)
			|| Number(questionSet.exam_id) !== Number(submission.exam_id)) {
			throw invalidReviewData();
		}

		let questionOrders;
		let optionOrders;
		if (submission.attempt_session_id != null) {
			[questionOrders, optionOrders] = await Promise.all([
				repository.findQuestionOrder(submission.attempt_session_id, transaction),
				repository.findOptionOrder(submission.attempt_session_id, transaction),
			]);
		}
		const response = buildReview({
			examId: exam.id,
			submission,
			result,
			questionSet,
			answers: answerRecords,
			questionOrders,
			optionOrders,
		});

		const [updatedCount] = await repository.markReviewViewed({
			submissionId: submission.id,
			menteeId: Number(actor.id),
			reviewedAt: new Date(),
		}, transaction);
		if (updatedCount !== 1) {
			throw new AppError(ALREADY_VIEWED_MESSAGE, 409, 'POST_TEST_REVIEW_ALREADY_VIEWED');
		}
		return response;
	});
}

module.exports = { ALREADY_VIEWED_MESSAGE, getPostTestReview };
