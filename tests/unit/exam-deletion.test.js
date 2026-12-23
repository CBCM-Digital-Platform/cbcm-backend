process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const { sequelize } = models;
const repository = require('../../src/repositories/exams.repository');
const service = require('../../src/services/exam-management.service');

function stub({ state = { exam: { id: 12 }, submissionCount: 0, resultCount: 0, attemptCount: 0, legacyResultCount: 0 } } = {}) {
	const originals = {
		transaction: sequelize.transaction,
		findExamDeletionState: repository.findExamDeletionState,
		deleteExamTree: repository.deleteExamTree,
	};
	let deletedExamId;
	sequelize.transaction = async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } });
	repository.findExamDeletionState = async () => state;
	repository.deleteExamTree = async (examId) => { deletedExamId = examId; return 1; };
	return {
		getDeletedExamId: () => deletedExamId,
		restore: () => {
			sequelize.transaction = originals.transaction;
			repository.findExamDeletionState = originals.findExamDeletionState;
			repository.deleteExamTree = originals.deleteExamTree;
		},
	};
}

test('admin can delete a published Exam that has no submission history', async () => {
	const state = stub();
	try {
		const result = await service.deleteExam(12, { id: 1, role: 'admin' });
		assert.deepEqual(result, { examId: 12, deleted: true });
		assert.equal(state.getDeletedExamId(), 12);
	} finally { state.restore(); }
});

test('Exam deletion is restricted to system administrators', async () => {
	await assert.rejects(() => service.deleteExam(12, { id: 2, role: 'facility_admin' }), { code: 'FORBIDDEN' });
});

test('Exam with submission or legacy result history is retained', async () => {
	for (const history of [
		{ submissionCount: 1 },
		{ resultCount: 1 },
		{ attemptCount: 1 },
		{ legacyResultCount: 1 },
	]) {
		const state = stub({ state: { exam: { id: 12 }, submissionCount: 0, resultCount: 0, attemptCount: 0, legacyResultCount: 0, ...history } });
		try {
			await assert.rejects(() => service.deleteExam(12, { id: 1, role: 'admin' }), { code: 'EXAM_HAS_SUBMISSIONS' });
			assert.equal(state.getDeletedExamId(), undefined);
		} finally { state.restore(); }
	}
});

test('missing Exam returns EXAM_NOT_FOUND', async () => {
	const state = stub({ state: null });
	try {
		await assert.rejects(() => service.deleteExam(999, { id: 1, role: 'admin' }), { code: 'EXAM_NOT_FOUND' });
		assert.equal(state.getDeletedExamId(), undefined);
	} finally { state.restore(); }
});

test('deleteExamTree removes exam_question_index rows before deleting the exam tree', async () => {
	await sequelize.sync({ force: false });
	const suffix = Date.now();
	const area = await models.ThematicArea.create({ code: `T${suffix}`, name: 'Deletion Test Area' });
	const cycle = await models.MentorshipCycle.create({ name: `Deletion Test Cycle ${suffix}` });
	const exam = await models.Exam.create({
		title: `Deletion Test Exam ${suffix}`,
		thematic_area_id: area.id,
		cycle_id: cycle.id,
	});
	const questionSet = await models.ExamQuestionSet.create({
		exam_id: exam.id,
		stage: 'PRE_TEST',
		version: 1,
		total_questions: 1,
		total_marks: 1,
	});
	const question = await models.ExamQuestion.create({
		exam_id: exam.id,
		question_set_id: questionSet.id,
		question_text: 'Indexed exam question for deletion test.',
		order_number: 1,
	});
	const indexRow = await models.ExamQuestionIndex.create({
		question_id: question.id,
		question_set_id: questionSet.id,
		exam_id: exam.id,
		stage: 'PRE_TEST',
		question_text: question.question_text,
	});

	await sequelize.transaction(async (transaction) => {
		await repository.deleteExamTree(exam.id, transaction);
	});

	assert.equal(await models.ExamQuestionIndex.count({ where: { id: indexRow.id } }), 0);
	assert.equal(await models.Exam.count({ where: { id: exam.id } }), 0);
	assert.equal(await models.ExamQuestionSet.count({ where: { id: questionSet.id } }), 0);
	await area.destroy().catch(() => {});
	await cycle.destroy().catch(() => {});
});
