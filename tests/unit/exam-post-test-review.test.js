process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const examsRepository = require('../../src/repositories/exams.repository');
const reviewRepository = require('../../src/repositories/exam-post-test-review.repository');
const service = require('../../src/services/exam-post-test-review.service');

function replace(target, values) {
	const originals = Object.fromEntries(Object.keys(values).map((key) => [key, target[key]]));
	Object.assign(target, values);
	return () => Object.assign(target, originals);
}

function createFixture({ submission, onFindSubmission, onMarkViewed } = {}) {
	const state = {
		reviewedAt: null,
		submission: submission || {
			id: 81,
			exam_id: 12,
			question_set_id: 30,
			attempt_session_id: 601,
			mentee_id: 7,
			stage: 'POST_TEST',
			post_test_reviewed_at: null,
		},
	};
	const questionSet = {
		id: 30,
		exam_id: 12,
		stage: 'POST_TEST',
		questions: [
			{
				id: 101,
				question_text: 'First question',
				marks: 1,
				order_number: 1,
				options: [
					{ id: 1001, question_id: 101, option_label: 'A', option_text: 'Correct first answer' },
					{ id: 1002, question_id: 101, option_label: 'B', option_text: 'Wrong first answer' },
				],
				answerKey: { question_id: 101, correct_option_id: 1001 },
			},
			{
				id: 102,
				question_text: 'Second question',
				marks: 2,
				order_number: 2,
				options: [
					{ id: 1003, question_id: 102, option_label: 'A', option_text: 'Correct second answer' },
					{ id: 1004, question_id: 102, option_label: 'B', option_text: 'Wrong second answer' },
				],
				answerKey: { question_id: 102, correct_option_id: 1003 },
			},
		],
	};
	const restoreModels = replace(models.sequelize, {
		transaction: async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }),
	});
	const restoreExams = replace(examsRepository, {
		findExamById: async () => ({ id: 12 }),
	});
	const restoreRepository = replace(reviewRepository, {
		findPostTestSubmission: async (query) => {
			if (onFindSubmission) return onFindSubmission(query, state);
			if (Number(query.menteeId) !== Number(state.submission.mentee_id)) return null;
			return { ...state.submission, post_test_reviewed_at: state.reviewedAt };
		},
		findSubmissionResult: async () => ({
			exam_id: 12,
			mentee_id: 7,
			question_set_id: 30,
			stage: 'POST_TEST',
			earned_marks: 0,
			total_marks: 3,
			percentage: 0,
			passed: false,
		}),
		findQuestionSet: async () => questionSet,
		findSubmissionAnswers: async () => [{ question_id: 101, selected_option_id: 1002 }],
		findQuestionOrder: async () => [
			{ question_id: 102, display_order: 1 },
			{ question_id: 101, display_order: 2 },
		],
		findOptionOrder: async () => [
			{ question_id: 101, option_id: 1002, display_order: 1 },
			{ question_id: 101, option_id: 1001, display_order: 2 },
			{ question_id: 102, option_id: 1004, display_order: 1 },
			{ question_id: 102, option_id: 1003, display_order: 2 },
		],
		markReviewViewed: async (query) => {
			if (onMarkViewed) return onMarkViewed(query, state);
			if (state.reviewedAt) return [0];
			state.reviewedAt = query.reviewedAt;
			return [1];
		},
	});

	return {
		state,
		restore() {
			restoreRepository();
			restoreExams();
			restoreModels();
		},
	};
}

test('returns the finalized POST_TEST review once with saved order, answers, and score', async () => {
	const fixture = createFixture();
	try {
		const result = await service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } });
		assert.equal(result.stage, 'POST_TEST');
		assert.deepEqual(result.result, { earnedMarks: 0, totalMarks: 3, percentage: 0, passed: false });
		assert.deepEqual(result.questions.map((question) => question.questionId), [102, 101]);
		assert.equal(result.questions[0].status, 'UNANSWERED');
		assert.equal(result.questions[0].selectedAnswer, null);
		assert.equal(result.questions[0].isCorrect, null);
		assert.equal(result.questions[0].correctAnswer.optionId, 1003);
		assert.deepEqual(result.questions[1].options.map((option) => option.optionId), [1002, 1001]);
		assert.equal(result.questions[1].status, 'INCORRECT');
		assert.equal(result.questions[1].selectedAnswer.optionId, 1002);
		assert.equal(result.questions[1].correctAnswer.optionId, 1001);
		assert.ok(fixture.state.reviewedAt instanceof Date);
		const serialized = JSON.stringify(result);
		assert.equal(serialized.includes('correct_option_id'), false);
		assert.equal(serialized.includes('answerKey'), false);
		assert.equal(serialized.includes('explanation'), false);
	} finally {
		fixture.restore();
	}
});

test('rejects a second review with the required message', async () => {
	const fixture = createFixture();
	try {
		await service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } });
		await assert.rejects(
			() => service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } }),
			{ statusCode: 409, code: 'POST_TEST_REVIEW_ALREADY_VIEWED', message: 'You have already viewed your POST_TEST answer review.' },
		);
	} finally {
		fixture.restore();
	}
});

test('does not consume review access when finalized review data cannot be loaded', async () => {
	const fixture = createFixture();
	const originalFindResult = reviewRepository.findSubmissionResult;
	reviewRepository.findSubmissionResult = async () => null;
	try {
		await assert.rejects(
			() => service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } }),
			{ statusCode: 409, code: 'EXAM_REVIEW_NOT_AVAILABLE' },
		);
		assert.equal(fixture.state.reviewedAt, null);
	} finally {
		reviewRepository.findSubmissionResult = originalFindResult;
		fixture.restore();
	}
});

test('scopes review lookup to the authenticated mentee and denies other roles', async () => {
	let requestedMenteeId;
	const fixture = createFixture({
		onFindSubmission: async (query, state) => {
			requestedMenteeId = query.menteeId;
			if (Number(query.menteeId) !== Number(state.submission.mentee_id)) return null;
			return { ...state.submission, post_test_reviewed_at: state.reviewedAt };
		},
	});
	try {
		await assert.rejects(
			() => service.getPostTestReview({ examId: 12, actor: { id: 8, role: 'mentee' } }),
			{ statusCode: 404, code: 'EXAM_SUBMISSION_NOT_FOUND' },
		);
		assert.equal(requestedMenteeId, 8);
		for (const role of ['mentor', 'facility_admin', 'admin']) {
			await assert.rejects(
				() => service.getPostTestReview({ examId: 12, actor: { id: 7, role } }),
				{ statusCode: 403, code: 'FORBIDDEN' },
			);
		}
	} finally {
		fixture.restore();
	}
});

test('PRE_TEST submissions cannot use the POST_TEST review service', async () => {
	let loadedReviewData = false;
	const fixture = createFixture({
		submission: {
			id: 82,
			exam_id: 12,
			question_set_id: 30,
			mentee_id: 7,
			stage: 'PRE_TEST',
			post_test_reviewed_at: null,
		},
	});
	const originalFindQuestionSet = reviewRepository.findQuestionSet;
	reviewRepository.findQuestionSet = async () => {
		loadedReviewData = true;
		return null;
	};
	try {
		await assert.rejects(
			() => service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } }),
			{ statusCode: 404, code: 'EXAM_SUBMISSION_NOT_FOUND' },
		);
		assert.equal(loadedReviewData, false);
		assert.equal(fixture.state.reviewedAt, null);
	} finally {
		reviewRepository.findQuestionSet = originalFindQuestionSet;
		fixture.restore();
	}
});

test('concurrent review requests have exactly one successful consumer', async () => {
	let findCount = 0;
	let releaseFinds;
	const bothFound = new Promise((resolve) => { releaseFinds = resolve; });
	const fixture = createFixture({
		onFindSubmission: async (_query, state) => {
			findCount += 1;
			if (findCount === 2) releaseFinds();
			await bothFound;
			return { ...state.submission, post_test_reviewed_at: null };
		},
		onMarkViewed: async (query, state) => {
			if (state.reviewedAt) return [0];
			state.reviewedAt = query.reviewedAt;
			return [1];
		},
	});
	try {
		const outcomes = await Promise.allSettled([
			service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } }),
			service.getPostTestReview({ examId: 12, actor: { id: 7, role: 'mentee' } }),
		]);
		assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
		assert.equal(outcomes.filter((outcome) => outcome.status === 'rejected').length, 1);
		const rejection = outcomes.find((outcome) => outcome.status === 'rejected');
		assert.equal(rejection.reason.code, 'POST_TEST_REVIEW_ALREADY_VIEWED');
		assert.equal(fixture.state.reviewedAt instanceof Date, true);
	} finally {
		fixture.restore();
	}
});

test('review repository locks the submission and conditionally updates only an unviewed POST_TEST row', async () => {
	const originalFindOne = models.ExamSubmission.findOne;
	const originalUpdate = models.ExamSubmission.update;
	let findOptions;
	let updateValues;
	let updateOptions;
	models.ExamSubmission.findOne = async (options) => {
		findOptions = options;
		return {};
	};
	models.ExamSubmission.update = async (values, options) => {
		updateValues = values;
		updateOptions = options;
		return [1];
	};
	try {
		const transaction = { LOCK: { UPDATE: 'UPDATE' } };
		await reviewRepository.findPostTestSubmission({ examId: 12, menteeId: 7 }, transaction);
		await reviewRepository.markReviewViewed({ submissionId: 81, menteeId: 7, reviewedAt: new Date() }, transaction);
		assert.equal(findOptions.lock, 'UPDATE');
		assert.deepEqual(updateOptions.where, {
			id: 81,
			mentee_id: 7,
			stage: 'POST_TEST',
			post_test_reviewed_at: null,
		});
		assert.ok(updateValues.post_test_reviewed_at instanceof Date);
	} finally {
		models.ExamSubmission.findOne = originalFindOne;
		models.ExamSubmission.update = originalUpdate;
	}
});

test('POST_TEST review route requires the mentee role', () => {
	const router = require('../../src/routes/exams.routes');
	const routeLayer = router.stack.find((layer) => layer.route?.path === '/:examId/POST_TEST/review');
	assert.ok(routeLayer);
	const requireMentee = routeLayer.route.stack[0].handle;
	let nextError;
	requireMentee({ user: { id: 7, role: 'mentor' } }, {}, (error) => { nextError = error; });
	assert.equal(nextError.code, 'FORBIDDEN');
});
