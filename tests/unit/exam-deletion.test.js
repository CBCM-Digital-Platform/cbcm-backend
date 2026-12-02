process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sequelize } = require('../../src/models');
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
