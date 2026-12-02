process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const repository = require('../../src/repositories/exams.repository');
const models = require('../../src/models');
const service = require('../../src/services/exam-answer-key.service');

const stageSet = () => ({
	id: 20,
	stage: 'POST_TEST',
	version: 2,
	exam: { id: 3, cycle_id: 4, thematic_area_id: 5 },
	questions: [
		{ id: 31, question_text: 'Q1', marks: 2, order_number: 1, options: [{ id: 41, option_label: 'A', option_text: 'yes' }, { id: 42, option_label: 'B', option_text: 'no' }] },
		{ id: 32, question_text: 'Q2', marks: 1, order_number: 2, options: [{ id: 43, option_label: 'A', option_text: 'yes' }, { id: 44, option_label: 'B', option_text: 'no' }] },
	],
});

test('Answer Key is stage-specific, scope-checked, and denies mentees', async () => {
	const original = repository.findQuestionSetForAnswerKey;
	const mentorLookup = repository.findMentorExamAssignment;
	repository.findQuestionSetForAnswerKey = async ({ stage }) => ({ ...stageSet(), stage });
	repository.findMentorExamAssignment = async (scope) => {
		assert.deepEqual(scope, { mentorId: 6, cycleId: 4, thematicAreaId: 5 });
		return { id: 8 };
	};
	try {
		const result = await service.getAnswerKey({ examId: 3, stage: 'post_test', actor: { id: 6, role: 'mentor' } });
		assert.equal(result.stage, 'POST_TEST');
		assert.equal(result.questions.length, 2);
		await assert.rejects(() => service.getAnswerKey({ examId: 3, stage: 'POST_TEST', actor: { id: 7, role: 'mentee' } }), { code: 'FORBIDDEN' });
	} finally {
		repository.findQuestionSetForAnswerKey = original;
		repository.findMentorExamAssignment = mentorLookup;
	}
});

test('Answer Key update requires exactly one valid correct option per question and persists atomically', async () => {
	const originalFind = repository.findQuestionSetForAnswerKey;
	const originalReplace = repository.replaceAnswerKeys;
	const originalTransaction = models.sequelize.transaction;
	let persisted;
	repository.findQuestionSetForAnswerKey = async ({ stage }) => ({ ...stageSet(), stage });
	repository.replaceAnswerKeys = async (_setId, rows, transaction) => { persisted = { rows, transaction }; };
	models.sequelize.transaction = async (callback) => callback({ id: 'transaction' });
	try {
		await assert.rejects(() => service.updateAnswerKey({ examId: 3, stage: 'POST_TEST', actor: { id: 1, role: 'admin' }, answers: [{ questionId: 31, correctOptionId: 41 }] }), { code: 'VALIDATION_ERROR' });
		await assert.rejects(() => service.updateAnswerKey({ examId: 3, stage: 'POST_TEST', actor: { id: 1, role: 'admin' }, answers: [{ questionId: 31, correctOptionId: 44 }, { questionId: 32, correctOptionId: 43 }] }), { code: 'VALIDATION_ERROR' });
		const result = await service.updateAnswerKey({ examId: 3, stage: 'POST_TEST', actor: { id: 1, role: 'admin' }, answers: [{ questionId: 31, correctOptionId: 42 }, { questionId: 32, correctOptionId: 44 }] });
		assert.equal(persisted.rows[0].question_set_id, 20);
		assert.equal(persisted.rows[0].correct_option_id, 42);
		assert.equal(persisted.transaction.id, 'transaction');
		assert.equal(result.questions.length, 2);
	} finally {
		repository.findQuestionSetForAnswerKey = originalFind;
		repository.replaceAnswerKeys = originalReplace;
		models.sequelize.transaction = originalTransaction;
	}
});
process.env.NODE_ENV = 'test';

