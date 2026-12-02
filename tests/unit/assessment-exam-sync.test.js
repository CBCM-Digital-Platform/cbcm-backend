process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'sqlite::memory:';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const repository = require('../../src/repositories/assessments.repository');
const passingRulesService = require('../../src/services/assessment-passing-rules.service');
const assessmentsService = require('../../src/services/assessments.service');

const assessment = (status = 'in_review') => ({
	id: 42, mentee_id: 7, cycle_id: 3, thematic_area_id: 2, status,
});

function setup(rows = [assessment()]) {
	const originals = {
		findEligibleForExamResult: repository.findEligibleForExamResult,
		update: models.Assessment.update,
		transaction: models.sequelize.transaction,
		getActivePassingRule: passingRulesService.getActivePassingRule,
	};
	const captured = { scope: null, updates: [], thresholdScope: null };
	repository.findEligibleForExamResult = async (scope, options) => {
		captured.scope = { scope, options };
		return rows;
	};
	models.Assessment.update = async (values, options) => {
		captured.updates.push({ values, options });
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } });
	passingRulesService.getActivePassingRule = async (cycleId, thematicAreaId) => {
		captured.thresholdScope = [cycleId, thematicAreaId];
		return { id: 9, post_test_threshold: 80, pre_test_threshold: 70, practical_threshold: 3 };
	};
	return {
		captured,
		restore() { Object.assign(repository, { findEligibleForExamResult: originals.findEligibleForExamResult }); models.Assessment.update = originals.update; models.sequelize.transaction = originals.transaction; passingRulesService.getActivePassingRule = originals.getActivePassingRule; },
	};
}

test('Exam POST_TEST sync matches mentee, cycle, and thematic area and uses configured threshold', async () => {
	const state = setup();
	try {
		const result = await assessmentsService.syncPostTestFromExam({ menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 85, evaluatedAt: new Date('2026-11-28T00:00:00Z') });
		assert.deepEqual(state.captured.scope.scope, { menteeId: 7, cycleId: 3, thematicAreaId: 2 });
		assert.deepEqual(state.captured.thresholdScope, [3, 2]);
		assert.equal(result.synced, true);
		assert.equal(state.captured.updates[0].values.post_test_score, 85);
		assert.equal(state.captured.updates[0].values.theory_score, 85);
		assert.equal(state.captured.updates[0].values.post_test_passed, true);
		assert.equal(state.captured.updates[0].values.theory_passed, true);
		assert.equal(state.captured.updates[0].values.post_test_synced_at.toISOString(), '2026-11-28T00:00:00.000Z');
	} finally { state.restore(); }
});

test('missing assessment follows auto-sync workflow without creating a record', async () => {
	const state = setup([]);
	try {
		assert.deepEqual(await assessmentsService.syncPostTestFromExam({ menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 90 }), { synced: false, reason: 'No draft or in-review assessment exists for this exam result scope.' });
		assert.equal(state.captured.updates.length, 0);
	} finally { state.restore(); }
});

test('multiple eligible assessment matches are rejected without updating either', async () => {
	const state = setup([assessment(), { ...assessment(), id: 43 }]);
	try {
		await assert.rejects(() => assessmentsService.syncPostTestFromExam({ menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 90 }), { code: 'AMBIGUOUS_ASSESSMENT', statusCode: 409 });
		assert.equal(state.captured.updates.length, 0);
	} finally { state.restore(); }
});

test('finalized assessments are excluded from synchronization and repeated sync writes the same result', async () => {
	const finalized = setup([]);
	try {
		const skipped = await assessmentsService.syncPostTestFromExam({ menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 90 });
		assert.equal(skipped.synced, false);
		assert.equal(finalized.captured.updates.length, 0);
	} finally { finalized.restore(); }

	const repeated = setup();
	try {
		const payload = { menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 90, evaluatedAt: new Date('2026-11-28T00:00:00Z') };
		await assessmentsService.syncPostTestFromExam(payload);
		await assessmentsService.syncPostTestFromExam(payload);
		assert.equal(repeated.captured.updates.length, 2);
		assert.deepEqual(repeated.captured.updates[0].values, repeated.captured.updates[1].values);
	} finally { repeated.restore(); }
});

test('invalid Exam score is rejected before assessment lookup', async () => {
	const state = setup();
	try {
		await assert.rejects(() => assessmentsService.syncPostTestFromExam({ menteeId: 7, cycleId: 3, thematicAreaId: 2, percentage: 101 }), { code: 'VALIDATION_ERROR' });
		assert.equal(state.captured.scope, null);
	} finally { state.restore(); }
});
