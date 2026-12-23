process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const repository = require('../../src/repositories/exams.repository');
const models = require('../../src/models');
const service = require('../../src/services/exam-submission.service');
const assessmentsService = require('../../src/services/assessments.service');
const examEligibilityService = require('../../src/services/exam-eligibility.service');
const notificationService = require('../../src/services/notifications.service');
const { parseExamSubmission } = require('../../src/validators/exam-submission.validator');

const actor = { id: 7, role: 'mentee', facility_id: 5 };
const exam = {
	id: 12, stage: 'PRE_TEST', cycle_id: 3, thematic_area_id: 2, pass_percentage: 50,
	questions: [
		{ id: 101, marks: 1, answerKey: { correct_option_id: 1001 }, options: [{ id: 1001 }, { id: 1002 }] },
		{ id: 102, marks: 2, answerKey: { correct_option_id: 1004 }, options: [{ id: 1003 }, { id: 1004 }] },
	],
};

function setup({ existing = null, examValue = exam } = {}) {
	const originals = {
		findPublishedExamForSubmission: repository.findPublishedExamForSubmission,
		findMenteeExamAssignment: repository.findMenteeExamAssignment,
		findSubmission: repository.findSubmission,
		createSubmission: repository.createSubmission,
		createSubmissionAnswers: repository.createSubmissionAnswers,
		createSubmissionResult: repository.createSubmissionResult,
		transaction: models.sequelize.transaction,
		syncPostTestFromExam: assessmentsService.syncPostTestFromExam,
		assertExamEligibility: examEligibilityService.assertExamEligibility,
		publishEventForActiveAssignment: notificationService.publishEventForActiveAssignment,
	};
	const state = { answers: null, result: null, examRecord: null, transactionStarted: false, transactionCommitted: false, notificationCalls: [], syncCalls: [], eligibilityCalls: [], setLookups: [] };
	const baseSet = { id: 30, exam: { id: examValue.id, cycle_id: examValue.cycle_id, thematic_area_id: examValue.thematic_area_id }, version: 1, pass_percentage: examValue.pass_percentage, questions: examValue.questions };
	state.examRecord = baseSet.exam;
	repository.findPublishedExamForSubmission = async (examId, stage) => {
		state.setLookups.push({ examId, stage });
		return { ...baseSet, stage };
	};
	repository.findMenteeExamAssignment = async () => ({ id: 99 });
	repository.findSubmission = async () => existing;
	repository.createSubmission = async (data) => ({ id: 55, ...data });
	repository.createSubmissionAnswers = async (data) => { state.answers = data; return data; };
	repository.createSubmissionResult = async (data) => { state.result = data; return { id: 700, ...data }; };
	models.sequelize.transaction = async (callback) => {
		state.transactionStarted = true;
		const result = await callback({ id: 'tx' });
		state.transactionCommitted = true;
		return result;
	};
	assessmentsService.syncPostTestFromExam = async (data) => { state.syncCalls.push(data); return { synced: true }; };
	examEligibilityService.assertExamEligibility = async (data) => { state.eligibilityCalls.push(data); return { cycleId: data.exam.cycle_id }; };
	notificationService.publishEventForActiveAssignment = async (data) => {
		assert.equal(state.transactionCommitted, true);
		state.notificationCalls.push(data);
		return [];
	};
	return { originals, state };
}

function restore(originals) {
	Object.assign(repository, {
		findPublishedExamForSubmission: originals.findPublishedExamForSubmission,
		findMenteeExamAssignment: originals.findMenteeExamAssignment,
		findSubmission: originals.findSubmission,
		createSubmission: originals.createSubmission,
		createSubmissionAnswers: originals.createSubmissionAnswers,
		createSubmissionResult: originals.createSubmissionResult,
	});
	models.sequelize.transaction = originals.transaction;
	assessmentsService.syncPostTestFromExam = originals.syncPostTestFromExam;
	examEligibilityService.assertExamEligibility = originals.assertExamEligibility;
	notificationService.publishEventForActiveAssignment = originals.publishEventForActiveAssignment;
}

test('submits PRE_TEST and calculates score without creating an ExamAttempt', async () => {
	const state = setup();
	try {
		const result = await service.submitExam({ examId: 12, actor, submission: { stage: 'PRE_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1003 }] } });
		assert.deepEqual(result, { examId: 12, stage: 'PRE_TEST', earnedMarks: 1, totalMarks: 3, percentage: 33.33, submittedAt: result.submittedAt });
		assert.equal(state.state.answers.length, 2);
		assert.equal(state.state.result.earned_marks, 1);
		assert.equal(state.state.result.total_marks, 3);
		assert.equal(state.state.result.percentage, 33.33);
		assert.equal(state.state.result.stage, 'PRE_TEST');
		assert.equal(state.state.notificationCalls.length, 1);
		assert.equal(state.state.notificationCalls[0].eventType, 'exam.pre_test_completed');
		assert.equal(state.state.notificationCalls[0].referenceType, 'exam_submission_result');
		assert.equal(state.state.notificationCalls[0].referenceId, 700);
		assert.match(state.state.notificationCalls[0].body, /PRE_TEST result: 1 of 3 marks \(33\.33%\)/);
		assert.equal(state.state.syncCalls.length, 0);
		assert.equal(state.state.eligibilityCalls[0].stage, 'PRE_TEST');
	} finally { restore(state.originals); }
});

test('submission query joins exam questions, options, and stage answer keys with correct aliases', async () => {
	const originals = {
		findByPk: models.Exam.findByPk,
		findOne: models.ExamQuestionSet.findOne,
		findAllQuestions: models.ExamQuestion.findAll,
	};
	let captured;
	let questionQuery;
	models.Exam.findByPk = async () => ({ id: 12, canonical_exam_id: null });
	models.ExamQuestionSet.findOne = async (options) => {
		captured = options;
		return {
			id: 30,
			get: () => ({
				id: 30,
				exam_id: 12,
				stage: 'PRE_TEST',
				pass_percentage: 50,
				exam: { id: 12, cycle_id: 3, thematic_area_id: 2 },
			}),
		};
	};
	models.ExamQuestion.findAll = async (options) => {
		questionQuery = options;
		return Array.from({ length: 10 }, (_, index) => ({
			get: () => ({
				id: index + 1,
				marks: 1,
				order_number: index + 1,
				options: [{ id: index * 10 + 1 }],
				answerKey: { correct_option_id: index * 10 + 1 },
			}),
		}));
	};
	try {
		const result = await repository.findPublishedExamForSubmission(12, 'PRE_TEST');
		assert.deepEqual(captured.where, {
			exam_id: 12,
			stage: 'PRE_TEST',
			is_published: true,
			is_authorized: true,
		});
		assert.equal(captured.include[0].model, models.Exam);
		assert.equal(captured.include[0].as, 'exam');
		assert.deepEqual(questionQuery.where, { question_set_id: 30 });
		assert.equal(questionQuery.include[0].model, models.ExamOption);
		assert.equal(questionQuery.include[0].as, 'options');
		assert.equal(questionQuery.include[1].model, models.ExamAnswerKey);
		assert.equal(questionQuery.include[1].as, 'answerKey');
		assert.equal(result.questions.length, 10);
	} finally {
		models.Exam.findByPk = originals.findByPk;
		models.ExamQuestionSet.findOne = originals.findOne;
		models.ExamQuestion.findAll = originals.findAllQuestions;
	}
});

test('accepts ten complete numeric answers and normalizes string Sequelize IDs', () => {
	const tenQuestionSet = {
		questions: Array.from({ length: 10 }, (_, index) => ({
			id: String(index + 1),
			marks: 1,
			options: [{ id: String(index + 101) }],
			answerKey: { correct_option_id: String(index + 101) },
		})),
	};
	const answers = tenQuestionSet.questions.map((question, index) => ({
		questionId: Number(question.id),
		optionId: index + 101,
	}));
	assert.deepEqual(service.validateAnswers(tenQuestionSet, answers), {
		earnedMarks: 10,
		totalMarks: 10,
	});
});

test('allows POST_TEST for the same exam and stores a separate stage result', async () => {
	const state = setup();
	try {
		const result = await service.submitExam({ examId: 12, actor, submission: { stage: 'POST_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } });
		assert.equal(result.stage, 'POST_TEST');
		assert.equal(result.earnedMarks, 3);
		assert.equal(result.percentage, 100);
		assert.equal(state.state.result.stage, 'POST_TEST');
		assert.equal(state.state.notificationCalls[0].eventType, 'exam.post_test_completed');
		assert.equal(state.state.notificationCalls[0].referenceId, 700);
		assert.equal(state.state.result.question_set_id, 30);
		assert.deepEqual(state.state.setLookups[0], { examId: 12, stage: 'POST_TEST' });
		assert.equal(state.state.eligibilityCalls[0].stage, 'POST_TEST');
		assert.deepEqual(state.state.syncCalls, [{
			exam: state.state.examRecord,
			submissionResult: { id: 700, ...state.state.result },
		}]);
		assert.equal(state.state.syncCalls[0].submissionResult.stage, 'POST_TEST');
		assert.equal(state.state.syncCalls[0].submissionResult.mentee_id, actor.id);
		assert.equal(state.state.syncCalls[0].submissionResult.exam_id, state.state.examRecord.id);
		assert.equal(state.state.syncCalls[0].submissionResult.question_set_id, 30);
	} finally { restore(state.originals); }
});

test('submission through a legacy Exam ID persists and synchronizes against the canonical parent', async () => {
	const state = setup({ examValue: { ...exam, id: 20 } });
	try {
		const result = await service.submitExam({ examId: 12, actor, submission: { stage: 'POST_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } });
		assert.equal(state.state.setLookups[0].examId, 12);
		assert.equal(result.examId, 20);
		assert.equal(state.state.result.exam_id, 20);
		assert.equal(state.state.syncCalls[0].exam.id, 20);
		assert.equal(state.state.syncCalls[0].submissionResult.exam_id, 20);
	} finally { restore(state.originals); }
});

test('keeps a valid POST_TEST result when assessment synchronization fails', async () => {
	const state = setup();
	const originalError = console.error;
	console.error = () => {};
	assessmentsService.syncPostTestFromExam = async () => { throw new Error('assessment sync unavailable'); };
	try {
		const result = await service.submitExam({ examId: 12, actor, submission: { stage: 'POST_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } });
		assert.equal(result.percentage, 100);
		assert.equal(state.state.result.percentage, 100);
		assert.equal(state.state.result.stage, 'POST_TEST');
	} finally { console.error = originalError; restore(state.originals); }
});

test('rechecks POST_TEST eligibility before starting the result transaction', async () => {
	const state = setup();
	examEligibilityService.assertExamEligibility = async () => { throw Object.assign(new Error('required modules incomplete'), { code: 'REQUIRED_MODULES_INCOMPLETE', statusCode: 409 }); };
	try {
		await assert.rejects(() => service.submitExam({ examId: 12, actor, submission: { stage: 'POST_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } }), { code: 'REQUIRED_MODULES_INCOMPLETE', statusCode: 409 });
		assert.equal(state.state.transactionStarted, false);
	} finally { restore(state.originals); }
});

test('rejects a duplicate stage and maps concurrent unique conflicts', async () => {
	let state = setup({ existing: { id: 55 } });
	try {
		await assert.rejects(() => service.submitExam({ examId: 12, actor, submission: { stage: 'PRE_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } }), { code: 'EXAM_ALREADY_SUBMITTED', statusCode: 409 });
		assert.equal(state.state.notificationCalls.length, 0);
	} finally { restore(state.originals); }

	state = setup();
	const uniqueError = new Error('duplicate');
	uniqueError.name = 'SequelizeUniqueConstraintError';
	repository.createSubmission = async () => { throw uniqueError; };
	try {
		await assert.rejects(() => service.submitExam({ examId: 12, actor, submission: { stage: 'POST_TEST', answers: [{ questionId: 101, optionId: 1001 }, { questionId: 102, optionId: 1004 }] } }), { code: 'EXAM_ALREADY_SUBMITTED', statusCode: 409 });
	} finally { restore(state.originals); }
});

test('rejects incomplete, foreign-question, and foreign-option answers', async () => {
	for (const answers of [
		[{ questionId: 101, optionId: 1001 }],
		[{ questionId: 999, optionId: 1001 }, { questionId: 102, optionId: 1004 }],
		[{ questionId: 101, optionId: 1004 }, { questionId: 102, optionId: 1004 }],
	]) {
		const state = setup();
		try {
			await assert.rejects(() => service.submitExam({ examId: 12, actor, submission: { stage: 'PRE_TEST', answers } }), { code: 'VALIDATION_ERROR' });
		} finally { restore(state.originals); }
	}
});

test('submission validator rejects duplicate questions and invalid stages', () => {
	assert.deepEqual(parseExamSubmission({ stage: 'post_test', answers: [{ questionId: '1', optionId: '2' }] }), { stage: 'POST_TEST', answers: [{ questionId: 1, optionId: 2 }] });
	assert.throws(() => parseExamSubmission({ stage: 'PRE_TEST', answers: [{ questionId: 1, optionId: 2 }, { questionId: 1, optionId: 3 }] }), { code: 'VALIDATION_ERROR' });
	assert.throws(() => parseExamSubmission({ stage: 'PRE_TEST', answers: [] }), { code: 'VALIDATION_ERROR' });
});

test('result retrieval returns only safe stage scores for the eligible mentee', async () => {
	const originals = {
		findExamById: repository.findExamById,
		findMenteeSubmissionResults: repository.findMenteeSubmissionResults,
		assertExamEligibility: examEligibilityService.assertExamEligibility,
	};
	repository.findExamById = async () => ({ id: 12, cycle_id: 3, thematic_area_id: 2 });
	examEligibilityService.assertExamEligibility = async () => ({ cycleId: 3 });
	repository.findMenteeSubmissionResults = async () => [{ stage: 'PRE_TEST', earned_marks: 1, total_marks: 3, percentage: 33.33, evaluated_at: '2026-11-25T10:00:00.000Z' }];
	try {
		const result = await service.getMyResults({ examId: 12, actor });
		assert.deepEqual(result, { examId: 12, results: [{ stage: 'PRE_TEST', earnedMarks: 1, totalMarks: 3, percentage: 33.33, submittedAt: '2026-11-25T10:00:00.000Z' }] });
		assert.equal(JSON.stringify(result).includes('correct'), false);
	} finally { repository.findExamById = originals.findExamById; repository.findMenteeSubmissionResults = originals.findMenteeSubmissionResults; examEligibilityService.assertExamEligibility = originals.assertExamEligibility; }
});
