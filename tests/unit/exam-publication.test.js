process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const repository = require('../../src/repositories/exams.repository');
const service = require('../../src/services/exam-publication.service');
const controller = require('../../src/controllers/exams.controller');
const requireRole = require('../../src/middlewares/auth/require-role.middleware');
const notificationService = require('../../src/services/notifications.service');

function setup(exam = {
	id: 12,
	title: 'Family Planning Post-Test',
	cycle_id: 1,
	thematic_area_id: 7,
}) {
	const originals = {
		findExamById: repository.findExamById,
		findQuestionSetForPublication: repository.findQuestionSetForPublication,
		updateQuestionSetStatus: repository.updateQuestionSetStatus,
	};
	let update;
	repository.findExamById = async () => exam;
	repository.findQuestionSetForPublication = async ({ stage }) => ({ id: 3, stage, version: 2, duration_minutes: 45, is_published: false, is_authorized: false });
	repository.updateQuestionSetStatus = async (_id, values) => { update = values; return [1]; };
	return { originals, getUpdate: () => update };
}

test('publishes an Exam without changing authorization state', async () => {
	const state = setup();
	try {
		const result = await service.publishExam({ examId: 12, stage: 'POST_TEST', actor: { id: 4 } });
		assert.equal(state.getUpdate().is_published, true);
		assert.equal(state.getUpdate().updated_by, 4);
		assert.equal(result.isPublished, true);
		assert.equal(result.isAuthorized, false);
	} finally { Object.assign(repository, state.originals); }
});

test('authorizes an Exam without changing publication state', async () => {
	const state = setup();
	const originalPublish = notificationService.publishEventSafely;
	const notificationCalls = [];
	notificationService.publishEventSafely = async (event) => {
		notificationCalls.push(event);
		return [];
	};
	try {
		const result = await service.authorizeExam({ examId: 12, stage: 'PRE_TEST', actor: { id: 4 } });
		assert.equal(state.getUpdate().is_authorized, true);
		assert.equal(state.getUpdate().updated_by, 4);
		assert.equal(result.isPublished, false);
		assert.equal(result.isAuthorized, true);
		assert.equal(notificationCalls.length, 0, 'question-set authorization must not notify a mentee as if access were granted');
	} finally {
		notificationService.publishEventSafely = originalPublish;
		Object.assign(repository, state.originals);
	}
});

test('publication controllers pass stage from the query string', async () => {
	const originals = {
		publishExam: service.publishExam,
		authorizeExam: service.authorizeExam,
	};
	const calls = [];
	service.publishExam = async (args) => { calls.push(['publish', args]); return { stage: args.stage }; };
	service.authorizeExam = async (args) => { calls.push(['authorize', args]); return { stage: args.stage }; };

	const res = {
		statusCode: null,
		status(code) { this.statusCode = code; return this; },
		json(body) { this.body = body; return this; },
	};

	try {
		await controller.publish({
			params: { examId: 12 },
			query: { stage: 'POST_TEST' },
			body: { stage: 'PRE_TEST' },
			user: { id: 4 },
		}, res);
		await controller.authorize({
			params: { examId: 12 },
			query: { stage: 'PRE_TEST' },
			body: { stage: 'POST_TEST' },
			user: { id: 4 },
		}, res);

		assert.deepEqual(calls, [
			['publish', { examId: 12, stage: 'POST_TEST', actor: { id: 4 } }],
			['authorize', { examId: 12, stage: 'PRE_TEST', actor: { id: 4 } }],
		]);
	} finally {
		service.publishExam = originals.publishExam;
		service.authorizeExam = originals.authorizeExam;
	}
});

test('returns EXAM_NOT_FOUND for a missing Exam', async () => {
	const state = setup(null);
	try {
		await assert.rejects(() => service.publishExam({ examId: 999, stage: 'PRE_TEST', actor: { id: 4 } }), { code: 'EXAM_NOT_FOUND' });
	} finally { Object.assign(repository, state.originals); }
});

test('publication actions are restricted to the system admin role', () => {
	const middleware = requireRole('admin');
	const next = (error) => error;
	assert.equal(middleware({ user: { role: 'admin' } }, {}, next), undefined);
	assert.equal(middleware({ user: { role: 'mentor' } }, {}, next).code, 'FORBIDDEN');
});
