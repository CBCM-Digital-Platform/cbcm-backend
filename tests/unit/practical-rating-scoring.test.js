process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const assessmentsService = require('../../src/services/assessments.service');
const assessmentsRepository = require('../../src/repositories/assessments.repository');
const learningRepository = require('../../src/repositories/learning.repository');
const passingRulesService = require('../../src/services/assessment-passing-rules.service');

const mentor = { id: 10, role: 'mentor' };

function stub(object, overrides) {
	const originals = {};
	for (const [key, value] of Object.entries(overrides)) {
		originals[key] = object[key];
		object[key] = value;
	}
	return () => {
		for (const [key, value] of Object.entries(originals)) object[key] = value;
	};
}

function stubRatedEvaluation({ checklist, capturedItemRows = [], existingResult = null }) {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const resultRow = existingResult || {
		id: 55, assessment_id: 1, module_id: checklist.module_id ?? null,
		procedure: checklist.procedure || 'Procedure', status: 'draft',
		update: async function (data) { Object.assign(this, data); return this; },
	};
	return [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment }),
		}),
		stub(models.PracticalChecklist, {
			findByPk: async () => checklist,
			findAll: async () => [{ id: checklist.id }],
		}),
		stub(models.PracticalChecklistItem, { findAll: async () => checklist.items.map((item) => ({ id: item.id })) }),
		stub(models.AssessmentChecklistItem, { destroy: async () => 0, create: async () => ({}) }),
		stub(models.AssessmentPracticalItemResult, {
			destroy: async () => 0,
			bulkCreate: async (rows) => { capturedItemRows.push(...rows); return rows; },
		}),
		stub(models.Assessment, { update: async () => [1] }),
		stub(models.AssessmentPracticalResult, {
			findOne: async () => (existingResult && existingResult.status === 'submitted' ? existingResult : null),
			create: async () => resultRow,
		}),
		stub(learningRepository, {
			hasActiveModuleAssignment: async () => ({ id: 1 }),
			hasModuleMentorAccess: async () => true,
		}),
		stub(passingRulesService, {
			getActivePassingRule: async () => ({
				pre_test_threshold: 50, post_test_threshold: 70, practical_threshold: 60,
			}),
		}),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
}

test('rating maps to backend score and client score is ignored', async () => {
	const captured = [];
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 3,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist, capturedItemRows: captured });
	try {
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{
				checklist_id: 5, module_id: 7, submit: true,
				items: [{ checklist_item_id: 11, rating: 'EXCELLENT', score: 1 }],
			},
			mentor
		);
		assert.strictEqual(captured.length, 1);
		assert.strictEqual(captured[0].rating, 'EXCELLENT');
		assert.strictEqual(captured[0].score, 5);
		assert.strictEqual(captured[0].checklist_item_id, 11);
		assert.strictEqual(captured[0].practical_checklist_id, 5);
		assert.strictEqual(captured[0].practical_checklist_version, 3);
		assert.strictEqual(captured[0].module_id, 7);
		assert.strictEqual(captured[0].status, 'submitted');
		assert.strictEqual(result.practical_evaluation.total_earned_points, 5);
		assert.strictEqual(result.practical_evaluation.maximum_possible_points, 5);
		assert.strictEqual(result.practical_evaluation.practical_percentage, 100);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('all five ratings map to scores 5 through 1', async () => {
	const ratings = ['EXCELLENT', 'VERY_GOOD', 'GOOD', 'SATISFACTORY', 'POOR'];
	const expected = [5, 4, 3, 2, 1];
	for (let index = 0; index < ratings.length; index += 1) {
		const captured = [];
		const checklist = {
			id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
			items: [{ id: 11 + index, item_text: `Item ${index}`, is_required: true }],
		};
		const restore = stubRatedEvaluation({ checklist, capturedItemRows: captured });
		try {
			await assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, submit: true, responses: [{ checklist_item_id: 11 + index, rating: ratings[index] }] },
				mentor
			);
			assert.strictEqual(captured[0].score, expected[index]);
		} finally {
			restore.forEach((fn) => fn());
		}
	}
});

test('invalid rating is rejected', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, submit: true, responses: [{ checklist_item_id: 11, rating: 'AWFUL' }] },
				mentor
			),
			{ statusCode: 400, code: 'INVALID_RATING' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('module-scoped submit requires ratings for required items', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, submit: true, responses: [{ checklist_item_id: 11, status: 'performed_correctly' }] },
				mentor
			),
			{ statusCode: 400, code: 'RATING_REQUIRED' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('mixed ratings produce the correct module percentage', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [
			{ id: 11, item_text: 'A', is_required: true },
			{ id: 12, item_text: 'B', is_required: true },
			{ id: 13, item_text: 'C', is_required: true },
			{ id: 14, item_text: 'D', is_required: true },
			{ id: 15, item_text: 'E', is_required: true },
		],
	};
	const restore = stubRatedEvaluation({ checklist });
	try {
		// 5 + 4 + 3 + 4 + 2 = 18 out of 25 -> 72%
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{
				checklist_id: 5, module_id: 7, submit: true,
				responses: [
					{ checklist_item_id: 11, rating: 'EXCELLENT' },
					{ checklist_item_id: 12, rating: 'VERY_GOOD' },
					{ checklist_item_id: 13, rating: 'GOOD' },
					{ checklist_item_id: 14, rating: 'VERY_GOOD' },
					{ checklist_item_id: 15, rating: 'SATISFACTORY' },
				],
			},
			mentor
		);
		assert.strictEqual(result.practical_evaluation.total_earned_points, 18);
		assert.strictEqual(result.practical_evaluation.maximum_possible_points, 25);
		assert.strictEqual(result.practical_evaluation.practical_percentage, 72);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('draft save does not require ratings and stays draft', async () => {
	const captured = [];
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist, capturedItemRows: captured });
	try {
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 5, module_id: 7, responses: [{ checklist_item_id: 11, status: 'performed_correctly' }] },
			mentor
		);
		assert.strictEqual(result.practical_evaluation.submitted, false);
		assert.strictEqual(captured[0].status, 'draft');
		assert.strictEqual(captured[0].rating, null);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('draft save cannot overwrite a submitted evaluation', async () => {
	const submittedResult = {
		id: 55, assessment_id: 1, module_id: 7, procedure: 'IV insertion',
		status: 'submitted', practical_passed: true,
		update: async function (data) { Object.assign(this, data); return this; },
	};
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist, existingResult: submittedResult });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, responses: [{ checklist_item_id: 11, status: 'performed_correctly' }] },
				mentor
			),
			{ statusCode: 409, code: 'EVALUATION_ALREADY_SUBMITTED' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('duplicate checklist item responses are rejected', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 1,
		items: [{ id: 11, item_text: 'Hand hygiene', is_required: true }],
	};
	const restore = stubRatedEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{
					checklist_id: 5, module_id: 7,
					responses: [
						{ checklist_item_id: 11, rating: 'GOOD' },
						{ checklist_item_id: 11, rating: 'POOR' },
					],
				},
				mentor
			),
			{ statusCode: 400 }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

function stubEligibility({ progressModules = [], modules = [], checklists = [], resultRows = [], assessmentOverrides = {}, practicalThreshold = 60 }) {
	const assessment = {
		id: 1, mentee_id: 20, mentor_id: 10, status: 'finalized', facility_id: 1,
		cycle_id: 1, thematic_area_id: 1, prerequisites_met: true,
		post_test_score: 80, practical_score: 4, ...assessmentOverrides,
	};
	return [
		stub(assessmentsRepository, { findWithIncludes: async () => assessment }),
		stub(learningRepository, { listProgressForMentee: async () => progressModules }),
		stub(models.LearningModule, { findAll: async () => modules }),
		stub(models.PracticalChecklist, { findAll: async () => checklists }),
		stub(models.AssessmentPracticalResult, { findAll: async () => resultRows }),
		stub(passingRulesService, {
			getActivePassingRule: async () => ({
				pre_test_threshold: 50, post_test_threshold: 70, practical_threshold: practicalThreshold,
			}),
		}),
	];
}

function moduleResult(module_id, procedure, checklist_id, earned, maximum) {
	return {
		id: module_id * 10, assessment_id: 1, module_id, procedure,
		practical_checklist_id: checklist_id, practical_checklist_version: 1,
		practical_score: null, practical_passed: null, status: 'submitted',
		total_earned_points: earned, maximum_possible_points: maximum,
		practical_percentage: Math.round((earned / maximum) * 10000) / 100,
	};
}

const threeModuleScope = {
	progress: [{ module_id: 7 }, { module_id: 8 }, { module_id: 9 }],
	modules: [
		{ id: 7, title: 'Module A', thematic_area_id: 1 },
		{ id: 8, title: 'Module B', thematic_area_id: 1 },
		{ id: 9, title: 'Module C', thematic_area_id: 1 },
	],
	checklists: [
		{ id: 5, module_id: 7, procedure: 'Procedure A', version: 1, thematic_area_id: 1, status: 'published' },
		{ id: 6, module_id: 8, procedure: 'Procedure B', version: 1, thematic_area_id: 1, status: 'published' },
		{ id: 7, module_id: 9, procedure: 'Procedure C', version: 1, thematic_area_id: 1, status: 'published' },
	],
};

test('thematic-area percentage uses equal module weighting', async () => {
	const resultRows = [
		moduleResult(7, 'Procedure A', 5, 10, 50),   // 20% — many items
		moduleResult(8, 'Procedure B', 6, 5, 5),     // 100% — one item
		moduleResult(9, 'Procedure C', 7, 3, 5),     // 60% — one item
	];
	const restore = stubEligibility({
		progressModules: threeModuleScope.progress,
		modules: threeModuleScope.modules,
		checklists: threeModuleScope.checklists,
		resultRows,
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		const practical = result.components.practical;
		assert.strictEqual(practical.aggregation_method, 'EQUAL_MODULE_WEIGHTING');
		assert.strictEqual(practical.practical_percentage, 60);
		assert.strictEqual(practical.required_modules, 3);
		assert.strictEqual(practical.completed_modules, 3);
		assert.strictEqual(practical.pending_modules, 0);
		assert.strictEqual(practical.status, 'passed');
		assert.strictEqual(practical.modules[0].percentage, 20);
		assert.strictEqual(practical.modules[1].percentage, 100);
		assert.strictEqual(practical.modules[2].percentage, 60);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('pending required module keeps thematic practical result pending', async () => {
	const resultRows = [
		moduleResult(7, 'Procedure A', 5, 5, 5),
		moduleResult(8, 'Procedure B', 6, 4, 5),
	];
	const restore = stubEligibility({
		progressModules: threeModuleScope.progress,
		modules: threeModuleScope.modules,
		checklists: threeModuleScope.checklists,
		resultRows,
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		const practical = result.components.practical;
		assert.strictEqual(practical.status, 'pending');
		assert.strictEqual(practical.practical_percentage, null);
		assert.strictEqual(practical.completed_modules, 2);
		assert.strictEqual(practical.pending_modules, 1);
		assert.strictEqual(practical.modules[2].status, 'pending');
		assert.strictEqual(practical.modules[2].percentage, null);
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('thematic percentage below the configured threshold fails', async () => {
	const progress = [{ module_id: 7 }, { module_id: 8 }];
	const modules = [
		{ id: 7, title: 'Module A', thematic_area_id: 1 },
		{ id: 8, title: 'Module B', thematic_area_id: 1 },
	];
	const checklists = [
		{ id: 5, module_id: 7, procedure: 'Procedure A', version: 1, thematic_area_id: 1, status: 'published' },
		{ id: 6, module_id: 8, procedure: 'Procedure B', version: 1, thematic_area_id: 1, status: 'published' },
	];
	// Mean = (20 + 100) / 2 = 60%. Threshold 4 -> 80% required -> FAIL.
	const resultRows = [moduleResult(7, 'Procedure A', 5, 1, 5), moduleResult(8, 'Procedure B', 6, 5, 5)];
	const restore = stubEligibility({
		progressModules: progress, modules, checklists, resultRows, practicalThreshold: 80,
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		const practical = result.components.practical;
		assert.strictEqual(practical.practical_percentage, 60);
		assert.strictEqual(practical.status, 'failed');
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('raising the configured threshold changes subsequent eligibility', async () => {
	const progress = [{ module_id: 7 }];
	const modules = [{ id: 7, title: 'Module A', thematic_area_id: 1 }];
	const checklists = [{ id: 5, module_id: 7, procedure: 'Procedure A', version: 1, thematic_area_id: 1, status: 'published' }];
	// 4/5 -> 80%.
	const resultRows = [moduleResult(7, 'Procedure A', 5, 4, 5)];

	let restore = stubEligibility({ progressModules: progress, modules, checklists, resultRows, practicalThreshold: 60 });
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'passed');
	} finally {
		restore.forEach((fn) => fn());
	}

	// Same data, threshold raised to 5 (100%) -> FAIL.
	restore = stubEligibility({ progressModules: progress, modules, checklists, resultRows, practicalThreshold: 100 });
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'failed');
	} finally {
		restore.forEach((fn) => fn());
	}
});
