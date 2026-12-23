process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const checklistService = require('../../src/services/practical-checklists.service');
const checklistRepository = require('../../src/repositories/practical-checklists.repository');
const assessmentsService = require('../../src/services/assessments.service');
const assessmentsRepository = require('../../src/repositories/assessments.repository');
const learningRepository = require('../../src/repositories/learning.repository');
const passingRulesService = require('../../src/services/assessment-passing-rules.service');

const admin = { id: 1, role: 'admin' };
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

test('create checklist with a valid module_id', async () => {
	const created = { id: 5, thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV checklist', status: 'draft', version: 1, items: [] };
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 7, thematic_area_id: 1 }) }),
		stub(models.UploadedFile, { findByPk: async () => null }),
		stub(checklistRepository, {
			nextVersion: async () => 1,
			create: async (data) => ({ ...created, ...data }),
			findById: async () => created,
		}),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
	try {
		const result = await checklistService.createChecklist(
			{ thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV checklist' },
			admin
		);
		assert.strictEqual(result.module_id, 7);
		assert.strictEqual(result.module, null);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('create checklist without module_id is rejected', async () => {
	await assert.rejects(
		checklistService.createChecklist(
			{ thematic_area_id: 1, procedure: 'IV insertion', title: 'IV checklist' },
			admin
		),
		{ statusCode: 400, code: 'VALIDATION_ERROR' }
	);
});

test('create checklist with nonexistent module is rejected', async () => {
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => null }),
	];
	try {
		await assert.rejects(
			checklistService.createChecklist(
				{ thematic_area_id: 1, module_id: 999, procedure: 'IV insertion', title: 'IV checklist' },
				admin
			),
			{ statusCode: 404, code: 'MODULE_NOT_FOUND' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('create checklist with module from a different thematic area is rejected', async () => {
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 7, thematic_area_id: 2 }) }),
	];
	try {
		await assert.rejects(
			checklistService.createChecklist(
				{ thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV checklist' },
				admin
			),
			{ statusCode: 400, code: 'MODULE_SCOPE_MISMATCH' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('non-admin cannot create a checklist', async () => {
	await assert.rejects(
		checklistService.createChecklist(
			{ thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV checklist' },
			mentor
		),
		{ statusCode: 403, code: 'FORBIDDEN' }
	);
});

test('get checklist returns module_id', async () => {
	const checklist = { id: 5, thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV', status: 'published', version: 1, items: [] };
	const restore = stub(checklistRepository, { findById: async () => checklist });
	try {
		const result = await checklistService.getChecklist(5, admin);
		assert.strictEqual(result.module_id, 7);
	} finally {
		restore();
	}
});

test('list checklists filters by module_id', async () => {
	let capturedWhere;
	const restore = [
		stub(models.PracticalChecklist, {
			findAndCountAll: async (options) => {
				capturedWhere = options.where;
				return { count: 0, rows: [] };
			},
		}),
	];
	try {
		await checklistService.listChecklists({ module_id: 7 }, admin);
		assert.strictEqual(capturedWhere.module_id, 7);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('update checklist rejects a module outside the thematic area', async () => {
	const draft = { id: 5, thematic_area_id: 1, module_id: 7, procedure: 'IV', title: 'IV', status: 'draft', version: 1, items: [] };
	const restore = [
		stub(checklistRepository, { findById: async () => draft }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 8, thematic_area_id: 2 }) }),
	];
	try {
		await assert.rejects(
			checklistService.updateChecklist(5, { module_id: 8 }, admin),
			{ statusCode: 400, code: 'MODULE_SCOPE_MISMATCH' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

function stubPracticalEvaluation({ checklist, moduleGrant = { id: 1 }, mentorAccess = true, createdResults = [], assessmentUpdates = [] }) {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	return [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment, practical_checklist_id: checklist.id }),
		}),
		stub(models.PracticalChecklist, {
			findByPk: async () => checklist,
			findAll: async () => [{ id: checklist.id }],
		}),
		stub(models.PracticalChecklistItem, { findAll: async () => [{ id: 11 }] }),
		stub(models.AssessmentChecklistItem, {
			destroy: async () => 0,
			create: async () => ({}),
		}),
		stub(models.Assessment, {
			update: async (data) => {
				assessmentUpdates.push(data);
				return [1];
			},
		}),
		stub(models.AssessmentPracticalResult, {
			findOne: async () => null,
			create: async (data) => {
				const row = {
					id: 100 + createdResults.length, ...data,
					update: async function (updateData) { Object.assign(this, updateData); return this; },
				};
				createdResults.push(row);
				return row;
			},
		}),
		stub(models.AssessmentPracticalItemResult, {
			destroy: async () => 0,
			bulkCreate: async () => [],
		}),
		stub(learningRepository, {
			hasActiveModuleAssignment: async () => moduleGrant,
			hasModuleMentorAccess: async () => mentorAccess,
		}),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
}

test('practical evaluation accepts a checklist matching the module', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, version: 2,
		items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
	};
	const assessmentUpdates = [];
	const restore = stubPracticalEvaluation({ checklist, assessmentUpdates });
	try {
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{
				checklist_id: 5,
				module_id: 7,
				responses: [{ checklist_item_id: 11, status: 'performed_correctly', score: 4 }],
			},
			mentor
		);
		assert.strictEqual(result.practical_evaluation.module_id, 7);
		assert.strictEqual(assessmentUpdates.at(-1).status, undefined);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('submitted practical evaluation moves a draft assessment to in_review', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, version: 2,
		items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
	};
	const assessmentUpdates = [];
	const restore = [
		...stubPracticalEvaluation({ checklist, assessmentUpdates }),
		stub(passingRulesService, {
			getActivePassingRule: async () => ({ pre_test_threshold: 50, post_test_threshold: 70, practical_threshold: 60 }),
		}),
	];
	try {
		await assessmentsService.submitPracticalEvaluation(
			1,
			{
				checklist_id: 5,
				module_id: 7,
				submit: true,
				responses: [{ checklist_item_id: 11, rating: 'VERY_GOOD' }],
			},
			mentor
		);
		assert.strictEqual(assessmentUpdates.at(-1).status, 'in_review');
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('practical evaluation rejects a mismatched module_id', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, version: 2,
		items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
	};
	const restore = stubPracticalEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(1, { checklist_id: 5, module_id: 8 }, mentor),
			{ statusCode: 400, code: 'MODULE_SCOPE_MISMATCH' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('practical evaluation requires module_id for module-scoped checklists', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: 7, version: 2,
		items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
	};
	const restore = stubPracticalEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(1, { checklist_id: 5 }, mentor),
			{ statusCode: 400, code: 'VALIDATION_ERROR' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('practical evaluation rejects module_id for legacy module-less checklists', async () => {
	const checklist = {
		id: 5, status: 'published', thematic_area_id: 1, module_id: null, version: 1,
		items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
	};
	const restore = stubPracticalEvaluation({ checklist });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(1, { checklist_id: 5, module_id: 7 }, mentor),
			{ statusCode: 400, code: 'MODULE_SCOPE_MISMATCH' }
		);
		// Legacy checklist still works without module_id.
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 5, responses: [{ checklist_item_id: 11, status: 'performed_correctly' }] },
			mentor
		);
		assert.strictEqual(result.practical_evaluation.module_id, null);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('applicable checklists expose module_id and honor the module filter', async () => {
	const assessment = { id: 1, mentor_id: 10, status: 'draft', facility_id: 1, thematic_area_id: 1 };
	let capturedWhere;
	const restore = [
		stub(assessmentsRepository, { findById: async () => assessment }),
		stub(models.PracticalChecklist, {
			findAll: async (options) => {
				capturedWhere = options.where;
				const rows = [
					{ id: 5, thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', title: 'IV', version: 2, status: 'published', items: [] },
					{ id: 6, thematic_area_id: 1, module_id: 8, procedure: 'IV insertion', title: 'IV other module', version: 1, status: 'published', items: [] },
				];
				return rows.filter((row) => options.where.module_id === undefined || row.module_id === options.where.module_id);
			},
		}),
	];
	try {
		const result = await assessmentsService.getApplicablePracticalChecklists(1, mentor, { module_id: 7 });
		assert.strictEqual(capturedWhere.module_id, 7);
		assert.strictEqual(result.checklists.length, 1);
		assert.strictEqual(result.checklists[0].module_id, 7);
	} finally {
		restore.forEach((fn) => fn());
	}
});

const moduleChecklistA = {
	id: 5, status: 'published', thematic_area_id: 1, module_id: 7, procedure: 'IV insertion', version: 2,
	items: [{ id: 11, item_text: 'Perform hand hygiene', is_required: true }],
};
const moduleChecklistB = {
	id: 6, status: 'published', thematic_area_id: 1, module_id: 8, procedure: 'IM injection', version: 1,
	items: [{ id: 21, item_text: 'Verify medication', is_required: true }],
};

test('practical evaluation rejects when mentee has no active module assignment', async () => {
	const restore = stubPracticalEvaluation({ checklist: moduleChecklistA, moduleGrant: null });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, submit: true, responses: [{ checklist_item_id: 11, status: 'performed_correctly', score: 4 }] },
				mentor
			),
			{ statusCode: 403, code: 'MODULE_NOT_ASSIGNED' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('practical evaluation rejects when mentor lacks module access', async () => {
	const restore = stubPracticalEvaluation({ checklist: moduleChecklistA, mentorAccess: false });
	try {
		await assert.rejects(
			assessmentsService.submitPracticalEvaluation(
				1,
				{ checklist_id: 5, module_id: 7, submit: true, responses: [{ checklist_item_id: 11, status: 'performed_correctly', score: 4 }] },
				mentor
			),
			{ statusCode: 403, code: 'MODULE_ACCESS_DENIED' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('evaluations for different modules create independent practical results', async () => {
	const createdResults = [];
	const checklistById = { 5: moduleChecklistA, 6: moduleChecklistB };
	const itemByChecklist = { 5: [{ id: 11 }], 6: [{ id: 21 }] };
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const resultsByScope = new Map();
	const restore = [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment }),
		}),
		stub(models.PracticalChecklist, {
			findByPk: async (id) => checklistById[id],
			findAll: async () => [{ id: 5 }, { id: 6 }],
		}),
		stub(models.PracticalChecklistItem, { findAll: async () => [{ id: 11 }, { id: 21 }] }),
		stub(models.AssessmentChecklistItem, { destroy: async () => 0, create: async () => ({}) }),
		stub(models.Assessment, { update: async () => [1] }),
		stub(models.AssessmentPracticalResult, {
			findOne: async ({ where }) => resultsByScope.get(`${where.module_id}::${where.procedure}`) || null,
			create: async (data) => {
				const row = {
					id: 100 + createdResults.length, ...data,
					update: async function (updateData) { Object.assign(this, updateData); return this; },
				};
				createdResults.push(row);
				resultsByScope.set(`${data.module_id}::${data.procedure}`, row);
				return row;
			},
		}),
		stub(models.AssessmentPracticalItemResult, {
			destroy: async () => 0,
			bulkCreate: async () => [],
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
	try {
		await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 5, module_id: 7, submit: true, practical_score: 4, responses: [{ checklist_item_id: 11, rating: 'VERY_GOOD' }] },
			mentor
		);
		await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 6, module_id: 8, submit: true, practical_score: 2, responses: [{ checklist_item_id: 21, rating: 'SATISFACTORY' }] },
			mentor
		);
		assert.strictEqual(createdResults.length, 2);
		assert.strictEqual(createdResults[0].module_id, 7);
		assert.strictEqual(createdResults[1].module_id, 8);
		assert.notStrictEqual(createdResults[0].id, createdResults[1].id);
		assert.strictEqual(createdResults[0].practical_passed, true);
		assert.strictEqual(createdResults[1].practical_passed, false);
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

test('certificate eligibility requires every assigned module practical to pass', async () => {
	const progress = [{ module_id: 7 }, { module_id: 8 }];
	const modules = [
		{ id: 7, title: 'Module A', thematic_area_id: 1 },
		{ id: 8, title: 'Module B', thematic_area_id: 1 },
	];
	const checklists = [
		{ id: 5, module_id: 7, procedure: 'IV insertion', version: 1, thematic_area_id: 1, status: 'published' },
		{ id: 6, module_id: 8, procedure: 'IM injection', version: 1, thematic_area_id: 1, status: 'published' },
	];
	const submitted = (module_id, procedure, passed, checklist_id = 5) => ({
		id: module_id, assessment_id: 1, module_id, procedure,
		practical_checklist_id: checklist_id, practical_checklist_version: 1,
		practical_score: 4, practical_passed: passed, status: 'submitted',
	});

	// One module pending -> not eligible.
	let restore = stubEligibility({
		progressModules: progress, modules, checklists,
		resultRows: [submitted(7, 'IV insertion', true)],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'pending');
		assert.strictEqual(result.components.practical.modules.length, 2);
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}

	// One module failed -> not eligible.
	restore = stubEligibility({
		progressModules: progress, modules, checklists,
		resultRows: [submitted(7, 'IV insertion', true), submitted(8, 'IM injection', false, 6)],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'failed');
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}

	// All modules passed -> eligible.
	restore = stubEligibility({
		progressModules: progress, modules, checklists,
		resultRows: [submitted(7, 'IV insertion', true), submitted(8, 'IM injection', true, 6)],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'passed');
		assert.strictEqual(result.components.practical.modules.length, 2);
		assert.strictEqual(result.eligible_for_certificate, true);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('a module with multiple procedures requires every procedure to pass', async () => {
	const progress = [{ module_id: 7 }];
	const modules = [{ id: 7, title: 'Module A', thematic_area_id: 1 }];
	const checklists = [
		{ id: 5, module_id: 7, procedure: 'IV insertion', version: 1, thematic_area_id: 1, status: 'published' },
		{ id: 6, module_id: 7, procedure: 'IM injection', version: 1, thematic_area_id: 1, status: 'published' },
	];
	const submitted = (procedure, passed, checklist_id) => ({
		id: checklist_id, assessment_id: 1, module_id: 7, procedure,
		practical_checklist_id: checklist_id, practical_checklist_version: 1,
		practical_score: 4, practical_passed: passed, status: 'submitted',
	});

	// Only one of two required procedures evaluated -> module pending.
	let restore = stubEligibility({
		progressModules: progress, modules, checklists,
		resultRows: [submitted('IV insertion', true, 5)],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'pending');
		assert.strictEqual(result.components.practical.modules[0].status, 'pending');
		assert.strictEqual(result.components.practical.modules[0].procedures.length, 2);
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}

	// Both procedures passed -> module passed.
	restore = stubEligibility({
		progressModules: progress, modules, checklists,
		resultRows: [submitted('IV insertion', true, 5), submitted('IM injection', true, 6)],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'passed');
		assert.strictEqual(result.eligible_for_certificate, true);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('certificate eligibility falls back to legacy practical result without module grants', async () => {
	const restore = stubEligibility({
		progressModules: [], modules: [], resultRows: [],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'passed');
		assert.strictEqual(result.components.practical.modules.length, 0);
		assert.strictEqual(result.eligible_for_certificate, true);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('draft practical results do not satisfy module eligibility', async () => {
	const restore = stubEligibility({
		progressModules: [{ module_id: 7 }],
		modules: [{ id: 7, title: 'Module A', thematic_area_id: 1 }],
		checklists: [{ id: 5, module_id: 7, procedure: 'IV insertion', version: 1, thematic_area_id: 1, status: 'published' }],
		resultRows: [{
			id: 1, assessment_id: 1, module_id: 7, procedure: 'IV insertion',
			practical_score: 5, practical_passed: true, status: 'draft',
		}],
	});
	try {
		const result = await assessmentsService.getCertificateEligibility(1, { role: 'admin' });
		assert.strictEqual(result.components.practical.status, 'pending');
		assert.strictEqual(result.eligible_for_certificate, false);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('re-evaluating the same module updates the existing result', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const existing = {
		id: 42, assessment_id: 1, module_id: 7, procedure: 'IV insertion',
		practical_checklist_id: 5, practical_checklist_version: 1,
		practical_score: 2, practical_passed: false, status: 'submitted',
		update: async function (data) { Object.assign(this, data); return this; },
	};
	const restore = [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment }),
		}),
		stub(models.PracticalChecklist, {
			findByPk: async () => moduleChecklistA,
			findAll: async () => [{ id: 5 }],
		}),
		stub(models.PracticalChecklistItem, { findAll: async () => [{ id: 11 }] }),
		stub(models.AssessmentChecklistItem, { destroy: async () => 0, create: async () => ({}) }),
		stub(models.AssessmentPracticalItemResult, { destroy: async () => 0, bulkCreate: async () => [] }),
		stub(models.Assessment, { update: async () => [1] }),
		stub(models.AssessmentPracticalResult, {
			findOne: async () => existing,
			create: async () => { throw new Error('should not create a second row'); },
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
	try {
		await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 5, module_id: 7, submit: true, practical_score: 5, responses: [{ checklist_item_id: 11, rating: 'EXCELLENT' }] },
			mentor
		);
		assert.strictEqual(existing.practical_score, 5);
		assert.strictEqual(existing.practical_passed, true);
		assert.strictEqual(existing.status, 'submitted');
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('concurrent evaluation resolves to the existing result row', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const existing = {
		id: 77, assessment_id: 1, module_id: 7, procedure: 'IV insertion',
		practical_checklist_id: 5, practical_checklist_version: 1,
		practical_score: 2, practical_passed: false, status: 'submitted',
		update: async function (data) { Object.assign(this, data); return this; },
	};
	let findCalls = 0;
	let createCalls = 0;
	const restore = [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment }),
		}),
		stub(models.PracticalChecklist, {
			findByPk: async () => moduleChecklistA,
			findAll: async () => [{ id: 5 }],
		}),
		stub(models.PracticalChecklistItem, { findAll: async () => [{ id: 11 }] }),
		stub(models.AssessmentChecklistItem, { destroy: async () => 0, create: async () => ({}) }),
		stub(models.AssessmentPracticalItemResult, { destroy: async () => 0, bulkCreate: async () => [] }),
		stub(models.Assessment, { update: async () => [1] }),
		stub(models.AssessmentPracticalResult, {
			// The submitted-result guard and the first upsert lookup miss
			// (concurrent insert wins); the retry finds the existing row.
			findOne: async () => (++findCalls <= 2 ? null : existing),
			create: async () => {
				createCalls += 1;
				const error = new Error('duplicate key value violates unique constraint');
				error.name = 'SequelizeUniqueConstraintError';
				throw error;
			},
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
	try {
		const result = await assessmentsService.submitPracticalEvaluation(
			1,
			{ checklist_id: 5, module_id: 7, submit: true, practical_score: 5, responses: [{ checklist_item_id: 11, rating: 'EXCELLENT' }] },
			mentor
		);
		assert.strictEqual(createCalls, 1);
		// findOne is called once for the submitted-result guard, then twice
		// inside the upsert retry (miss, then hit after the unique conflict).
		assert.strictEqual(findCalls, 3);
		assert.strictEqual(existing.practical_score, 5);
		assert.strictEqual(result.practical_evaluation.result_id, 77);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('assessment detail groups checklist items by module and procedure', async () => {
	const assessment = {
		id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1,
		cycle_id: 1, thematic_area_id: 1, prerequisites_met: true,
		checklistItems: [
			{
				id: 100, checklist_item_id: 11, item: 'Hand hygiene', checked: true,
				score: 4, required: true, response_status: 'performed_correctly',
				templateItem: {
					id: 11, checklist_id: 5,
					checklist: {
						id: 5, module_id: 7, procedure: 'IV insertion', version: 2,
						module: { id: 7, title: 'Module A' },
					},
				},
			},
			{
				id: 101, checklist_item_id: 21, item: 'Verify medication', checked: false,
				score: 2, required: true, response_status: 'needs_improvement',
				templateItem: {
					id: 21, checklist_id: 6,
					checklist: {
						id: 6, module_id: 8, procedure: 'IM injection', version: 1,
						module: { id: 8, title: 'Module B' },
					},
				},
			},
			{ id: 102, checklist_item_id: null, item: 'Legacy note', checked: null, score: null, required: false },
		],
	};
	const restore = [
		stub(assessmentsRepository, { findWithIncludes: async () => assessment }),
	];
	try {
		const result = await assessmentsService.getAssessment(1, { role: 'admin' });
		assert.strictEqual(result.checklist_items.length, 3);
		assert.strictEqual(result.checklist_items[0].module_id, 7);
		assert.strictEqual(result.checklist_items[0].procedure, 'IV insertion');
		assert.strictEqual(result.checklist_items[0].module_title, 'Module A');
		assert.strictEqual(result.checklist_items[1].module_id, 8);
		assert.strictEqual(result.checklist_items[2].module_id, null);
		assert.strictEqual(result.practical_checklist_groups.length, 3);
		const groupA = result.practical_checklist_groups.find((g) => g.module_id === 7);
		assert.strictEqual(groupA.module_title, 'Module A');
		assert.strictEqual(groupA.items.length, 1);
		assert.strictEqual(groupA.items[0].item, 'Hand hygiene');
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('setPracticalResult is rejected once per-module practical results exist', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const restore = [
		stub(assessmentsRepository, { findById: async () => assessment }),
		stub(learningRepository, {
			listProgressForMentee: async () => [{ module_id: 7 }],
			hasActiveModuleAssignment: async () => ({ id: 1 }),
			hasModuleMentorAccess: async () => true,
		}),
		stub(models.LearningModule, { findAll: async () => [{ id: 7, title: 'Module A', thematic_area_id: 1 }] }),
		stub(models.PracticalChecklist, {
			findAll: async () => [{ id: 5, module_id: 7, procedure: 'IV insertion', version: 1 }],
		}),
		stub(models.AssessmentPracticalResult, { findAll: async () => [] }),
	];
	try {
		await assert.rejects(
			assessmentsService.setPracticalResult(1, { practical_score: 4 }, mentor),
			{ statusCode: 409, code: 'MODULE_SCOPED_PRACTICAL' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('delete checklist removes a draft and its items', async () => {
	const draft = { id: 5, thematic_area_id: 1, module_id: 7, procedure: 'IV', title: 'IV', status: 'draft', version: 1 };
	let itemsDestroyed = 0;
	let checklistDestroyed = 0;
	const restore = [
		stub(checklistRepository, {
			findById: async () => draft,
			destroy: async () => { checklistDestroyed += 1; return 1; },
		}),
		stub(models.PracticalChecklistItem, { destroy: async () => { itemsDestroyed += 1; return 2; } }),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
	try {
		const result = await checklistService.deleteChecklist(5, admin);
		assert.strictEqual(result.deleted, true);
		assert.strictEqual(itemsDestroyed, 1);
		assert.strictEqual(checklistDestroyed, 1);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('delete checklist rejects published and archived checklists', async () => {
	for (const status of ['published', 'archived']) {
		const restore = [
			stub(checklistRepository, { findById: async () => ({ id: 5, status }) }),
		];
		try {
			await assert.rejects(
				checklistService.deleteChecklist(5, admin),
				{ statusCode: 409, code: 'CHECKLIST_NOT_DELETABLE' }
			);
		} finally {
			restore.forEach((fn) => fn());
		}
	}
});

test('delete practical result removes the row and its scoped item responses', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const resultRow = {
		id: 42, assessment_id: 1, module_id: 7, procedure: 'IV insertion',
		destroyed: false,
		destroy: async function () { this.destroyed = true; },
	};
	let itemRowsDestroyed = 0;
	const restore = [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			findWithIncludes: async () => ({ ...assessment }),
		}),
		stub(models.AssessmentPracticalResult, { findOne: async () => resultRow }),
		stub(models.PracticalChecklist, { findAll: async () => [{ id: 5 }] }),
		stub(models.PracticalChecklistItem, { findAll: async () => [{ id: 11 }] }),
		stub(models.AssessmentChecklistItem, { destroy: async () => { itemRowsDestroyed += 1; return 1; } }),
		stub(models.AssessmentPracticalItemResult, { destroy: async () => 0 }),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
	try {
		await assessmentsService.deletePracticalResult(1, 42, mentor);
		assert.strictEqual(resultRow.destroyed, true);
		assert.strictEqual(itemRowsDestroyed, 1);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('delete practical result rejects mentors who do not own the assessment', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const restore = [
		stub(assessmentsRepository, { findById: async () => assessment }),
	];
	try {
		await assert.rejects(
			assessmentsService.deletePracticalResult(1, 42, { id: 99, role: 'mentor' }),
			{ statusCode: 403, code: 'FORBIDDEN' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('delete assessment removes a draft and its child records', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const destroyed = {};
	const track = (name) => async () => { destroyed[name] = (destroyed[name] || 0) + 1; return 1; };
	const restore = [
		stub(assessmentsRepository, {
			findById: async () => assessment,
			destroy: track('assessment'),
		}),
		stub(models.AssessmentPracticalItemResult, { destroy: track('practicalItemResults') }),
		stub(models.AssessmentPracticalResult, { destroy: track('practicalResults') }),
		stub(models.AssessmentChecklistItem, { destroy: track('checklistItems') }),
		stub(models.AssessmentCriteriaScore, { destroy: track('criteriaScores') }),
		stub(models.AssessmentEvidence, { destroy: track('evidence') }),
		stub(models.sequelize, { transaction: async (callback) => callback({}) }),
	];
	try {
		const result = await assessmentsService.deleteAssessment(1, mentor);
		assert.strictEqual(result.deleted, true);
		assert.deepEqual(destroyed, {
			practicalItemResults: 1, practicalResults: 1, checklistItems: 1, criteriaScores: 1, evidence: 1, assessment: 1,
		});
	} finally {
		restore.forEach((fn) => fn());
	}
});

test('delete assessment rejects non-draft statuses', async () => {
	for (const status of ['in_review', 'finalized', 'reviewed']) {
		const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status, facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
		const restore = [stub(assessmentsRepository, { findById: async () => assessment })];
		try {
			await assert.rejects(
				assessmentsService.deleteAssessment(1, mentor),
				{ statusCode: 409, code: 'ASSESSMENT_NOT_DELETABLE' }
			);
		} finally {
			restore.forEach((fn) => fn());
		}
	}
});

test('delete assessment rejects mentors who do not own the assessment', async () => {
	const assessment = { id: 1, mentee_id: 20, mentor_id: 10, status: 'draft', facility_id: 1, cycle_id: 1, thematic_area_id: 1 };
	const restore = [stub(assessmentsRepository, { findById: async () => assessment })];
	try {
		await assert.rejects(
			assessmentsService.deleteAssessment(1, { id: 99, role: 'mentor' }),
			{ statusCode: 403, code: 'FORBIDDEN' }
		);
	} finally {
		restore.forEach((fn) => fn());
	}
});
