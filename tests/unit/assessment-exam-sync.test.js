process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'sqlite::memory:';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const repository = require('../../src/repositories/assessments.repository');
const examsRepository = require('../../src/repositories/exams.repository');
const passingRulesService = require('../../src/services/assessment-passing-rules.service');
const assessmentsService = require('../../src/services/assessments.service');

const assessment = (status = 'in_review') => ({
	id: 42, mentee_id: 7, cycle_id: 3, thematic_area_id: 2, status,
});
const exam = { id: 12, cycle_id: 3, thematic_area_id: 2, title: 'Family Planning Exam' };
const examSubmissionResult = (stage = 'POST_TEST', overrides = {}) => ({
	id: 61,
	submission_id: 51,
	exam_id: exam.id,
	question_set_id: 31,
	mentee_id: 7,
	stage,
	earned_marks: 17,
	total_marks: 20,
	percentage: 85,
	evaluated_at: new Date('2026-11-28T00:00:00Z'),
	...overrides,
});

function setup(rows = [assessment()]) {
	const originals = {
		findEligibleForExamResult: repository.findEligibleForExamResult,
		findWithIncludes: repository.findWithIncludes,
		update: models.Assessment.update,
		create: models.Assessment.create,
		transaction: models.sequelize.transaction,
		getActivePassingRule: passingRulesService.getActivePassingRule,
		findExamByScope: examsRepository.findExamByScope,
		findMenteeSubmissionResults: examsRepository.findMenteeSubmissionResults,
	};
	const captured = { scope: null, updates: [], creates: 0, thresholdScope: null, examScope: null, resultLookup: null };
	repository.findEligibleForExamResult = async (scope, options) => {
		captured.scope = { scope, options };
		return rows;
	};
	repository.findWithIncludes = async () => null;
	models.Assessment.update = async (values, options) => {
		captured.updates.push({ values, options });
		return [1];
	};
	models.Assessment.create = async () => {
		captured.creates++;
		throw new Error('Exam synchronization must not create assessment records.');
	};
	models.sequelize.transaction = async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } });
	passingRulesService.getActivePassingRule = async (cycleId, thematicAreaId) => {
		captured.thresholdScope = [cycleId, thematicAreaId];
		return { id: 9, post_test_threshold: 80, pre_test_threshold: 70, practical_threshold: 60 };
	};
	examsRepository.findExamByScope = async (scope) => {
		captured.examScope = scope;
		return exam;
	};
	examsRepository.findMenteeSubmissionResults = async (lookup) => {
		captured.resultLookup = lookup;
		return [];
	};
	return {
		captured,
		restore() {
			Object.assign(repository, {
				findEligibleForExamResult: originals.findEligibleForExamResult,
				findWithIncludes: originals.findWithIncludes,
			});
			models.Assessment.update = originals.update;
			models.Assessment.create = originals.create;
			models.sequelize.transaction = originals.transaction;
			passingRulesService.getActivePassingRule = originals.getActivePassingRule;
			examsRepository.findExamByScope = originals.findExamByScope;
			examsRepository.findMenteeSubmissionResults = originals.findMenteeSubmissionResults;
		},
	};
}

test('Exam POST_TEST sync uses the persisted result scope and configured threshold', async () => {
	const state = setup();
	try {
		const result = await assessmentsService.syncPostTestFromExam({ exam, submissionResult: examSubmissionResult() });
		assert.deepEqual(state.captured.scope.scope, { menteeId: 7, cycleId: 3, thematicAreaId: 2 });
		assert.deepEqual(state.captured.thresholdScope, [3, 2]);
		assert.equal(result.synced, true);
		assert.equal(result.examId, exam.id);
		assert.equal(result.examSubmissionResultId, 61);
		assert.equal(state.captured.updates[0].values.post_test_score, 85);
		assert.equal(state.captured.updates[0].values.theory_score, 85);
		assert.equal(state.captured.updates[0].values.post_test_passed, true);
		assert.equal(state.captured.updates[0].values.theory_passed, true);
		assert.equal(state.captured.updates[0].values.post_test_synced_at.toISOString(), '2026-11-28T00:00:00.000Z');
		assert.equal(state.captured.creates, 0);
	} finally { state.restore(); }
});

test('PRE_TEST results cannot update the theory assessment', async () => {
	const state = setup();
	try {
		await assert.rejects(
			() => assessmentsService.syncPostTestFromExam({ exam, submissionResult: examSubmissionResult('PRE_TEST') }),
			{ code: 'INVALID_EXAM_STAGE', statusCode: 400 },
		);
		assert.equal(state.captured.scope, null);
		assert.equal(state.captured.updates.length, 0);
		assert.equal(state.captured.creates, 0);
	} finally { state.restore(); }
});

test('Exam result must belong to the supplied parent Exam', async () => {
	const state = setup();
	try {
		await assert.rejects(
			() => assessmentsService.syncPostTestFromExam({
				exam,
				submissionResult: examSubmissionResult('POST_TEST', { exam_id: 999 }),
			}),
			{ code: 'INVALID_EXAM_RESULT', statusCode: 400 },
		);
		assert.equal(state.captured.scope, null);
		assert.equal(state.captured.updates.length, 0);
	} finally { state.restore(); }
});

test('missing assessment follows auto-sync workflow without creating a record', async () => {
	const state = setup([]);
	try {
		assert.deepEqual(await assessmentsService.syncPostTestFromExam({
			exam,
			submissionResult: examSubmissionResult('POST_TEST', { percentage: 90 }),
		}), { synced: false, reason: 'No draft or in-review assessment exists for this exam result scope.' });
		assert.equal(state.captured.updates.length, 0);
		assert.equal(state.captured.creates, 0);
	} finally { state.restore(); }
});

test('multiple eligible assessment matches are rejected without updating either', async () => {
	const state = setup([assessment(), { ...assessment(), id: 43 }]);
	try {
		await assert.rejects(() => assessmentsService.syncPostTestFromExam({
			exam,
			submissionResult: examSubmissionResult('POST_TEST', { percentage: 90 }),
		}), { code: 'AMBIGUOUS_ASSESSMENT', statusCode: 409 });
		assert.equal(state.captured.updates.length, 0);
	} finally { state.restore(); }
});

test('repeated synchronization updates the same assessment without creating duplicates', async () => {
	const finalized = setup([]);
	try {
		const skipped = await assessmentsService.syncPostTestFromExam({
			exam,
			submissionResult: examSubmissionResult('POST_TEST', { percentage: 90 }),
		});
		assert.equal(skipped.synced, false);
		assert.equal(finalized.captured.updates.length, 0);
	} finally { finalized.restore(); }

	const repeated = setup();
	try {
		const payload = { exam, submissionResult: examSubmissionResult('POST_TEST', { percentage: 90 }) };
		await assessmentsService.syncPostTestFromExam(payload);
		await assessmentsService.syncPostTestFromExam(payload);
		assert.equal(repeated.captured.updates.length, 2);
		assert.deepEqual(repeated.captured.updates[0].values, repeated.captured.updates[1].values);
		assert.equal(repeated.captured.creates, 0);
	} finally { repeated.restore(); }
});

test('invalid Exam score is rejected before assessment lookup', async () => {
	const state = setup();
	try {
		await assert.rejects(() => assessmentsService.syncPostTestFromExam({
			exam,
			submissionResult: examSubmissionResult('POST_TEST', { percentage: 101 }),
		}), { code: 'VALIDATION_ERROR' });
		assert.equal(state.captured.scope, null);
	} finally { state.restore(); }
});

test('assessment history uses Exam submission results and omits legacy Quiz IDs', async () => {
	const state = setup();
	const assessmentRecord = {
		...assessment('finalized'),
		pre_test_score: 50,
		post_test_score: 85,
		theory_score: 85,
		practical_score: 4,
		prerequisites_met: true,
	};
	const resultRows = [
		examSubmissionResult('PRE_TEST', { id: 61, submission_id: 51, percentage: 50 }),
		examSubmissionResult('POST_TEST', { id: 62, submission_id: 52, percentage: 85 }),
	];
	const originalFindWithIncludes = repository.findWithIncludes;
	const originalFindMenteeSubmissionResults = examsRepository.findMenteeSubmissionResults;
	repository.findWithIncludes = async () => assessmentRecord;
	examsRepository.findMenteeSubmissionResults = async (lookup) => {
		state.captured.resultLookup = lookup;
		return resultRows;
	};

	try {
		const detail = await assessmentsService.getAssessment(42, { role: 'admin' });
		assert.deepEqual(state.captured.examScope, { thematicAreaId: 2, cycleId: 3 });
		assert.deepEqual(state.captured.resultLookup, { examId: 12, menteeId: 7 });
		assert.equal(detail.pre_test_quiz_id, undefined);
		assert.equal(detail.post_test_quiz_id, undefined);
		assert.equal(detail.exam_results.pre_test.submission_result_id, 61);
		assert.equal(detail.exam_results.post_test.submission_id, 52);

		const eligibility = await assessmentsService.getCertificateEligibility(42, { role: 'admin' });
		assert.equal(eligibility.eligible_for_certificate, true);
		assert.equal(eligibility.components.pre_test.status, 'failed');
		assert.equal(eligibility.components.pre_test.required_for_certificate, false);
		assert.equal(eligibility.components.pre_test.exam_result.submission_result_id, 61);
		assert.equal(eligibility.components.post_test.exam_result.submission_result_id, 62);
		assert.equal('quiz_id' in eligibility.components.pre_test, false);
		assert.equal('quiz_attempt_id' in eligibility.components.post_test, false);
	} finally {
		repository.findWithIncludes = originalFindWithIncludes;
		examsRepository.findMenteeSubmissionResults = originalFindMenteeSubmissionResults;
		state.restore();
	}
});

test('legacy Quiz assessment columns are no longer mapped', () => {
	for (const column of [
		'pre_test_quiz_id',
		'pre_test_quiz_attempt_id',
		'post_test_quiz_id',
		'post_test_quiz_attempt_id',
	]) {
		assert.equal(models.Assessment.rawAttributes[column], undefined);
	}
});
