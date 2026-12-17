process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Op } = require('sequelize');
const AppError = require('../../src/errors/app-error');
const models = require('../../src/models');
const examsRepository = require('../../src/repositories/exams.repository');
const attemptsRepository = require('../../src/repositories/exam-attempts.repository');
const eligibilityService = require('../../src/services/exam-eligibility.service');
const resourceProgressService = require('../../src/services/learning-resource-progress.service');
const { getAvailableExams } = require('../../src/services/exam-discovery.service');
const examsRouter = require('../../src/routes/exams.routes');

const actor = { id: 7, role: 'mentee', facility_id: 5 };
const exam = {
	id: 12,
	title: 'Family Planning Knowledge Exam',
	description: 'Knowledge assessment for the current cycle.',
	cycle_id: 3,
	thematic_area_id: 2,
	cycle: { id: 3, name: '2026 Cycle', status: 'ACTIVE' },
	thematicArea: { id: 2, code: 'FP', name: 'Family Planning' },
	questionSets: [
		{ stage: 'PRE_TEST', version: 1, total_questions: 20, total_marks: 20, duration_minutes: 45, is_published: true, is_authorized: true },
		{ stage: 'POST_TEST', version: 1, total_questions: 20, total_marks: 20, duration_minutes: 45, is_published: true, is_authorized: true },
	],
};

function setup({ exams = [exam], ready = false, submitted = [], activeAttempts = {}, invalidScopeIds = [] } = {}) {
	const originals = {
		findExamsForMentee: examsRepository.findExamsForMentee,
		findSubmission: attemptsRepository.findSubmission,
		findActiveAttempt: attemptsRepository.findActiveAttempt,
		assertMenteeExamScope: eligibilityService.assertMenteeExamScope,
		getPostTestReadiness: eligibilityService.getPostTestReadiness,
	};
	const captured = { menteeQuery: null, scopes: [], readinessCalls: [] };
	examsRepository.findExamsForMentee = async (query) => {
		captured.menteeQuery = query;
		return exams;
	};
	attemptsRepository.findSubmission = async ({ examId, stage }) => (
		submitted.includes(`${examId}:${stage}`) ? { id: 99 } : null
	);
	attemptsRepository.findActiveAttempt = async ({ examId, stage }) => activeAttempts[`${examId}:${stage}`] || null;
	eligibilityService.assertMenteeExamScope = async ({ actor: scopeActor, exam: scopeExam }) => {
		captured.scopes.push({ actorId: scopeActor.id, examId: scopeExam.id });
		if (invalidScopeIds.includes(scopeExam.id)) {
			throw new AppError('You are not assigned to a valid examination cycle and thematic area.', 403, 'EXAM_ACCESS_DENIED');
		}
	};
	eligibilityService.getPostTestReadiness = async ({ exam: readinessExam }) => {
		captured.readinessCalls.push(readinessExam.id);
		return { eligible: ready };
	};

	return {
		captured,
		restore() {
			examsRepository.findExamsForMentee = originals.findExamsForMentee;
			attemptsRepository.findSubmission = originals.findSubmission;
			attemptsRepository.findActiveAttempt = originals.findActiveAttempt;
			eligibilityService.assertMenteeExamScope = originals.assertMenteeExamScope;
			eligibilityService.getPostTestReadiness = originals.getPostTestReadiness;
		},
	};
}

test('discovers the assigned mentee PRE_TEST without exposing question content', async () => {
	const state = setup();
	try {
		const result = await getAvailableExams(actor);
		assert.deepEqual(state.captured.menteeQuery, { menteeId: 7, facilityId: 5 });
		assert.deepEqual(result[0].stages, [{
			stage: 'PRE_TEST',
			version: 1,
			totalQuestions: 20,
			totalMarks: 20,
			durationMinutes: 45,
		}]);
		assert.equal('questions' in result[0], false);
		assert.equal('answerKeys' in result[0], false);
		assert.deepEqual(state.captured.readinessCalls, [12]);
	} finally { state.restore(); }
});

test('discovers POST_TEST only when existing readiness rules report eligible', async () => {
	const state = setup({ ready: true });
	try {
		const result = await getAvailableExams(actor);
		assert.deepEqual(result[0].stages.map(({ stage }) => stage), ['PRE_TEST', 'POST_TEST']);
	} finally { state.restore(); }
});

test('PRE_TEST is available before learning completion while POST_TEST follows full readiness', async () => {
	const module = { id: 20, title: 'Family Planning', thematic_area_id: 2 };
	const state = {
		preTestSubmitted: false,
		progress: { totalRequiredResources: 2, incompleteRequiredResources: 1, completionPercentage: 50, status: 'in_progress' },
		confirmed: false,
		postTestSet: { is_published: true, is_authorized: true },
		accessGrant: true,
	};
	const originals = {
		findExamsForMentee: examsRepository.findExamsForMentee,
		findSubmission: attemptsRepository.findSubmission,
		findActiveAttempt: attemptsRepository.findActiveAttempt,
		findMenteeSubmission: examsRepository.findSubmission,
		findQuestionSetForPublication: examsRepository.findQuestionSetForPublication,
		findPostTestAccessGrant: examsRepository.findPostTestAccessGrant,
		assertMenteeExamScope: eligibilityService.assertMenteeExamScope,
		moduleFindAll: models.LearningModule.findAll,
		moduleProgressFindOne: models.LearningModuleProgress.findOne,
		getProgress: resourceProgressService.getProgress,
	};

	examsRepository.findExamsForMentee = async () => [exam];
	examsRepository.findSubmission = async ({ stage }) => (
		stage === 'PRE_TEST' && state.preTestSubmitted ? { id: 44 } : null
	);
	examsRepository.findQuestionSetForPublication = async () => state.postTestSet;
	examsRepository.findPostTestAccessGrant = async () => (state.accessGrant ? { id: 2 } : null);
	attemptsRepository.findSubmission = async () => null;
	attemptsRepository.findActiveAttempt = async () => null;
	eligibilityService.assertMenteeExamScope = async () => {};
	models.LearningModule.findAll = async () => [module];
	models.LearningModuleProgress.findOne = async () => (state.confirmed ? { status: 'completed' } : null);
	resourceProgressService.getProgress = async () => state.progress;

	try {
		const partial = await getAvailableExams(actor);
		assert.deepEqual(partial[0].stages.map(({ stage }) => stage), ['PRE_TEST']);

		state.progress = { totalRequiredResources: 2, incompleteRequiredResources: 0, completionPercentage: 100, status: 'completed' };
		const preTestNotSubmitted = await getAvailableExams(actor);
		assert.deepEqual(preTestNotSubmitted[0].stages.map(({ stage }) => stage), ['PRE_TEST']);

		state.preTestSubmitted = true;
		const unconfirmed = await getAvailableExams(actor);
		assert.deepEqual(unconfirmed[0].stages.map(({ stage }) => stage), ['PRE_TEST']);

		state.confirmed = true;
		state.postTestSet = { is_published: true, is_authorized: false };
		const unauthorized = await getAvailableExams(actor);
		assert.deepEqual(unauthorized[0].stages.map(({ stage }) => stage), ['PRE_TEST']);

		state.postTestSet = { is_published: true, is_authorized: true };
		state.accessGrant = false;
		const ungranted = await getAvailableExams(actor);
		assert.deepEqual(ungranted[0].stages.map(({ stage }) => stage), ['PRE_TEST']);

		state.accessGrant = true;
		const authorized = await getAvailableExams(actor);
		assert.deepEqual(authorized[0].stages.map(({ stage }) => stage), ['PRE_TEST', 'POST_TEST']);
	} finally {
		examsRepository.findExamsForMentee = originals.findExamsForMentee;
		attemptsRepository.findSubmission = originals.findSubmission;
		attemptsRepository.findActiveAttempt = originals.findActiveAttempt;
		examsRepository.findSubmission = originals.findMenteeSubmission;
		examsRepository.findQuestionSetForPublication = originals.findQuestionSetForPublication;
		examsRepository.findPostTestAccessGrant = originals.findPostTestAccessGrant;
		eligibilityService.assertMenteeExamScope = originals.assertMenteeExamScope;
		models.LearningModule.findAll = originals.moduleFindAll;
		models.LearningModuleProgress.findOne = originals.moduleProgressFindOne;
		resourceProgressService.getProgress = originals.getProgress;
	}
});

test('keeps submitted exam IDs addressable without advertising submitted stages as available', async () => {
	const otherExam = { ...exam, id: 13, questionSets: exam.questionSets };
	const state = setup({
		exams: [exam, otherExam],
		submitted: ['12:PRE_TEST', '12:POST_TEST'],
		invalidScopeIds: [13],
	});
	try {
		const result = await getAvailableExams(actor);
		assert.equal(result.length, 1);
		assert.equal(result[0].id, 12);
		assert.deepEqual(result[0].stages, []);
		assert.deepEqual(result[0].submittedStages, ['PRE_TEST', 'POST_TEST']);
		assert.deepEqual(state.captured.scopes, [{ actorId: 7, examId: 12 }, { actorId: 7, examId: 13 }]);
	} finally { state.restore(); }
});

test('resumes an unexpired attempt without requiring the question set to remain published', async () => {
	const state = setup({
		exams: [{ ...exam, questionSets: [] }],
		activeAttempts: {
			'12:PRE_TEST': {
				deadline_at: new Date(Date.now() + 60_000),
				question_set_version: 2,
				duration_minutes: 45,
			},
		},
	});
	try {
		const result = await getAvailableExams(actor);
		assert.deepEqual(result[0].stages, [{
			stage: 'PRE_TEST',
			version: 2,
			totalQuestions: null,
			totalMarks: null,
			durationMinutes: 45,
			activeAttempt: true,
		}]);
	} finally { state.restore(); }
});

test('does not advertise an expired active attempt as startable', async () => {
	const state = setup({
		activeAttempts: {
			'12:PRE_TEST': {
				deadline_at: new Date(Date.now() - 60_000),
				question_set_version: 1,
				duration_minutes: 45,
			},
		},
	});
	try {
		const result = await getAvailableExams(actor);
		assert.deepEqual(result, []);
		assert.deepEqual(state.captured.readinessCalls, [12]);
	} finally { state.restore(); }
});

test('rejects callers that are not authenticated mentees with a facility', async () => {
	const state = setup();
	try {
		await assert.rejects(() => getAvailableExams({ ...actor, role: 'mentor' }), { code: 'FORBIDDEN', statusCode: 403 });
		await assert.rejects(() => getAvailableExams({ ...actor, facility_id: null }), { code: 'FORBIDDEN', statusCode: 403 });
		assert.equal(state.captured.menteeQuery, null);
	} finally { state.restore(); }
});

test('repository discovery query is constrained by the authenticated mentee facility and active assignment scopes', async () => {
	const originalAssignmentFindAll = models.Assignment.findAll;
	const originalExamFindAll = models.Exam.findAll;
	let assignmentQuery;
	let examQuery;
	models.Assignment.findAll = async (query) => {
		assignmentQuery = query;
		return [{ cycle_id: 3, thematic_area_id: 2 }];
	};
	models.Exam.findAll = async (query) => {
		examQuery = query;
		return [];
	};
	try {
		await examsRepository.findExamsForMentee({ menteeId: 7, facilityId: 5 });
		assert.deepEqual(assignmentQuery.where, {
			mentee_id: 7,
			facility_id: 5,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
			cycle_id: { [Op.ne]: null },
			thematic_area_id: { [Op.ne]: null },
		});
		assert.deepEqual(examQuery.where[Op.or], [{ cycle_id: 3, thematic_area_id: 2 }]);
	} finally {
		models.Assignment.findAll = originalAssignmentFindAll;
		models.Exam.findAll = originalExamFindAll;
	}
});

test('available-exam route is mentee-only while the existing exam list roles remain unchanged', () => {
	function authorize(path, role) {
		const route = examsRouter.stack.find((layer) => layer.route
			&& layer.route.path === path
			&& layer.route.methods.get);
		assert.ok(route, `GET ${path} should be registered`);
		let nextError;
		route.route.stack[0].handle({ user: { id: 7, role } }, {}, (error) => { nextError = error; });
		return nextError;
	}

	assert.equal(authorize('/available', 'mentee'), undefined);
	for (const role of ['admin', 'mentor', 'facility_admin']) {
		assert.equal(authorize('/available', role).code, 'FORBIDDEN');
	}
	assert.equal(authorize('/', 'admin'), undefined);
	assert.equal(authorize('/', 'mentor'), undefined);
	assert.equal(authorize('/', 'facility_admin').code, 'FORBIDDEN');
});
