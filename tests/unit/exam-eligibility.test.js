process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const examsRepository = require('../../src/repositories/exams.repository');
const resourceProgressService = require('../../src/services/learning-resource-progress.service');
const { assertExamEligibility } = require('../../src/services/exam-eligibility.service');

const actor = { id: 7, role: 'mentee', facility_id: 5 };
const exam = { id: 12, cycle_id: 3, thematic_area_id: 2 };

function setup({ assignment = { id: 90 }, validCycleFacility = true, validCycleArea = true, preTest = { id: 1 }, postTestSet = { is_published: true, is_authorized: true }, accessGrant = { id: 2 }, modules = [], progresses = {}, confirmations = {} } = {}) {
	const originals = {
		findMenteeExamAssignment: examsRepository.findMenteeExamAssignment,
		findSubmission: examsRepository.findSubmission,
		findQuestionSetForPublication: examsRepository.findQuestionSetForPublication,
		findPostTestAccessGrant: examsRepository.findPostTestAccessGrant,
		cycleFacilityFindOne: models.CycleFacility.findOne,
		cycleAreaFindOne: models.CycleThematicArea.findOne,
		moduleFindAll: models.LearningModule.findAll,
		moduleProgressFindOne: models.LearningModuleProgress.findOne,
		getProgress: resourceProgressService.getProgress,
	};
	const captured = { assignmentScope: null, preTestQuery: null, questionSetQuery: null, accessGrantQuery: null, moduleQuery: null, progressQueries: [], confirmationQueries: [] };
	examsRepository.findMenteeExamAssignment = async (scope) => { captured.assignmentScope = scope; return assignment; };
	examsRepository.findSubmission = async (query) => { captured.preTestQuery = query; return preTest; };
	examsRepository.findQuestionSetForPublication = async (query) => { captured.questionSetQuery = query; return postTestSet; };
	examsRepository.findPostTestAccessGrant = async (query) => { captured.accessGrantQuery = query; return accessGrant; };
	models.CycleFacility.findOne = async ({ where }) => validCycleFacility ? { ...where } : null;
	models.CycleThematicArea.findOne = async ({ where }) => validCycleArea ? { ...where } : null;
	models.LearningModule.findAll = async (query) => { captured.moduleQuery = query; return modules; };
	models.LearningModuleProgress.findOne = async ({ where }) => { captured.confirmationQueries.push(where); return confirmations[where.module_id] || null; };
	resourceProgressService.getProgress = async (query) => {
		captured.progressQueries.push(query);
		return progresses[query.module.id] || { totalRequiredResources: 0, incompleteRequiredResources: 0, completionPercentage: 0, status: 'not_started' };
	};
	return {
		captured,
		restore() {
			examsRepository.findMenteeExamAssignment = originals.findMenteeExamAssignment;
			examsRepository.findSubmission = originals.findSubmission;
			examsRepository.findQuestionSetForPublication = originals.findQuestionSetForPublication;
			examsRepository.findPostTestAccessGrant = originals.findPostTestAccessGrant;
			models.CycleFacility.findOne = originals.cycleFacilityFindOne;
			models.CycleThematicArea.findOne = originals.cycleAreaFindOne;
			models.LearningModule.findAll = originals.moduleFindAll;
			models.LearningModuleProgress.findOne = originals.moduleProgressFindOne;
			resourceProgressService.getProgress = originals.getProgress;
		},
	};
}

test('PRE_TEST requires active assignment and valid exam cycle scope but does not check module completion', async () => {
	const state = setup({ modules: [{ id: 20, thematic_area_id: 2 }] });
	try {
		await assertExamEligibility({ actor, exam, stage: 'PRE_TEST' });
		assert.deepEqual(state.captured.assignmentScope, { menteeId: 7, cycleId: 3, thematicAreaId: 2, facilityId: 5 });
		assert.equal(state.captured.moduleQuery, null);
		assert.equal(state.captured.accessGrantQuery, null);
	} finally { state.restore(); }
});

test('rejects mentees without active assignment or a valid cycle facility and thematic area scope', async () => {
	for (const options of [{ assignment: null }, { validCycleFacility: false }, { validCycleArea: false }]) {
		const state = setup(options);
		try { await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'PRE_TEST' }), { code: 'EXAM_ACCESS_DENIED' }); }
		finally { state.restore(); }
	}
});

test('POST_TEST requires a PRE_TEST submission for the same exam and mentee', async () => {
	const state = setup({ preTest: null });
	try {
		await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'POST_TEST' }), { code: 'PRETEST_REQUIRED', statusCode: 409 });
		assert.deepEqual(state.captured.preTestQuery, { examId: 12, menteeId: 7, stage: 'PRE_TEST' });
	} finally { state.restore(); }
});

test('POST_TEST requires every applicable published module to have completed and confirmed resources in this cycle', async () => {
	const modules = [{ id: 20, thematic_area_id: 2 }, { id: 21, thematic_area_id: 2 }];
	const state = setup({ modules, progresses: {
		20: { totalRequiredResources: 2, incompleteRequiredResources: 1, completionPercentage: 50, status: 'in_progress' },
	} });
	try {
		await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'POST_TEST' }), { code: 'REQUIRED_MODULES_INCOMPLETE', statusCode: 409 });
		assert.deepEqual(state.captured.moduleQuery.where, { thematic_area_id: 2, status: 'published', is_published: true, is_authorized: true });
		assert.deepEqual(state.captured.progressQueries[0], { menteeId: 7, module: modules[0], cycleId: 3, facilityId: 5, transaction: undefined });
	} finally { state.restore(); }
});

test('POST_TEST allows completed and confirmed modules and skips modules with no eligible required resources', async () => {
	const modules = [{ id: 20, thematic_area_id: 2 }, { id: 21, thematic_area_id: 2 }];
	const state = setup({
		modules,
		progresses: {
			20: { totalRequiredResources: 1, incompleteRequiredResources: 0, completionPercentage: 100, status: 'completed' },
			21: { totalRequiredResources: 0, incompleteRequiredResources: 0, completionPercentage: 0, status: 'not_started' },
		},
		confirmations: { 20: { status: 'completed' } },
	});
	try {
		const result = await assertExamEligibility({ actor, exam, stage: 'POST_TEST' });
		assert.equal(result.cycleId, 3);
		assert.equal(state.captured.progressQueries.length, 2);
		assert.deepEqual(state.captured.confirmationQueries, [{ mentee_id: 7, module_id: 20, cycle_id: 3, status: 'completed' }]);
	} finally { state.restore(); }
});

test('POST_TEST requires explicit mentor-granted access after its other prerequisites', async () => {
	const state = setup({ accessGrant: null });
	try {
		await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'POST_TEST' }), {
			code: 'POST_TEST_ACCESS_NOT_GRANTED',
			statusCode: 403,
		});
		assert.deepEqual(state.captured.questionSetQuery, { examId: 12, stage: 'POST_TEST' });
		assert.deepEqual(state.captured.accessGrantQuery, { examId: 12, menteeId: 7 });
	} finally { state.restore(); }
});

test('POST_TEST requires its latest question set to be both published and authorized', async () => {
	const state = setup({ postTestSet: { is_published: true, is_authorized: false } });
	try {
		await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'POST_TEST' }), {
			code: 'POST_TEST_NOT_AVAILABLE',
			statusCode: 409,
		});
	} finally { state.restore(); }
});

test('POST_TEST rejects completed resources when module completion was not confirmed', async () => {
	const modules = [{ id: 20, thematic_area_id: 2 }];
	const state = setup({ modules, progresses: {
		20: { totalRequiredResources: 1, incompleteRequiredResources: 0, completionPercentage: 100, status: 'in_progress' },
	} });
	try { await assert.rejects(() => assertExamEligibility({ actor, exam, stage: 'POST_TEST' }), { code: 'REQUIRED_MODULES_INCOMPLETE' }); }
	finally { state.restore(); }
});
