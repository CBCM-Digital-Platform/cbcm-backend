process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const examsRepository = require('../../src/repositories/exams.repository');
const attemptsRepository = require('../../src/repositories/exam-attempts.repository');
const eligibilityService = require('../../src/services/exam-eligibility.service');
const attemptsService = require('../../src/services/exam-attempts.service');
const submissionService = require('../../src/services/exam-submission.service');
const notificationService = require('../../src/services/notifications.service');
const { validateAnswers } = submissionService;
const {
	parseDurationConfiguration,
	parseAnswerUpdate,
} = require('../../src/validators/exam-attempt.validator');

const actor = { id: 7, role: 'mentee', facility_id: 5 };
const exam = { id: 12, canonical_exam_id: null, cycle_id: 3, thematic_area_id: 2 };
const questions = [
	{ id: 101, question_text: 'Question one', marks: 1, order_number: 1, options: [{ id: 1001, option_text: 'A1' }, { id: 1002, option_text: 'A2' }] },
	{ id: 102, question_text: 'Question two', marks: 1, order_number: 2, options: [{ id: 1003, option_text: 'B1' }, { id: 1004, option_text: 'B2' }] },
];

function replace(target, values) {
	const originals = Object.fromEntries(Object.keys(values).map((key) => [key, target[key]]));
	Object.assign(target, values);
	return () => Object.assign(target, originals);
}

test('duration and answer validators enforce bounds and revision requirements', () => {
	assert.deepEqual(parseDurationConfiguration({ durationMinutes: 1 }), { durationMinutes: 1 });
	assert.deepEqual(parseDurationConfiguration({ duration_minutes: '180' }), { durationMinutes: 180 });
	assert.throws(() => parseDurationConfiguration({ durationMinutes: 0 }), { code: 'VALIDATION_ERROR' });
	assert.throws(() => parseDurationConfiguration({ durationMinutes: 181 }), { code: 'VALIDATION_ERROR' });
	assert.throws(() => parseDurationConfiguration({ durationMinutes: 1.5 }), { code: 'VALIDATION_ERROR' });
	assert.deepEqual(parseAnswerUpdate({ optionId: '1001', expectedRevision: '0' }), { optionId: 1001, expectedRevision: 0 });
	assert.throws(() => parseAnswerUpdate({ optionId: 1001, expectedRevision: -1 }), { code: 'VALIDATION_ERROR' });
});

test('expiry grading awards acknowledged answers and keeps unanswered questions in the score denominator', () => {
	const questionSet = {
		questions: [
			{ id: 101, marks: 1, options: [{ id: 1001 }], answerKey: { correct_option_id: 1001 } },
			{ id: 102, marks: 2, options: [{ id: 1002 }], answerKey: { correct_option_id: 1002 } },
		],
	};
	assert.deepEqual(validateAnswers(questionSet, [{ questionId: 101, optionId: 1001 }], { requireAll: false }), {
		earnedMarks: 1,
		totalMarks: 3,
	});
	assert.deepEqual(validateAnswers(questionSet, [], { requireAll: false }), {
		earnedMarks: 0,
		totalMarks: 3,
	});
	assert.throws(() => validateAnswers(questionSet, [], { requireAll: true }), { code: 'VALIDATION_ERROR' });
});

test('attempt scoring locks its question set while loading the answer key', async () => {
	const originalFindByPk = models.ExamQuestionSet.findByPk;
	let queryOptions;
	models.ExamQuestionSet.findByPk = async (_id, options) => {
		queryOptions = options;
		return { id: 30 };
	};
	try {
		await attemptsRepository.findQuestionSetForScoring(30, { LOCK: { UPDATE: 'UPDATE' } }, true);
		assert.equal(queryOptions.lock, 'UPDATE');
	} finally {
		models.ExamQuestionSet.findByPk = originalFindByPk;
	}
});

test('starting an attempt persists complete randomized question and option orders and returns no answer key', async () => {
	const stored = { questionOrders: [], optionOrders: [] };
	const attempt = {
		id: 601,
		exam_id: 12,
		question_set_id: 30,
		mentee_id: actor.id,
		stage: 'PRE_TEST',
		question_set_version: 2,
		duration_minutes: 45,
		started_at: new Date(),
		deadline_at: new Date(Date.now() + 45 * 60 * 1000),
		status: 'IN_PROGRESS',
	};
	const questionSet = {
		id: 30,
		stage: 'PRE_TEST',
		version: 2,
		duration_minutes: 45,
		exam,
		questions: questions.map((question) => ({ ...question, answerKey: { correct_option_id: question.options[0].id } })),
	};

	const restoreModels = replace(models.sequelize, {
		transaction: async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }),
	});
	const restoreExams = replace(examsRepository, {
		findExamById: async () => exam,
	});
	const restoreRepository = replace(attemptsRepository, {
		findActiveAttempt: async () => null,
		findSubmission: async () => null,
		findLatestPublishedQuestionSet: async () => questionSet,
		createAttempt: async () => attempt,
		createQuestionOrder: async (rows) => { stored.questionOrders = rows; },
		createOptionOrder: async (rows) => { stored.optionOrders = rows; },
		findAttemptByOwner: async () => attempt,
		findQuestionSetForAttemptResponse: async () => ({ get: () => ({ questions }) }),
		findQuestionOrder: async () => stored.questionOrders,
		findOptionOrder: async () => stored.optionOrders,
		findAttemptAnswers: async () => [],
		findSubmissionForAttempt: async () => null,
	});
	const restoreEligibility = replace(eligibilityService, {
		assertMenteeExamScope: async () => true,
		assertExamEligibility: async () => true,
	});

	try {
		const result = await attemptsService.startAttempt({ examId: 20, stage: 'PRE_TEST', actor });
		assert.equal(result.created, true);
		assert.equal(result.attempt.durationMinutes, 45);
		assert.equal(result.attempt.questionSetVersion, 2);
		assert.equal(stored.questionOrders.length, questions.length);
		assert.deepEqual(stored.questionOrders.map((row) => row.display_order).sort(), [1, 2]);
		assert.deepEqual(
			stored.questionOrders.map((row) => row.question_id).sort(),
			questions.map((question) => question.id).sort(),
		);
		assert.equal(stored.optionOrders.length, 4);
		assert.deepEqual(
			stored.optionOrders.map((row) => `${row.question_id}:${row.option_id}`).sort(),
			questions.flatMap((question) => question.options.map((option) => `${question.id}:${option.id}`)).sort(),
		);
		assert.deepEqual(
			stored.optionOrders.map((row) => `${row.question_id}:${row.display_order}`).sort(),
			['101:1', '101:2', '102:1', '102:2'],
		);
		assert.equal(JSON.stringify(result).includes('correct_option_id'), false);
		assert.equal(result.questions.length, 2);
	} finally {
		restoreEligibility();
		restoreRepository();
		restoreExams();
		restoreModels();
	}
});

test('answer saves enforce optimistic revisions and the attempt deadline', async () => {
	const attempt = {
		id: 601,
		exam_id: 12,
		question_set_id: 30,
		mentee_id: actor.id,
		stage: 'PRE_TEST',
		status: 'IN_PROGRESS',
		deadline_at: new Date(Date.now() + 60_000),
	};
	let existingAnswer = null;
	let writeCount = 0;
	const restoreModels = replace(models.sequelize, {
		transaction: async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }),
	});
	const restoreExams = replace(examsRepository, { findExamById: async () => exam });
	const restoreRepository = replace(attemptsRepository, {
		findAttemptByOwner: async () => attempt,
		findQuestionOrderRow: async () => ({ id: 1 }),
		findOptionOrderRow: async () => ({ id: 2 }),
		findAttemptAnswer: async () => existingAnswer,
		createAttemptAnswer: async (data) => {
			writeCount += 1;
			existingAnswer = { ...data, saved_at: data.saved_at };
			return existingAnswer;
		},
		updateAttemptAnswer: async (record, data) => {
			writeCount += 1;
			Object.assign(record, data);
			return record;
		},
	});
	const restoreEligibility = replace(eligibilityService, { assertMenteeExamScope: async () => true });

	try {
		const saved = await attemptsService.saveAnswer({
			examId: 12, attemptId: 601, questionId: 101, optionId: 1001, expectedRevision: 0, actor,
		});
		assert.equal(saved.revision, 1);
		assert.equal(writeCount, 1);
		await assert.rejects(() => attemptsService.saveAnswer({
			examId: 12, attemptId: 601, questionId: 101, optionId: 1002, expectedRevision: 0, actor,
		}), { code: 'EXAM_ANSWER_REVISION_CONFLICT', statusCode: 409 });
		assert.equal(writeCount, 1);
	} finally {
		restoreEligibility();
		restoreRepository();
		restoreExams();
		restoreModels();
	}
});

test('submitting timed PRE_TEST preserves the legacy result workflow and exam ID', async () => {
	const now = new Date();
	const attempt = {
		id: 601,
		exam_id: 12,
		question_set_id: 30,
		mentee_id: actor.id,
		stage: 'PRE_TEST',
		status: 'IN_PROGRESS',
		duration_minutes: 45,
		started_at: new Date(now.getTime() - 30_000),
		deadline_at: new Date(now.getTime() + 60_000),
	};
	const questionSet = {
		id: 30,
		pass_percentage: 50,
		questions: [{
			id: 101,
			marks: 1,
			options: [{ id: 1001 }],
			answerKey: { correct_option_id: 1001 },
		}],
	};
	const stored = { submission: null, answers: [], result: null, submissionWrites: 0, resultWrites: 0, notificationCalls: [], transactionCommitted: false };
	const restoreModels = replace(models.sequelize, {
		transaction: async (callback) => {
			const result = await callback({ LOCK: { UPDATE: 'UPDATE' } });
			stored.transactionCommitted = true;
			return result;
		},
	});
	const restoreLearningModules = replace(models.LearningModule, {
		findAll: async () => [],
	});
	const restoreExams = replace(examsRepository, {
		findExamById: async () => exam,
		findSubmission: async ({ stage }) => (stage === stored.submission?.stage ? stored.submission : null),
		findQuestionSetForPublication: async () => ({ is_published: true, is_authorized: true }),
		findPostTestAccessGrant: async () => ({ id: 9 }),
		findMenteeSubmissionResults: async () => (stored.result ? [stored.result] : []),
	});
	const restoreRepository = replace(attemptsRepository, {
		findAttemptByOwner: async () => attempt,
		findQuestionSetForScoring: async () => questionSet,
		findAttemptAnswers: async () => [{ question_id: 101, selected_option_id: 1001 }],
		createSubmission: async (data) => {
			stored.submissionWrites += 1;
			stored.submission = { id: 55, ...data };
			return stored.submission;
		},
		createSubmissionAnswers: async (rows) => { stored.answers = rows; },
		createSubmissionResult: async (data) => {
			stored.resultWrites += 1;
			stored.result = { id: 700, ...data };
			return stored.result;
		},
		findSubmissionForAttempt: async () => stored.submission,
		findSubmissionResultForAttempt: async () => stored.result,
		updateAttempt: async (_record, values) => Object.assign(attempt, values),
	});
	const restoreEligibility = replace(eligibilityService, {
		assertMenteeExamScope: async () => true,
		assertExamEligibility: async () => true,
	});
	const restoreNotifications = replace(notificationService, {
		publishEventForActiveAssignment: async (event) => {
			assert.equal(stored.transactionCommitted, true);
			stored.notificationCalls.push(event);
			return [];
		},
	});

	try {
		const submitted = await attemptsService.submitAttempt({ examId: 12, attemptId: 601, actor });
		assert.equal(submitted.examId, 12);
		assert.equal(submitted.stage, 'PRE_TEST');
		assert.equal(submitted.status, 'SUBMITTED');
		assert.equal(stored.submission.attempt_session_id, 601);
		assert.equal(stored.submission.stage, 'PRE_TEST');
		assert.equal(stored.result.submission_id, stored.submission.id);
		assert.equal(stored.answers.length, 1);
		assert.equal(stored.notificationCalls[0].eventType, 'exam.pre_test_completed');
		assert.equal(stored.notificationCalls[0].referenceType, 'exam_submission_result');
		assert.equal(stored.notificationCalls[0].referenceId, 700);
		assert.equal(stored.notificationCalls[0].eventKey, 'exam-submission-result:700:completed');
		assert.equal(stored.notificationCalls[0].menteeId, actor.id);

		const results = await submissionService.getMyResults({ examId: submitted.examId, actor });
		assert.deepEqual(results.results.map(({ stage, percentage }) => ({ stage, percentage })), [
			{ stage: 'PRE_TEST', percentage: 100 },
		]);

		const readiness = await eligibilityService.getPostTestReadiness({ actor, exam });
		assert.equal(readiness.preTestSubmitted, true);
		assert.equal(readiness.moduleCompletion.complete, true);

		await attemptsService.submitAttempt({ examId: 12, attemptId: 601, actor });
		assert.equal(stored.submissionWrites, 1);
		assert.equal(stored.resultWrites, 1);
		assert.equal(stored.notificationCalls.length, 2);
		assert.equal(stored.notificationCalls[0].eventKey, stored.notificationCalls[1].eventKey);
	} finally {
		restoreNotifications();
		restoreEligibility();
		restoreRepository();
		restoreExams();
		restoreLearningModules();
		restoreModels();
	}
});
