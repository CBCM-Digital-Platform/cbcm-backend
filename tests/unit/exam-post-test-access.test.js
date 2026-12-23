process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const repository = require('../../src/repositories/exams.repository');
const progressService = require('../../src/services/learning-resource-progress.service');
const service = require('../../src/services/exam-post-test-access.service');
const notificationService = require('../../src/services/notifications.service');
const { toPostTestAccessStatus } = require('../../src/dtos/response/exam-post-test-access.response.dto');

const mentor = { id: 6, role: 'mentor' };
const exam = { id: 12, cycle_id: 3, thematic_area_id: 2 };
const mentee = { id: 7, role: 'mentee', facility_id: 5 };

function setup({
	preTest = { id: 30 },
	postTestSet = { is_published: true, is_authorized: true },
	grant = null,
	moduleProgress = {
		totalRequiredResources: 1,
		completedRequiredResources: 1,
		incompleteRequiredResources: 0,
		completionPercentage: 100,
		status: 'completed',
		resources: [{ id: 201, title: 'Required learning resource', completed: true }],
	},
	confirmation = { status: 'completed' },
	menteeAssignment = { id: 90 },
	mentorAssignment = { id: 80 },
	postTestResults = [],
} = {}) {
	const originals = {
		userFindByPk: models.User.findByPk,
		cycleFacilityFindOne: models.CycleFacility.findOne,
		cycleAreaFindOne: models.CycleThematicArea.findOne,
		moduleFindAll: models.LearningModule.findAll,
		moduleProgressFindOne: models.LearningModuleProgress.findOne,
		getProgress: progressService.getProgress,
		transaction: models.sequelize.transaction,
		findExamById: repository.findExamById,
		findMenteeExamAssignment: repository.findMenteeExamAssignment,
		findMentorMenteeExamAssignment: repository.findMentorMenteeExamAssignment,
		findSubmission: repository.findSubmission,
		findQuestionSetForPublication: repository.findQuestionSetForPublication,
		findPostTestAccessGrant: repository.findPostTestAccessGrant,
		findMenteeSubmissionResults: repository.findMenteeSubmissionResults,
		createPostTestAccessGrant: repository.createPostTestAccessGrant,
		publishEventSafely: notificationService.publishEventSafely,
	};
	const captured = { menteeScope: null, mentorScope: null, createGrant: null, notificationCalls: [], committed: false, progressCalls: [], postTestResultQuery: null };
	models.User.findByPk = async () => mentee;
	models.CycleFacility.findOne = async () => ({ id: 1 });
	models.CycleThematicArea.findOne = async () => ({ id: 1 });
	models.LearningModule.findAll = async () => [{ id: 20, title: 'Required module', thematic_area_id: 2 }];
	models.LearningModuleProgress.findOne = async () => confirmation;
	progressService.getProgress = async (query) => {
		captured.progressCalls.push(query);
		return moduleProgress;
	};
	models.sequelize.transaction = async (callback) => {
		const result = await callback({ id: 'tx' });
		captured.committed = true;
		return result;
	};
	repository.findExamById = async () => exam;
	repository.findMenteeExamAssignment = async (scope) => { captured.menteeScope = scope; return menteeAssignment; };
	repository.findMentorMenteeExamAssignment = async (scope) => { captured.mentorScope = scope; return mentorAssignment; };
	repository.findSubmission = async () => preTest;
	repository.findQuestionSetForPublication = async () => postTestSet;
	repository.findPostTestAccessGrant = async () => grant;
	repository.findMenteeSubmissionResults = async (query) => {
		captured.postTestResultQuery = query;
		return postTestResults;
	};
	repository.createPostTestAccessGrant = async (data, transaction) => {
		captured.createGrant = { data, transaction };
		return { id: 44, ...data };
	};
	notificationService.publishEventSafely = async (event) => {
		assert.equal(captured.committed, true);
		captured.notificationCalls.push(event);
		return [];
	};
	return {
		captured,
		restore() {
			models.User.findByPk = originals.userFindByPk;
			models.CycleFacility.findOne = originals.cycleFacilityFindOne;
			models.CycleThematicArea.findOne = originals.cycleAreaFindOne;
			models.LearningModule.findAll = originals.moduleFindAll;
			models.LearningModuleProgress.findOne = originals.moduleProgressFindOne;
			progressService.getProgress = originals.getProgress;
			models.sequelize.transaction = originals.transaction;
			repository.findExamById = originals.findExamById;
			repository.findMenteeExamAssignment = originals.findMenteeExamAssignment;
			repository.findMentorMenteeExamAssignment = originals.findMentorMenteeExamAssignment;
			repository.findSubmission = originals.findSubmission;
			repository.findQuestionSetForPublication = originals.findQuestionSetForPublication;
			repository.findPostTestAccessGrant = originals.findPostTestAccessGrant;
			repository.findMenteeSubmissionResults = originals.findMenteeSubmissionResults;
			repository.createPostTestAccessGrant = originals.createPostTestAccessGrant;
			notificationService.publishEventSafely = originals.publishEventSafely;
		},
	};
}

test('mentor can inspect only scoped module completion and POST_TEST readiness', async () => {
	const state = setup();
	try {
		const result = await service.getPostTestAccessStatus({ examId: 12, menteeId: 7, actor: mentor });
		assert.equal(result.eligibleToGrant, true);
		assert.equal(result.preTestSubmitted, true);
		assert.equal(result.postTestSubmitted, false);
		assert.equal(result.postTestScore, null);
		assert.equal(result.requiredModules.complete, true);
		assert.equal(result.requiredModules.modules[0].confirmed, true);
		assert.equal(result.requiredModules.modules[0].completionPercentage, 100);
		assert.equal(result.requiredModules.modules[0].requiredResourceCount, 1);
		assert.equal(result.requiredModules.modules[0].completedRequiredResources, 1);
		assert.equal(result.requiredModules.modules[0].readyForPostTest, true);
		assert.deepEqual(result.requiredModules.modules[0].resources, [{
			resourceId: 201,
			title: 'Required learning resource',
			completed: true,
		}]);
		assert.equal(result.postTestPublished, true);
		assert.deepEqual(state.captured.mentorScope, {
			mentorId: 6,
			menteeId: 7,
			cycleId: 3,
			thematicAreaId: 2,
			facilityId: 5,
		});
		assert.equal(Object.hasOwn(result, 'questions'), false);
		assert.equal(Object.hasOwn(result, 'answerKey'), false);

		const response = toPostTestAccessStatus(result);
		assert.equal(response.preTestSubmitted, true);
		assert.equal(response.postTestSubmitted, false);
		assert.equal(response.postTestScore, null);
		assert.deepEqual(response.requiredModules.modules[0].resources, [{
			resourceId: 201,
			title: 'Required learning resource',
			completed: true,
		}]);
		assert.equal(Object.hasOwn(response, 'questions'), false);
		assert.equal(Object.hasOwn(response, 'answerKey'), false);
	} finally { state.restore(); }
});

test('reports only a finalized POST_TEST result and preserves PRE_TEST status', async () => {
	const state = setup({
		postTestResults: [
			{ stage: 'PRE_TEST', earned_marks: 7, total_marks: 10, percentage: 70 },
			{ stage: 'POST_TEST', earned_marks: 18, total_marks: 20, percentage: 90 },
		],
	});
	try {
		const result = await service.getPostTestAccessStatus({ examId: 12, menteeId: 7, actor: mentor });
		assert.equal(result.preTestSubmitted, true);
		assert.equal(result.postTestSubmitted, true);
		assert.deepEqual(result.postTestScore, { earnedMarks: 18, totalMarks: 20, percentage: 90 });
		assert.deepEqual(state.captured.postTestResultQuery, { examId: 12, menteeId: 7 });

		const response = toPostTestAccessStatus(result);
		assert.deepEqual(response.postTestScore, { earnedMarks: 18, totalMarks: 20, percentage: 90 });
	} finally { state.restore(); }
});

test('assigned mentor can retrieve POST_TEST access status and unassigned mentor cannot', async () => {
	const assigned = setup();
	try {
		const result = await service.getPostTestAccessStatus({ examId: 12, menteeId: 7, actor: mentor });
		assert.equal(result.menteeId, 7);
	} finally { assigned.restore(); }

	const unassigned = setup({ mentorAssignment: null });
	try {
		await assert.rejects(
			() => service.getPostTestAccessStatus({ examId: 12, menteeId: 7, actor: mentor }),
			{ code: 'EXAM_ACCESS_DENIED', statusCode: 403 },
		);
		assert.equal(unassigned.captured.postTestResultQuery, null);
	} finally { unassigned.restore(); }
});

test('only the assigned mentor can grant after PRE_TEST, confirmed module completion, and admin publication', async () => {
	const state = setup();
	try {
		const result = await service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor });
		assert.deepEqual(result, {
			examId: 12,
			menteeId: 7,
			facilityId: 5,
			mentorId: 6,
			cycleId: 3,
			thematicAreaId: 2,
			grantedAt: state.captured.createGrant.data.granted_at,
		});
		assert.deepEqual(state.captured.createGrant.data, {
			exam_id: 12,
			mentee_id: 7,
			mentor_id: 6,
			facility_id: 5,
			cycle_id: 3,
			thematic_area_id: 2,
			granted_at: state.captured.createGrant.data.granted_at,
		});
		assert.equal(state.captured.createGrant.transaction.id, 'tx');
		assert.equal(state.captured.notificationCalls.length, 1);
		assert.deepEqual(state.captured.notificationCalls[0].userIds, [7]);
		assert.deepEqual(state.captured.notificationCalls[0].roles, []);
		assert.equal(state.captured.notificationCalls[0].eventType, 'exam.post_test_authorized');
		assert.equal(state.captured.notificationCalls[0].referenceType, 'exam_post_test_access_grant');
		assert.equal(state.captured.notificationCalls[0].referenceId, 44);
		assert.equal(state.captured.notificationCalls[0].eventKey, 'exam-post-test-access-grant:44:authorized');
	} finally { state.restore(); }
});

test('does not grant before PRE_TEST, module confirmation, or POST_TEST authorization', async () => {
	for (const options of [
		{ preTest: null },
		{
			moduleProgress: {
				totalRequiredResources: 2,
				completedRequiredResources: 1,
				incompleteRequiredResources: 1,
				completionPercentage: 50,
				status: 'in_progress',
				resources: [{ id: 201, title: 'Required learning resource', completed: false }],
			},
			confirmation: null,
		},
		{ moduleProgress: { totalRequiredResources: 1, completedRequiredResources: 1, incompleteRequiredResources: 0, completionPercentage: 100, status: 'completed' }, confirmation: null },
		{ postTestSet: { is_published: true, is_authorized: false } },
	]) {
		const state = setup(options);
		try {
			await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor }), {
				code: 'POST_TEST_ACCESS_REQUIREMENTS_NOT_MET',
				statusCode: 409,
			});
			assert.equal(state.captured.createGrant, null);
		} finally { state.restore(); }
	}
});

test('rejects unassigned mentors, out-of-scope mentees, and non-mentor grant attempts', async () => {
	const unassigned = setup({ mentorAssignment: null });
	try {
		await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor }), { code: 'EXAM_ACCESS_DENIED', statusCode: 403 });
	} finally { unassigned.restore(); }

	const outsideScope = setup({ menteeAssignment: null });
	try {
		await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor }), { code: 'EXAM_ACCESS_DENIED', statusCode: 403 });
		assert.equal(outsideScope.captured.createGrant, null);
	} finally { outsideScope.restore(); }

	const menteeDenied = setup();
	try {
		await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: { id: 7, role: 'mentee' } }), { code: 'FORBIDDEN', statusCode: 403 });
		assert.equal(menteeDenied.captured.createGrant, null);
	} finally { menteeDenied.restore(); }
});

test('duplicate access grants are rejected and concurrent uniqueness conflicts map safely', async () => {
	const duplicate = setup({ grant: { id: 10, mentor_id: 6 } });
	try {
		await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor }), {
			code: 'POST_TEST_ACCESS_ALREADY_GRANTED',
			statusCode: 409,
		});
	} finally { duplicate.restore(); }

	const concurrent = setup();
	repository.createPostTestAccessGrant = async () => {
		const error = new Error('unique constraint');
		error.name = 'SequelizeUniqueConstraintError';
		throw error;
	};
	try {
		await assert.rejects(() => service.grantPostTestAccess({ examId: 12, menteeId: 7, actor: mentor }), {
			code: 'POST_TEST_ACCESS_ALREADY_GRANTED',
			statusCode: 409,
		});
	} finally { concurrent.restore(); }
});
