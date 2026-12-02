process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
	normalizeLegacyStage,
	buildParentMappingPlan,
} = require('../../src/database/migrations/exam-redesign.helpers');
const backfillMigration = require('../../src/database/migrations/20261203000000-backfill-exam-question-sets-and-keys');
const constraintMigration = require('../../src/database/migrations/20261204000000-verify-and-constrain-exam-mappings');
const schemaMigration = require('../../src/database/migrations/20261201000000-redesign-exam-question-sets-and-answer-keys');

const oldExam = (id, stage, overrides = {}) => ({
	id,
	title: 'Family planning assessment',
	description: null,
	thematic_area_id: 7,
	cycle_id: 1,
	stage,
	version: 1,
	total_questions: 10,
	total_marks: 13,
	pass_percentage: 70,
	is_published: true,
	is_authorized: true,
	created_by: 2,
	updated_by: 2,
	...overrides,
});

test('canonical mapping preserves distinct PRE_TEST and POST_TEST parents as stage sets', () => {
	const plan = buildParentMappingPlan([
		oldExam(21, 'POST_TEST'),
		oldExam(18, 'PRE_TEST'),
	]);
	assert.deepEqual(plan.map((entry) => ({ old: entry.legacyExamId, parent: entry.canonicalExamId, stage: entry.stage, version: entry.version })), [
		{ old: 18, parent: 18, stage: 'PRE_TEST', version: 1 },
		{ old: 21, parent: 18, stage: 'POST_TEST', version: 1 },
	]);
	assert.equal(new Set(plan.map((entry) => entry.legacyExamId)).size, 2, 'both old IDs remain in the auditable mapping');
	assert.equal(new Set(plan.map((entry) => `${entry.canonicalExamId}:${entry.stage}`)).size, 2, 'the stages keep independent question sets');
});

test('canonical Exam ID is deterministic regardless of input order', () => {
	const rows = [oldExam(42, 'POST_TEST'), oldExam(17, 'PRE_TEST')];
	assert.deepEqual(buildParentMappingPlan(rows), buildParentMappingPlan([...rows].reverse()));
	assert.ok(buildParentMappingPlan(rows).every((entry) => entry.canonicalExamId === 17));
});

test('legacy PRETEST spelling normalizes without conflating it with POST_TEST', () => {
	assert.equal(normalizeLegacyStage('PRETEST'), 'PRE_TEST');
	assert.equal(normalizeLegacyStage('POST_TEST'), 'POST_TEST');
	assert.throws(() => normalizeLegacyStage('THEORY'), /Unsupported legacy Exam stage/);
});

test('duplicate same-stage versions and conflicting parent metadata stop without discarding rows', () => {
	assert.throws(() => buildParentMappingPlan([
		oldExam(1, 'PRE_TEST'), oldExam(2, 'PRETEST'),
	]), /share scope/);
	assert.throws(() => buildParentMappingPlan([
		oldExam(1, 'PRE_TEST'), oldExam(2, 'POST_TEST', { description: 'different' }),
	]), /Conflicting Exam title\/description/);
});

test('backfill retry processes stable batches until no unmapped rows remain', async () => {
	const returnedBatches = [[{ id: 2 }, { id: 4 }], [{ id: 9 }], []];
	const statements = [];
	const fakeSequelize = {
		transaction: async (callback) => callback({ id: 'tx' }),
		query: async (sql, options) => {
			statements.push({ sql, options });
			return returnedBatches.shift();
		},
	};
	await backfillMigration.backfillUntilDone({ sequelize: fakeSequelize }, backfillMigration.QUESTION_BATCH);
	assert.equal(statements.length, 3);
	assert.ok(statements.every(({ sql, options }) => sql.includes('ORDER BY q.id') && sql.includes('question_set_id IS NULL') && options.bind[0] === backfillMigration.BATCH_SIZE));
	assert.ok(statements.every(({ options }) => options.transaction.id === 'tx'));
});

test('mapped Exam tables retain explicit foreign-key coverage, including legacy attempt/result references', () => {
	const retained = constraintMigration.FOREIGN_KEYS.map(([, table]) => table);
	assert.ok(retained.includes('exam_questions'));
	assert.ok(retained.includes('exam_submissions'));
	assert.ok(retained.includes('exam_submission_results'));
	const phaseA = require('fs').readFileSync(require.resolve('../../src/database/migrations/20261201000000-redesign-exam-question-sets-and-answer-keys'), 'utf8');
	assert.match(phaseA, /exam_legacy_parent_mappings/);
	assert.match(phaseA, /CREATE TABLE IF NOT EXISTS exam_legacy_parent_mappings/);
	assert.doesNotMatch(phaseA, /DROP TABLE|TRUNCATE|DELETE FROM/);
});

test('source correct-answer data is retained through verification and is only dropped in the final phase', () => {
	const backfillSource = require('fs').readFileSync(require.resolve('../../src/database/migrations/20261203000000-backfill-exam-question-sets-and-keys'), 'utf8');
	const finalSource = require('fs').readFileSync(require.resolve('../../src/database/migrations/20261205000000-finalize-exam-and-resource-design'), 'utf8');
	assert.match(backfillSource, /o\.is_correct = TRUE/);
	assert.match(backfillSource, /exactly one correct option/);
	assert.match(finalSource, /verifyExamData\(queryInterface\)/);
	assert.match(finalSource, /DROP COLUMN IF EXISTS is_correct/);
	assert.match(finalSource, /legacy_category/);
	assert.match(finalSource, /category IN \('PARTICIPANT_MANUAL','POWERPOINT_PRESENTATION','FACILITATOR_GUIDE'\)/);
});

