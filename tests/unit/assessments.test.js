// tests/unit/assessments.test.js
process.env.JWT_SECRET = 'assessment-test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const validator = require('../../src/validators/assessments.validator');
const service = require('../../src/services/assessments.service');
const repository = require('../../src/repositories/assessments.repository');
const assignmentsRepository = require('../../src/repositories/assignments.repository');
const learningRepository = require('../../src/repositories/learning.repository');
const progressService = require('../../src/services/progress.service');
const passingRulesService = require('../../src/services/assessment-passing-rules.service');
<<<<<<< HEAD
const learningRepository = require('../../src/repositories/learning.repository');
const notificationService = require('../../src/services/notifications.service');
=======
const certificatesService = require('../../src/services/certificates.service');
>>>>>>> d2fcc75724bf73d54ea5d5b8f69d3b538e4db94f
const AssessmentStatus = require('../../src/enums/assessment-status.enum');

const defaultCertificateIssuance = async () => ({ status: 'not_eligible', issued: false, eligible: false });
certificatesService.issueCertificateForAssessment = defaultCertificateIssuance;

function stubActivePassingRule(rule = { id: 1, cycle_id: null, thematic_area_id: null, pre_test_threshold: 70, post_test_threshold: 80, practical_threshold: 3, is_active: true }) {
	const original = passingRulesService.getActivePassingRule;
	passingRulesService.getActivePassingRule = async () => rule;
	return () => { passingRulesService.getActivePassingRule = original; };
}
const models = require('../../src/models');
const { Assignment } = models;

<<<<<<< HEAD
test('submitted practical results notify both scoped participants with the persisted result ID after commit', async () => {
  const assessment = {
    id: 30,
    mentee_id: 7,
    mentor_id: 6,
    facility_id: 5,
    cycle_id: 3,
    thematic_area_id: 2,
    status: 'draft',
  };
  const checklist = {
    id: 40,
    version: 1,
    status: 'published',
    thematic_area_id: 2,
    module_id: 8,
    procedure: 'Procedure A',
    items: [{ id: 9, is_required: true, item_text: 'Required skill' }],
  };
  const resultRecord = {
    id: 88,
    async update(values) { Object.assign(this, values); },
  };
  const originals = {
    findById: repository.findById,
    findWithIncludes: repository.findWithIncludes,
    resultFindOne: models.AssessmentPracticalResult.findOne,
    resultCreate: models.AssessmentPracticalResult.create,
    checklistFindByPk: models.PracticalChecklist.findByPk,
    checklistFindAll: models.PracticalChecklist.findAll,
    checklistItemFindAll: models.PracticalChecklistItem.findAll,
    checklistItemDestroy: models.AssessmentChecklistItem.destroy,
    checklistItemCreate: models.AssessmentChecklistItem.create,
    practicalItemDestroy: models.AssessmentPracticalItemResult.destroy,
    practicalItemBulkCreate: models.AssessmentPracticalItemResult.bulkCreate,
    assessmentUpdate: models.Assessment.update,
    transaction: models.sequelize.transaction,
    hasActiveModuleAssignment: learningRepository.hasActiveModuleAssignment,
    hasModuleMentorAccess: learningRepository.hasModuleMentorAccess,
    getActivePassingRule: passingRulesService.getActivePassingRule,
    ruleThresholds: passingRulesService.ruleThresholds,
    publishEventForActiveAssignment: notificationService.publishEventForActiveAssignment,
  };
  let committed = false;
  const notificationCalls = [];
  repository.findById = async () => assessment;
  repository.findWithIncludes = async () => ({ ...assessment, checklistItems: [] });
  models.AssessmentPracticalResult.findOne = async () => null;
  models.AssessmentPracticalResult.create = async () => resultRecord;
  models.PracticalChecklist.findByPk = async () => checklist;
  models.PracticalChecklist.findAll = async () => [];
  models.PracticalChecklistItem.findAll = async () => [];
  models.AssessmentChecklistItem.destroy = async () => 0;
  models.AssessmentChecklistItem.create = async (data) => data;
  models.AssessmentPracticalItemResult.destroy = async () => 0;
  models.AssessmentPracticalItemResult.bulkCreate = async (rows) => rows;
  models.Assessment.update = async () => [1];
  models.sequelize.transaction = async (callback) => {
    const result = await callback({ id: 'tx' });
    committed = true;
    return result;
  };
  learningRepository.hasActiveModuleAssignment = async () => true;
  learningRepository.hasModuleMentorAccess = async () => true;
  passingRulesService.getActivePassingRule = async () => ({ practical_threshold: 3 });
  passingRulesService.ruleThresholds = () => ({ practical: 3 });
  notificationService.publishEventForActiveAssignment = async (event) => {
    assert.equal(committed, true);
    notificationCalls.push(event);
    return [];
  };

  try {
    const result = await service.submitPracticalEvaluation(30, {
      checklist_id: 40,
      module_id: 8,
      submit: false,
      responses: [{ checklist_item_id: 9, rating: 'EXCELLENT' }],
    }, { id: 6, role: 'mentor' });
    assert.equal(result.practical_evaluation.submitted, false);
    assert.equal(notificationCalls.length, 0);

    const submitted = await service.submitPracticalEvaluation(30, {
      checklist_id: 40,
      module_id: 8,
      submit: true,
      responses: [{ checklist_item_id: 9, rating: 'EXCELLENT' }],
    }, { id: 6, role: 'mentor' });
    assert.equal(submitted.practical_evaluation.result_id, 88);
    assert.equal(notificationCalls.length, 1);
    assert.equal(notificationCalls[0].eventType, 'assessment.practical_result_submitted');
    assert.equal(notificationCalls[0].eventKey, 'practical-result:88:submitted');
    assert.equal(notificationCalls[0].referenceType, 'assessment_practical_result');
    assert.equal(notificationCalls[0].referenceId, 88);
    assert.equal(notificationCalls[0].menteeId, 7);
    assert.equal(notificationCalls[0].facilityId, 5);
    assert.match(notificationCalls[0].body, /Procedure A.*100%/);
  } finally {
    repository.findById = originals.findById;
    repository.findWithIncludes = originals.findWithIncludes;
    models.AssessmentPracticalResult.findOne = originals.resultFindOne;
    models.AssessmentPracticalResult.create = originals.resultCreate;
    models.PracticalChecklist.findByPk = originals.checklistFindByPk;
    models.PracticalChecklist.findAll = originals.checklistFindAll;
    models.PracticalChecklistItem.findAll = originals.checklistItemFindAll;
    models.AssessmentChecklistItem.destroy = originals.checklistItemDestroy;
    models.AssessmentChecklistItem.create = originals.checklistItemCreate;
    models.AssessmentPracticalItemResult.destroy = originals.practicalItemDestroy;
    models.AssessmentPracticalItemResult.bulkCreate = originals.practicalItemBulkCreate;
    models.Assessment.update = originals.assessmentUpdate;
    models.sequelize.transaction = originals.transaction;
    learningRepository.hasActiveModuleAssignment = originals.hasActiveModuleAssignment;
    learningRepository.hasModuleMentorAccess = originals.hasModuleMentorAccess;
    passingRulesService.getActivePassingRule = originals.getActivePassingRule;
    passingRulesService.ruleThresholds = originals.ruleThresholds;
    notificationService.publishEventForActiveAssignment = originals.publishEventForActiveAssignment;
  }
});
=======
// Default practical-evaluation lookups to "no module grants / no results" so
// finalization tests exercise the legacy practical path without a database.
learningRepository.listProgressForMentee = async () => [];
models.AssessmentPracticalResult.findAll = async () => [];
>>>>>>> d2fcc75724bf73d54ea5d5b8f69d3b538e4db94f

test('assessment status enum defines valid transitions', () => {
	assert.strictEqual(AssessmentStatus.DRAFT, 'draft');
	assert.strictEqual(AssessmentStatus.IN_REVIEW, 'in_review');
	assert.strictEqual(AssessmentStatus.FINALIZED, 'finalized');
	assert.strictEqual(AssessmentStatus.REVIEWED, 'reviewed');

	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.DRAFT, AssessmentStatus.IN_REVIEW), true);
	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.DRAFT, AssessmentStatus.DRAFT), true);
	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.DRAFT, AssessmentStatus.FINALIZED), true);
	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.IN_REVIEW, AssessmentStatus.FINALIZED), true);
	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.FINALIZED, AssessmentStatus.REVIEWED), true);
	assert.strictEqual(AssessmentStatus.isValidTransition(AssessmentStatus.REVIEWED, AssessmentStatus.DRAFT), false);
});

test('assessment validation rejects invalid IDs and missing required fields', () => {
	// Test that validation rules are defined
	assert.strictEqual(validator.assessmentIdValidation.length > 0, true);
	assert.strictEqual(validator.createAssessmentValidation.length > 0, true);
	assert.strictEqual(validator.updateAssessmentValidation.length > 0, true);
	assert.strictEqual(validator.setPreTestScoresValidation.length > 0, true);
	assert.strictEqual(validator.setChecklistItemsValidation.length > 0, true);
	assert.strictEqual(validator.addEvidenceValidation.length > 0, true);
	assert.strictEqual(validator.reviewAssessmentValidation.length > 0, true);
	assert.strictEqual(validator.listAssessmentsValidation.length > 0, true);
});

test('assessment service validates mentee and mentor roles before creation', async () => {
	const originals = {
		User: { ...models.User },
		Facility: { ...models.Facility },
		MentorshipCycle: { ...models.MentorshipCycle },
		Assignment: { ...models.Assignment },
		AssessmentCreate: models.Assessment.create,
	};

	models.User.findByPk = async (id) => {
		if (id === 1) return { id: 1, role: 'mentee' };
		if (id === 2) return { id: 2, role: 'mentor' };
		return null;
	};
	models.Facility.findByPk = async () => ({ id: 1, name: 'Test Facility' });
	models.MentorshipCycle.findByPk = async () => ({ id: 1, name: 'Cycle 1', status: 'active' });
	models.Assignment.findOne = async () => ({ id: 1, status: 'assigned' });
	models.Assessment.create = async (data) => ({ id: 10, updated_by: 2, ...data });

	try {
		const result = await service.createAssessment(
			{ mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 1 },
			{ id: 2, role: 'mentor' }
		);
		assert.strictEqual(result.mentee_id, 1);
		assert.strictEqual(result.mentor_id, 2);
		assert.strictEqual(result.status, 'draft');

		await assert.rejects(
			service.createAssessment({ mentee_id: 2, mentor_id: 1, facility_id: 1, cycle_id: 1 }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);

		await assert.rejects(
			service.createAssessment({ mentee_id: 1, mentor_id: 1, facility_id: 1, cycle_id: 1 }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		Object.assign(models.User, originals.User);
		Object.assign(models.Facility, originals.Facility);
		Object.assign(models.MentorshipCycle, originals.MentorshipCycle);
		Object.assign(models.Assignment, originals.Assignment);
		models.Assessment.create = originals.AssessmentCreate;
	}
});

test('assessment service enforces active assignment requirement', async () => {
	const originals = {
		User: { ...models.User },
		Facility: { ...models.Facility },
		MentorshipCycle: { ...models.MentorshipCycle },
		Assignment: { ...models.Assignment },
		Assessment: { ...models.Assessment },
		create: repository.create,
	};

	models.User.findByPk = async (id) => ({ id, role: id === 1 ? 'mentee' : 'mentor' });
	models.Facility.findByPk = async () => ({ id: 1, name: 'Test Facility' });
	models.MentorshipCycle.findByPk = async () => ({ id: 1, name: 'Cycle 1', status: 'active' });
	models.Assignment.findOne = async () => null;
	repository.create = async (data) => ({ id: 10, ...data });

	try {
		await assert.rejects(
			service.createAssessment({ mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 1 }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		Object.assign(models.User, originals.User);
		Object.assign(models.Facility, originals.Facility);
		Object.assign(models.MentorshipCycle, originals.MentorshipCycle);
		Object.assign(models.Assignment, originals.Assignment);
		Object.assign(models.Assessment, originals.Assessment);
		repository.create = originals.create;
	}
});

test('assessment service prevents mentees from updating assessments', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });
	repository.update = async () => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });

	try {
		await assert.rejects(
			service.updateAssessment(1, { feedback: 'Test' }, { id: 1, role: 'mentee' }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
	}
});

test('assessment service prevents updating finalized assessments', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized' });
	repository.update = async () => ({ id, status: 'finalized' });

	try {
		await assert.rejects(
			service.updateAssessment(1, { feedback: 'Test' }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
	}
});

test('assessment service does not require pre-test scores for finalization', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(result.id, 1);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment service calculates aggregate score on finalization', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 });
	models.AssessmentCriteriaScore.findAll = async () => [
		{ assessment_id: 1, criterion: 'Skill 1', score: 80 },
		{ assessment_id: 1, criterion: 'Skill 2', score: 90 },
		{ assessment_id: 1, criterion: 'Skill 3', score: 85 },
	];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.aggregate_score, 85);
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(updatePayload.finalized_at !== undefined, true);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment service requires prerequisites met for finalization', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: false });
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [];

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
	}
});

test('assessment service allows only admins to review assessments', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized' });
	repository.update = async () => ({ id, status: 'reviewed' });

	try {
		await assert.rejects(
			service.reviewAssessment(1, { feedback: 'Approved' }, { id: 2, role: 'mentor' }),
			{ statusCode: 403 }
		);

		await assert.rejects(
			service.reviewAssessment(1, { feedback: 'Approved' }, { id: 1, role: 'mentee' }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
	}
});

test('assessment service validates pre-test score values', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		destroy: models.AssessmentCriteriaScore.destroy,
		create: models.AssessmentCriteriaScore.create,
		transaction: models.sequelize.transaction,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentCriteriaScore.destroy = async () => {};
	models.AssessmentCriteriaScore.create = async () => {};
	models.sequelize.transaction = async (callback) => callback({});

	try {
		await assert.rejects(
			service.setPreTestScores(1, { pre_test_scores: [{ criterion: 'Skill 1', score: 150 }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);

		await assert.rejects(
			service.setPreTestScores(1, { pre_test_scores: [{ criterion: 'Skill 1', score: -10 }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);

		await assert.rejects(
			service.setPreTestScores(1, { pre_test_scores: [{ criterion: '', score: 80 }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentCriteriaScore.destroy = originals.destroy;
		models.AssessmentCriteriaScore.create = originals.create;
		models.sequelize.transaction = originals.transaction;
	}
});

test('assessment service validates checklist items', async () => {
	const originals = {
		findById: repository.findById,
		destroy: models.AssessmentChecklistItem.destroy,
		create: models.AssessmentChecklistItem.create,
		transaction: models.sequelize.transaction,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });
	models.AssessmentChecklistItem.destroy = async () => {};
	models.AssessmentChecklistItem.create = async () => {};
	models.sequelize.transaction = async (callback) => callback({});

	try {
		await assert.rejects(
			service.setChecklistItems(1, { checklist_items: [{ item: '', checked: true }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);

		await assert.rejects(
			service.setChecklistItems(1, { checklist_items: [{ item: 'Item 1', checked: 'yes' }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentChecklistItem.destroy = originals.destroy;
		models.AssessmentChecklistItem.create = originals.create;
		models.sequelize.transaction = originals.transaction;
	}
});

test('assessment service enforces facility scope for facility admins', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 5, status: 'draft' });
	repository.update = async () => ({ id, facility_id: 5, status: 'draft' });

	try {
		await assert.rejects(
			service.updateAssessment(1, { feedback: 'Test' }, { id: 10, role: 'facility_admin', facility_id: 1 }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
	}
});

test('assessment service prevents mentors from accessing other mentors assessments', async () => {
	const originals = {
		findWithIncludes: repository.findWithIncludes,
	};

	repository.findWithIncludes = async (id) => ({ id, mentee_id: 1, mentor_id: 5, facility_id: 1, status: 'draft' });

	try {
		await assert.rejects(
			service.getAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findWithIncludes = originals.findWithIncludes;
	}
});

test('assessment service prevents mentees from accessing other mentees assessments', async () => {
	const originals = {
		findWithIncludes: repository.findWithIncludes,
	};

	repository.findWithIncludes = async (id) => ({ id, mentee_id: 5, mentor_id: 2, facility_id: 1, status: 'draft' });

	try {
		await assert.rejects(
			service.getAssessment(1, { id: 1, role: 'mentee' }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findWithIncludes = originals.findWithIncludes;
	}
});

test('assessment finalization triggers progress snapshot creation', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		createSnapshotFromAssessment: progressService.createSnapshotFromAssessment,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 10, thematic_area_id: 15, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 10, thematic_area_id: 15, status: 'finalized', aggregate_score: 80, practical_passed: null, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();
	let snapshotCalled = false;
	let snapshotAssessment;
	let snapshotActor;
	progressService.createSnapshotFromAssessment = async (assessment, actor) => {
		snapshotCalled = true;
		snapshotAssessment = assessment;
		snapshotActor = actor;
	};

	try {
		await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(snapshotCalled, true);
		assert.strictEqual(snapshotAssessment.mentee_id, 1);
		assert.strictEqual(snapshotAssessment.facility_id, 1);
		assert.strictEqual(snapshotAssessment.cycle_id, 10);
		assert.strictEqual(snapshotAssessment.thematic_area_id, 15);
		assert.strictEqual(snapshotActor.id, 2);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		progressService.createSnapshotFromAssessment = originals.createSnapshotFromAssessment;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment draft updates do not trigger progress snapshots', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
		createSnapshotFromAssessment: progressService.createSnapshotFromAssessment,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });
	repository.update = async (id, data) => ({ id, ...data });
	let snapshotCalled = false;
	progressService.createSnapshotFromAssessment = async () => {
		snapshotCalled = true;
	};

	try {
		await service.updateAssessment(1, { feedback: 'Test feedback' }, { id: 2, role: 'mentor' });
		assert.strictEqual(snapshotCalled, false);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
		progressService.createSnapshotFromAssessment = originals.createSnapshotFromAssessment;
	}
});

test('failed snapshot creation does not fail assessment finalization', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		createSnapshotFromAssessment: progressService.createSnapshotFromAssessment,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 10, thematic_area_id: 15, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 10, thematic_area_id: 15, status: 'finalized', aggregate_score: 80, practical_passed: null, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();
	progressService.createSnapshotFromAssessment = async () => {
		throw new Error('Snapshot creation failed');
	};

	try {
		await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(updatePayload.aggregate_score, 80);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		progressService.createSnapshotFromAssessment = originals.createSnapshotFromAssessment;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment service prevents mentees from finalizing assessments', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 });
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 1, role: 'mentee' }),
			{ statusCode: 403 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
	}
});

test('practical checklist scoring validates score range 0-4', async () => {
	const originals = {
		findById: repository.findById,
		destroy: models.AssessmentChecklistItem.destroy,
		create: models.AssessmentChecklistItem.create,
		transaction: models.sequelize.transaction,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft' });
	models.AssessmentChecklistItem.destroy = async () => {};
	models.AssessmentChecklistItem.create = async () => {};
	models.sequelize.transaction = async (callback) => callback({});

	try {
		await assert.rejects(
			service.setChecklistItems(1, { checklist_items: [{ item: 'Item 1', checked: true, score: 5 }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);

		await assert.rejects(
			service.setChecklistItems(1, { checklist_items: [{ item: 'Item 1', checked: true, score: -1 }] }, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentChecklistItem.destroy = originals.destroy;
		models.AssessmentChecklistItem.create = originals.create;
		models.sequelize.transaction = originals.transaction;
	}
});

test('practical assessment passes when all required items score 3 or 4', async () => {
	const originals = {
		findById: repository.findById,
		findAllCriteria: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', aggregate_score: 85, practical_passed: true, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [
		{ assessment_id: 1, item: 'Item 1', checked: true, score: 3, required: true },
		{ assessment_id: 1, item: 'Item 2', checked: true, score: 4, required: true },
	];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.practical_passed, true);
		assert.strictEqual(updatePayload.status, 'finalized');
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAllCriteria;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('practical assessment fails when any required item scores 0, 1, or 2', async () => {
	const originals = {
		findById: repository.findById,
		findAllCriteria: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', aggregate_score: 85, practical_passed: false, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [
		{ assessment_id: 1, item: 'Item 1', checked: true, score: 4, required: true },
		{ assessment_id: 1, item: 'Item 2', checked: true, score: 2, required: true },
	];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.practical_passed, false);
		assert.strictEqual(updatePayload.status, 'finalized');
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAllCriteria;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('finalization rejects when required checklist item missing score', async () => {
	const originals = {
		findById: repository.findById,
		findAllCriteria: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 });
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [
		{ assessment_id: 1, item: 'Item 1', checked: true, score: null, required: true },
	];

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAllCriteria;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
	}
});

test('practical assessment cannot pass without required items', async () => {
	const originals = {
		findById: repository.findById,
		findAllCriteria: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', aggregate_score: 85, practical_passed: false, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [
		{ assessment_id: 1, item: 'Item 1', checked: true, score: 4, required: false },
	];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.practical_passed, false);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAllCriteria;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('optional checklist items do not affect practical pass/fail', async () => {
	const originals = {
		findById: repository.findById,
		findAllCriteria: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', aggregate_score: 85, practical_passed: true, finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [
		{ assessment_id: 1, item: 'Item 1', checked: true, score: 4, required: true },
		{ assessment_id: 1, item: 'Item 2', checked: true, score: 0, required: false },
	];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.practical_passed, true);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAllCriteria;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment finalization succeeds without any pre-test result', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(updatePayload.aggregate_score, null);
		assert.strictEqual(updatePayload.pre_test_score, null);
		assert.strictEqual(updatePayload.pre_test_passed, null);
		assert.ok(updatePayload.passing_rule_snapshot);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment finalization ignores null pre-test rubric scores', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [
		{ assessment_id: 1, criterion: 'Skill 1', score: 80 },
		{ assessment_id: 1, criterion: 'Skill 2', score: null },
	];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(updatePayload.aggregate_score, 80);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment finalization succeeds with an empty pre-test rubric', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		update: repository.update,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true, post_test_score: 80 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data, options) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();

	try {
		await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(updatePayload.aggregate_score, null);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		restoreRule();
	}
});

test('assessment finalization fails when prerequisites are not met', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: false });
	models.AssessmentCriteriaScore.findAll = async () => [{ assessment_id: 1, criterion: 'Skill 1', score: 80 }];
	models.AssessmentChecklistItem.findAll = async () => [];

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 400 }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
	}
});

test('assessment finalization accepts draft and triggers certificate issuance', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
		update: repository.update,
		issueCertificateForAssessment: certificatesService.issueCertificateForAssessment,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft', prerequisites_met: true, post_test_score: 80, practical_score: 4 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();
	let issuanceAssessment;
	let issuanceActor;
	certificatesService.issueCertificateForAssessment = async (assessment, actor) => {
		issuanceAssessment = assessment;
		issuanceActor = actor;
		return { status: 'issued', issued: true, certificate_id: 9, eligible: true };
	};

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(result.certificate_issuance.status, 'issued');
		assert.strictEqual(result.certificate_issuance.certificate_id, 9);
		assert.strictEqual(issuanceAssessment.id, 1);
		assert.strictEqual(issuanceActor.id, 2);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		certificatesService.issueCertificateForAssessment = originals.issueCertificateForAssessment;
		restoreRule();
	}
});

test('assessment finalization rejects a missing post-test score', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
	};

	repository.findById = async (id) => ({ id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'in_review', prerequisites_met: true });
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	const restoreRule = stubActivePassingRule();

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 400, code: 'POST_TEST_INCOMPLETE' }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		restoreRule();
	}
});

test('assessment finalization rejects pending module practical assessments', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		listProgressForMentee: learningRepository.listProgressForMentee,
		learningModuleFindAll: models.LearningModule.findAll,
		practicalResultFindAll: models.AssessmentPracticalResult.findAll,
		practicalChecklistFindAll: models.PracticalChecklist.findAll,
	};

	repository.findById = async (id) => ({
		id, mentee_id: 1, mentor_id: 2, facility_id: 1, cycle_id: 1, thematic_area_id: 1,
		status: 'in_review', prerequisites_met: true, post_test_score: 80,
	});
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	learningRepository.listProgressForMentee = async () => [{ module_id: 7 }];
	models.LearningModule.findAll = async () => [{ id: 7, title: 'Module A', thematic_area_id: 1 }];
	models.AssessmentPracticalResult.findAll = async () => [];
	models.PracticalChecklist.findAll = async () => [{ id: 5, module_id: 7, procedure: 'IV insertion', version: 1 }];
	const restoreRule = stubActivePassingRule();

	try {
		await assert.rejects(
			service.finalizeAssessment(1, { id: 2, role: 'mentor' }),
			{ statusCode: 400, code: 'PRACTICAL_INCOMPLETE' }
		);
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		learningRepository.listProgressForMentee = originals.listProgressForMentee;
		models.LearningModule.findAll = originals.learningModuleFindAll;
		models.AssessmentPracticalResult.findAll = originals.practicalResultFindAll;
		models.PracticalChecklist.findAll = originals.practicalChecklistFindAll;
		restoreRule();
	}
});

test('certificate issuance failure does not fail assessment finalization', async () => {
	const originals = {
		findById: repository.findById,
		findAll: models.AssessmentCriteriaScore.findAll,
		findAllChecklist: models.AssessmentChecklistItem.findAll,
		transaction: models.sequelize.transaction,
		AssessmentUpdate: models.Assessment.update,
		update: repository.update,
		issueCertificateForAssessment: certificatesService.issueCertificateForAssessment,
	};

	let findByIdCallCount = 0;
	repository.findById = async (id) => {
		findByIdCallCount++;
		if (findByIdCallCount === 1) {
			return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'draft', prerequisites_met: true, post_test_score: 80, practical_score: 4 };
		}
		return { id, mentee_id: 1, mentor_id: 2, facility_id: 1, status: 'finalized', finalized_at: new Date() };
	};
	models.AssessmentCriteriaScore.findAll = async () => [];
	models.AssessmentChecklistItem.findAll = async () => [];
	let updatePayload;
	models.Assessment.update = async (data) => {
		updatePayload = data;
		return [1];
	};
	models.sequelize.transaction = async (callback) => callback({});
	const restoreRule = stubActivePassingRule();
	certificatesService.issueCertificateForAssessment = async () => {
		throw new Error('PDF storage unavailable');
	};

	try {
		const result = await service.finalizeAssessment(1, { id: 2, role: 'mentor' });
		assert.strictEqual(updatePayload.status, 'finalized');
		assert.strictEqual(result.status, 'finalized');
		assert.strictEqual(result.certificate_issuance.status, 'failed');
		assert.strictEqual(result.certificate_issuance.issued, false);
		assert.strictEqual(result.certificate_issuance.code, 'CERTIFICATE_ISSUANCE_FAILED');
	} finally {
		repository.findById = originals.findById;
		models.AssessmentCriteriaScore.findAll = originals.findAll;
		models.AssessmentChecklistItem.findAll = originals.findAllChecklist;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		models.Assessment.update = originals.AssessmentUpdate;
		certificatesService.issueCertificateForAssessment = originals.issueCertificateForAssessment;
		restoreRule();
	}
});
