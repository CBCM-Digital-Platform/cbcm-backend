process.env.JWT_SECRET = 'learning-test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const validator = require('../../src/validators/learning.validator');
const service = require('../../src/services/learning.service');
const controller = require('../../src/controllers/learning.controller');
const repository = require('../../src/repositories/learning.repository');
const resourcesRepository = require('../../src/repositories/resources.repository');
const notificationService = require('../../src/services/notifications.service');
const NotificationType = require('../../src/enums/notification-type.enum');
const models = require('../../src/models');
const resourceProgressService = require('../../src/services/learning-resource-progress.service');
const LearningMaterialCategory = require('../../src/enums/learning-material-category.enum');
const moduleDto = require('../../src/dtos/response/module.response.dto');
const learningMapper = require('../../src/mappers/learning.mapper');

const restore = (target, key, value) => {
  target[key] = value;
};

test('learning module validation rejects empty titles and invalid ids', () => {
  assert.throws(() => validator.parseModule({ title: '   ' }), { statusCode: 400 });
  assert.throws(() => validator.parseModule({ title: 'Module 1', estimatedDurationMinutes: 'nope' }), { statusCode: 400 });
  assert.equal(validator.parseId('2', 'moduleId'), 2);
  assert.throws(() => validator.parseId('0', 'moduleId'), { statusCode: 400 });
	assert.deepEqual(validator.parseMenteeId({ mentee_id: '7' }), { menteeId: 7 });
});

test('module response mappings omit retired contents and quiz data', () => {
  const moduleRecord = {
    id: 5,
    title: 'Resource-backed module',
    description: 'Description',
    thematic_area_id: 3,
    protocol_summary: 'Protocol',
    status: 'published',
    order_number: 2,
    is_published: true,
    is_authorized: true,
    estimated_duration_minutes: 45,
    created_by: 7,
    updated_by: 8,
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-02T00:00:00.000Z',
    contents: [{ id: 12, title: 'Legacy article' }],
  };
  const dto = moduleDto.toModule(moduleRecord);
  assert.deepEqual(dto, {
    id: 5,
    title: 'Resource-backed module',
    description: 'Description',
    thematicAreaId: 3,
    protocolSummary: 'Protocol',
    status: 'published',
    orderNumber: 2,
    isPublished: true,
    isAuthorized: true,
    estimatedDurationMinutes: 45,
    createdBy: 7,
    updatedBy: 8,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  });
  const detail = learningMapper.toModuleDetail({
    ...moduleRecord,
    quizzes: [{ id: 9, module_id: 5, title: 'Knowledge check' }],
  });
  assert.equal(Object.hasOwn(detail, 'contents'), false);
  assert.equal(Object.hasOwn(detail, 'quizzes'), false);
});

test('module progress lookup honors the explicit cycle and does not silently reuse legacy null-cycle rows', async () => {
	const originalFindOne = models.LearningModuleProgress.findOne;
	const originalMentorPermissionFindOne = models.LearningModuleMentorPermission.findOne;
	const originalAssignmentFindOne = models.Assignment.findOne;
	const originalAssignmentFindAll = models.Assignment.findAll;
	const originalUserFindOne = models.User.findOne;
	const originalUserFindByPk = models.User.findByPk;
	const originalModuleFindByPk = models.LearningModule.findByPk;
	const originalCycleFacilityFindOne = models.CycleFacility.findOne;
	const originalCycleThematicAreaFindOne = models.CycleThematicArea.findOne;
	const seen = [];
	models.LearningModuleProgress.findOne = async ({ where }) => {
		seen.push(where);
    return where.cycle_id === 2
      ? { id: 77, mentee_id: 9, module_id: 4, cycle_id: 2, status: 'in_progress', completion_percentage: 40, assigned_by: 12 }
      : null;
	};
	models.LearningModuleMentorPermission.findOne = async () => ({ id: 1 });
	models.Assignment.findOne = async () => ({ id: 1 });
	models.Assignment.findAll = async () => [{ facility_id: 1, cycle_id: 2, thematic_area_id: 1 }];
	models.User.findOne = async (query) => {
		if (query && query.where && query.where.id === 12) return { id: 12, role: 'mentor' };
		if (query && query.where && query.where.id === 9) return { id: 9, role: 'mentee', facility_id: 1 };
		return { id: query?.where?.id, role: 'mentee', facility_id: 1 };
	};
	models.User.findByPk = async (id) => ({ id, role: Number(id) === 12 ? 'mentor' : 'mentee', facility_id: 1 });
	models.LearningModule.findByPk = async () => ({ id: 4, thematic_area_id: 1 });
	models.CycleFacility.findOne = async () => ({ id: 1 });
	models.CycleThematicArea.findOne = async () => ({ id: 1 });
	try {
		const progress = await repository.getModuleProgress({ menteeId: 9, moduleId: 4, cycleId: 2 });
		assert.ok(progress);
		assert.equal(seen[0].cycle_id, 2);
		assert.notEqual(seen[0].cycle_id, null);
    assert.equal(await repository.getModuleProgress({ menteeId: 9, moduleId: 4, cycleId: 3 }), null);
	    assert.equal(seen.length, 3, 'cycle lookup plus active-grant validation should use cycle-scoped rows only');
	    assert.equal(seen.some((where) => where.cycle_id === null), false, 'explicit cycle lookup must not issue a legacy null-cycle fallback query');
	} finally {
		models.LearningModuleProgress.findOne = originalFindOne;
		models.LearningModuleMentorPermission.findOne = originalMentorPermissionFindOne;
		models.Assignment.findOne = originalAssignmentFindOne;
		models.Assignment.findAll = originalAssignmentFindAll;
		models.User.findOne = originalUserFindOne;
		models.User.findByPk = originalUserFindByPk;
		models.LearningModule.findByPk = originalModuleFindByPk;
		models.CycleFacility.findOne = originalCycleFacilityFindOne;
		models.CycleThematicArea.findOne = originalCycleThematicAreaFindOne;
	}
});

test('resource progress resolves only valid cycle contexts and requires explicit selection when ambiguous', async () => {
  const originals = {
    userFindByPk: models.User.findByPk,
    assignmentFindAll: models.Assignment.findAll,
    cycleFacilityFindAll: models.CycleFacility.findAll,
    cycleThematicAreaFindAll: models.CycleThematicArea.findAll,
  };
  let assignments = [
    { facility_id: 1, cycle_id: 1, thematic_area_id: 3 },
    { facility_id: 2, cycle_id: 2, thematic_area_id: 3 },
  ];
  let facilityLinks = [{ cycle_id: 1, facility_id: 1 }, { cycle_id: 2, facility_id: 2 }];
  let thematicLinks = [{ cycle_id: 1, thematic_area_id: 3 }, { cycle_id: 2, thematic_area_id: 3 }];
  models.User.findByPk = async () => ({ id: 9, role: 'mentee' });
  models.Assignment.findAll = async () => assignments;
  models.CycleFacility.findAll = async () => facilityLinks;
  models.CycleThematicArea.findAll = async () => thematicLinks;
  const module = { id: 4, thematic_area_id: 3 };
  try {
    assert.equal((await resourceProgressService.resolveContext({ menteeId: 9, module, cycleId: 1 })).cycle_id, 1);
    assert.equal((await resourceProgressService.resolveContext({ menteeId: 9, module, cycleId: 2 })).cycle_id, 2);
    await assert.rejects(
      resourceProgressService.resolveContext({ menteeId: 9, module }),
      { statusCode: 400, code: 'AMBIGUOUS_CYCLE_CONTEXT' }
    );

    assignments = [assignments[0]];
    assert.equal((await resourceProgressService.resolveContext({ menteeId: 9, module })).cycle_id, 1);

    assignments = [{ facility_id: 99, cycle_id: 3, thematic_area_id: 3 }];
    facilityLinks = [{ cycle_id: 3, facility_id: 1 }];
    thematicLinks = [{ cycle_id: 3, thematic_area_id: 3 }];
    await assert.rejects(
      resourceProgressService.resolveContext({ menteeId: 9, module, cycleId: 3 }),
      { statusCode: 403 }
    );

    assignments = [{ facility_id: 1, cycle_id: 3, thematic_area_id: 3 }];
    facilityLinks = [{ cycle_id: 3, facility_id: 1 }];
    thematicLinks = [{ cycle_id: 3, thematic_area_id: 4 }];
    await assert.rejects(
      resourceProgressService.resolveContext({ menteeId: 9, module, cycleId: 3 }),
      { statusCode: 403 }
    );
  } finally {
    models.User.findByPk = originals.userFindByPk;
    models.Assignment.findAll = originals.assignmentFindAll;
    models.CycleFacility.findAll = originals.cycleFacilityFindAll;
    models.CycleThematicArea.findAll = originals.cycleThematicAreaFindAll;
  }
});

test('Resource progress calculation counts each required visible Resource once', () => {
	const resources = [
		{ id: 1, title: 'Manual', is_required: true, category: null },
		{ id: 2, title: 'Slides', is_required: true, category: 'PARTICIPANT_MANUAL' },
		{ id: 3, title: 'Exam', is_required: true, category: 'EXAMINATION' },
		{ id: 7, title: 'Video', is_required: true, category: null },
		{ id: 8, title: 'Audio', is_required: true, category: null },
		{ id: 4, title: 'Optional', is_required: false, category: null },
		{ id: 5, title: 'Guide', is_required: true, category: LearningMaterialCategory.FACILITATOR_GUIDE },
	];
	const assignments = [
		{ id: 1, resource_id: 1, assignment_status: 'active', completed_at: new Date(), assigned_at: new Date('2026-01-01') },
		{ id: 2, resource_id: 1, assignment_status: 'active', completed_at: new Date(), assigned_at: new Date('2026-01-01') },
		{ id: 3, resource_id: 2, assignment_status: 'completed', completed_at: null, assigned_at: new Date('2026-01-01') },
		{ id: 4, resource_id: 3, assignment_status: 'active', completed_at: new Date(), assigned_at: new Date('2026-01-01') },
	];
	const progress = resourceProgressService.calculateResourceProgress(resources, assignments);
	assert.equal(progress.totalRequiredResources, 3);
	assert.equal(progress.completedRequiredResources, 1);
	assert.equal(progress.incompleteRequiredResources, 2);
	assert.equal(progress.completionPercentage, 33);
	assert.equal(progress.resources.length, 3);
});

test('latest assignment overrides older completions and zero requirements remain at zero percent', () => {
	const resources = [{ id: 11, title: 'Manual', is_required: true, category: null }];
	const oldCompletion = {
		id: 1,
		resource_id: 11,
		assignment_status: 'completed',
		completed_at: new Date('2026-01-01'),
		assigned_at: new Date('2026-01-01'),
	};
	const newerRevocation = {
		id: 2,
		resource_id: 11,
		assignment_status: 'revoked',
		revoked_at: new Date('2026-02-01'),
		assigned_at: new Date('2026-02-01'),
	};
	assert.equal(resourceProgressService.calculateResourceProgress(resources, [
		newerRevocation, oldCompletion,
	]).completionPercentage, 0);
	assert.equal(resourceProgressService.calculateResourceProgress(resources, [
		{ ...oldCompletion, assigned_at: new Date('2026-02-01'), id: 3, assignment_status: 'active', completed_at: null },
		oldCompletion,
	]).completionPercentage, 0);
	assert.equal(resourceProgressService.calculateResourceProgress([], []).completionPercentage, 0);
});

test('Resource history protection recognizes legacy LearningContentProgress rows', async () => {
  const originalProgressCount = models.LearningModuleProgress.count;
  const originalContentProgressCount = models.LearningContentProgress.count;
  models.LearningModuleProgress.count = async () => 0;
  models.LearningContentProgress.count = async ({ where }) => {
    assert.equal(where.module_id, 31);
    return 1;
  };
  try {
    assert.equal(await resourcesRepository.hasModuleLearningHistory(31), true);
  } finally {
    models.LearningModuleProgress.count = originalProgressCount;
    models.LearningContentProgress.count = originalContentProgressCount;
  }
});

test('module deletion preserves legacy content and completion history', async () => {
  const originals = {
    transaction: models.sequelize.transaction,
    moduleFindByPk: models.LearningModule.findByPk,
    moduleProgressCount: models.LearningModuleProgress.count,
    contentProgressCount: models.LearningContentProgress.count,
    contentDestroy: models.LearningModuleContent.destroy,
    progressDestroy: models.LearningContentProgress.destroy,
    moduleProgressDestroy: models.LearningModuleProgress.destroy,
  };
  let legacyRowsDeleted = false;
  models.sequelize.transaction = async (callback) => callback({});
  models.LearningModule.findByPk = async () => ({ id: 32, destroy: async () => { legacyRowsDeleted = true; } });
  models.LearningModuleProgress.count = async () => 0;
  models.LearningContentProgress.count = async () => 1;
  models.LearningModuleContent.destroy = async () => { legacyRowsDeleted = true; };
  models.LearningContentProgress.destroy = async () => { legacyRowsDeleted = true; };
  models.LearningModuleProgress.destroy = async () => { legacyRowsDeleted = true; };
  try {
    await assert.rejects(repository.deleteModule(32), { statusCode: 409 });
    assert.equal(legacyRowsDeleted, false);
  } finally {
    models.sequelize.transaction = originals.transaction;
    models.LearningModule.findByPk = originals.moduleFindByPk;
    models.LearningModuleProgress.count = originals.moduleProgressCount;
    models.LearningContentProgress.count = originals.contentProgressCount;
    models.LearningModuleContent.destroy = originals.contentDestroy;
    models.LearningContentProgress.destroy = originals.progressDestroy;
    models.LearningModuleProgress.destroy = originals.moduleProgressDestroy;
  }
});

test('assigned mentors can grant and revoke whole-module access for their mentee', async () => {
	const originals = {
		getModuleById: repository.getModuleById,
		listActiveMentorMenteeContexts: repository.listActiveMentorMenteeContexts,
		isMentee: repository.isMentee,
		assignModuleToMentee: repository.assignModuleToMentee,
		revokeModuleAssignment: repository.revokeModuleAssignment,
	};
	const actor = { id: 4, role: 'mentor' };
	const progress = { id: 9, module_id: 3, mentee_id: 8, assigned_by: 4, status: 'not_started' };
	repository.getModuleById = async () => ({ id: 3, thematic_area_id: 5, status: 'published', is_published: true, is_authorized: true });
	repository.listActiveMentorMenteeContexts = async ({ mentorId, menteeId, thematicAreaId }) => (
		mentorId === 4 && menteeId === 8 && thematicAreaId === 5 ? [{ cycle_id: 6, thematic_area_id: 5 }] : []
	);
	repository.isMentee = async (menteeId) => menteeId === 8;
	repository.assignModuleToMentee = async (input) => ({ ...progress, ...input });
	repository.revokeModuleAssignment = async () => true;
	try {
		assert.deepEqual(await service.assignModuleToMentee({ moduleId: 3, menteeId: 8, actor }), { ...progress, moduleId: 3, menteeId: 8, mentorId: 4, cycleId: 6 });
		assert.deepEqual(await service.revokeModuleAssignment({ moduleId: 3, menteeId: 8, actor }), { revoked: true });
		await assert.rejects(service.assignModuleToMentee({ moduleId: 3, menteeId: 99, actor }), { statusCode: 403 });
	} finally {
		Object.assign(repository, originals);
	}
});

test('learning service rejects missing module ids and empty payloads', async () => {
  const original = repository.getModuleById;
  repository.getModuleById = async () => null;
  try {
    await assert.rejects(service.getModule(22), { statusCode: 404 });
    await assert.rejects(service.createModule({ title: '' }, { role: 'admin' }), { statusCode: 400 });
  } finally {
    repository.getModuleById = original;
  }
});

test('learning service ensures title trimming for create and update', async () => {
  const originalCreate = repository.createModule;
  const originalGet = repository.getModuleById;
  const originalDelete = repository.deleteModule;
  let createdPayload;
  let deletedModuleId;
  repository.createModule = async (payload) => {
    createdPayload = payload;
    return { id: 10, ...payload };
  };
  repository.deleteModule = async (moduleId) => {
    deletedModuleId = moduleId;
    return true;
  };
  repository.getModuleById = async (moduleId) => ({ id: moduleId, status: 'draft', is_published: false, is_authorized: false });

  try {
    const created = await service.createModule({ title: '  Intro to CBCM  ' }, { role: 'admin', id: 1 });
    assert.equal(created.title, 'Intro to CBCM');
    assert.deepEqual(createdPayload.title, 'Intro to CBCM');

    const originalUpdate = repository.updateModule;
    const originalNotification = notificationService.createNotifications;
    repository.updateModule = async (moduleId, payload) => {
      assert.equal(moduleId, 3);
      assert.equal(payload.title, 'Updated title');
      return { id: moduleId, title: 'Updated title' };
    };
    notificationService.createNotifications = async () => [];
    try {
      const updated = await service.updateModule(3, { title: '  Updated title  ' }, { role: 'admin' });
      assert.equal(updated.title, 'Updated title');
    } finally {
      repository.updateModule = originalUpdate;
      notificationService.createNotifications = originalNotification;
    }
    assert.equal(await service.deleteModule(3, { role: 'admin', id: 1 }), true);
    assert.equal(deletedModuleId, 3);
  } finally {
    repository.createModule = originalCreate;
    repository.getModuleById = originalGet;
    repository.deleteModule = originalDelete;
  }
});

test('published module creation always persists published and authorized flags', async () => {
  const originalCreate = repository.createModule;
  let createdPayload;
  repository.createModule = async (payload) => {
    createdPayload = payload;
    return { id: 44, ...payload };
  };
  try {
    await service.createModule({ title: 'Maternal Health', status: 'published' }, { role: 'admin', id: 1 });
    assert.equal(createdPayload.status, 'published');
    assert.equal(createdPayload.isPublished, true);
    assert.equal(createdPayload.isAuthorized, true);
  } finally {
    repository.createModule = originalCreate;
  }
});

test.skip('individual mentor permissions are intentionally disabled; access is thematic-area based', async () => {
  const originals = {
    isMentor: repository.isMentor,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    isModuleInFacilityScope: repository.isModuleInFacilityScope,
    getUserById: repository.getUserById,
    getModuleById: repository.getModuleById,
    grantModuleMentorPermission: repository.grantModuleMentorPermission,
  };
  const grantInputs = [];
  repository.isMentor = async () => true;
  repository.hasActiveMentorAssignment = async () => true;
  repository.isModuleInFacilityScope = async () => true;
  repository.getUserById = async (id) => ({ id, role: 'mentor', facility_id: 1 });
  repository.getModuleById = async () => ({
    id: 3,
    status: 'published',
    is_published: true,
    is_authorized: true,
  });
  repository.grantModuleMentorPermission = async (input) => {
    grantInputs.push(input);
    return input;
  };
  try {
    await service.grantModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      permission: LearningPermission.RESOURCES_VIEW,
      actor: { id: 2, role: 'facility_admin', facility_id: 1 },
    });
    assert.deepEqual(grantInputs, [
      {
        moduleId: 3,
        mentorId: 8,
        permission: LearningPermission.RESOURCES_VIEW,
        grantedBy: 2,
      },
      {
        moduleId: 3,
        mentorId: 8,
        permission: LearningPermission.MATERIALS_ASSIGN,
        grantedBy: 2,
      },
    ]);
    repository.getModuleById = async () => ({
      id: 3,
      status: 'draft',
      is_published: false,
      is_authorized: false,
    });
    await assert.rejects(service.grantModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      permission: LearningPermission.RESOURCES_VIEW,
      actor: { id: 2, role: 'facility_admin', facility_id: 1 },
    }), { statusCode: 409 });
  } finally {
    repository.getModuleById = originals.getModuleById;
  }
});

test.skip('individual mentor permissions are intentionally disabled; access is thematic-area based', async () => {
  const originals = {
    getModuleById: repository.getModuleById,
    isModuleInFacilityScope: repository.isModuleInFacilityScope,
    isMentor: repository.isMentor,
    getUserById: repository.getUserById,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    revokeModuleMentorAccess: repository.revokeModuleMentorAccess,
  };
  repository.getModuleById = async () => ({ id: 3, status: 'published', is_published: true, is_authorized: true });
  repository.isModuleInFacilityScope = async () => true;
  repository.isMentor = async () => true;
  repository.getUserById = async (id) => ({ id, role: 'mentor', facility_id: 1 });
  repository.hasActiveMentorAssignment = async () => true;
  repository.revokeModuleMentorAccess = async () => true;
  try {
    await assert.rejects(service.grantModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      permission: LearningPermission.RESOURCES_VIEW,
      actor: { id: 1, role: 'admin', facility_id: 1 },
    }), { statusCode: 403 });
    await assert.rejects(service.revokeModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      permission: LearningPermission.RESOURCES_VIEW,
      actor: { id: 1, role: 'admin', facility_id: 1 },
    }), { statusCode: 403 });
    await assert.rejects(service.grantModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      permission: LearningPermission.RESOURCES_VIEW,
      actor: { id: 8, role: 'mentor', facility_id: 1 },
    }), { statusCode: 403 });
    await service.revokeModuleMentorPermission({
      moduleId: 3,
      mentorId: 8,
      actor: { id: 2, role: 'facility_admin', facility_id: 1 },
    });
  } finally {
    Object.assign(repository, originals);
  }
});

test('mentors can open a published module through an active thematic-area assignment without a permission record', async () => {
  const originals = {
    getModuleById: repository.getModuleById,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    hasModuleMentorPermission: repository.hasModuleMentorPermission,
  };
  const module = {
    id: 3,
    thematic_area_id: 12,
    status: 'published',
    is_published: true,
    is_authorized: true,
  };
  repository.getModuleById = async (id) => ({
    ...module,
    id,
  });
  repository.hasActiveMentorAssignment = async ({ mentorId, moduleId }) => mentorId === 8 && moduleId === 3;
  repository.hasModuleMentorPermission = async () => false;
  try {
    const result = await service.getModule(3, { role: 'mentor', userId: 8 });
    assert.equal(result.id, 3);
    assert.equal(result.thematic_area_id, 12);
  } finally {
    Object.assign(repository, originals);
  }
});

test('mentor module listings include published modules for active thematic areas without grants', async () => {
  const originals = {
    listActiveMentorThematicAreaIds: repository.listActiveMentorThematicAreaIds,
    listModuleIdsForThematicAreas: repository.listModuleIdsForThematicAreas,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    listModules: repository.listModules,
    hasModuleMentorPermission: repository.hasModuleMentorPermission,
  };
  let listFilters;
  repository.listActiveMentorThematicAreaIds = async () => [12];
  repository.listModuleIdsForThematicAreas = async () => [3];
  repository.hasActiveMentorAssignment = async ({ mentorId, moduleId }) => mentorId === 8 && moduleId === 3;
  repository.hasModuleMentorPermission = async () => false;
  repository.listModules = async (filters) => {
    listFilters = filters;
    return [{
      id: 3,
      status: 'published',
      is_published: true,
      is_authorized: true,
    }];
  };
  try {
    const result = await service.listModules({}, { id: 8, role: 'mentor' });
    assert.deepEqual(result.map((module) => module.id), [3]);
    assert.deepEqual(listFilters.moduleIds, [3]);
    assert.equal(listFilters.publishedOnly, true);
    assert.equal(listFilters.authorizedOnly, true);
  } finally {
    Object.assign(repository, originals);
  }
});

test('inactive or ended thematic-area assignments prevent mentor listing and module detail access', async () => {
  const originals = {
    listActiveMentorThematicAreaIds: repository.listActiveMentorThematicAreaIds,
    listModuleIdsForThematicAreas: repository.listModuleIdsForThematicAreas,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    listModules: repository.listModules,
    getModuleById: repository.getModuleById,
    hasModuleMentorPermission: repository.hasModuleMentorPermission,
  };
  repository.listActiveMentorThematicAreaIds = async () => [];
  repository.listModuleIdsForThematicAreas = async () => [];
  repository.hasActiveMentorAssignment = async () => false;
  repository.listModules = async ({ moduleIds }) => moduleIds.length ? [{ id: 3 }] : [];
  repository.getModuleById = async () => ({
    id: 3,
    thematic_area_id: 12,
    status: 'published',
    is_published: true,
    is_authorized: true,
  });
  repository.hasModuleMentorPermission = async () => false;
  try {
    assert.deepEqual(await service.listModules({}, { id: 8, role: 'mentor' }), []);
    await assert.rejects(service.getModule(3, { id: 8, role: 'mentor' }), { statusCode: 403 });
  } finally {
    Object.assign(repository, originals);
  }
});

test('mentors can list eligible modules across multiple active thematic-area assignments', async () => {
  const originals = {
    listActiveMentorThematicAreaIds: repository.listActiveMentorThematicAreaIds,
    listModuleIdsForThematicAreas: repository.listModuleIdsForThematicAreas,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
    listModules: repository.listModules,
    hasModuleMentorPermission: repository.hasModuleMentorPermission,
  };
  let listFilters;
  repository.listActiveMentorThematicAreaIds = async () => [12, 13];
  repository.listModuleIdsForThematicAreas = async () => [3, 4, 5];
  repository.hasActiveMentorAssignment = async ({ moduleId }) => [3, 4].includes(moduleId);
  repository.listModules = async (filters) => {
    listFilters = filters;
    return [3, 4].map((id) => ({
      id,
      status: 'published',
      is_published: true,
      is_authorized: true,
    }));
  };
  repository.hasModuleMentorPermission = async () => false;
  try {
    const result = await service.listModules({}, { id: 8, role: 'mentor' });
    assert.deepEqual(result.map((module) => module.id), [3, 4]);
    assert.deepEqual(listFilters.moduleIds, [3, 4, 5]);
  } finally {
    Object.assign(repository, originals);
  }
});

test('different mentors receive only the published modules matching their own thematic areas', async () => {
  const originals = {
    listActiveMentorThematicAreaIds: repository.listActiveMentorThematicAreaIds,
    listModuleIdsForThematicAreas: repository.listModuleIdsForThematicAreas,
    listModules: repository.listModules,
  };
  repository.listActiveMentorThematicAreaIds = async (mentorId) => mentorId === 8 ? [12] : [13];
  repository.listModuleIdsForThematicAreas = async (areaIds) => areaIds.includes(12) ? [3] : [4];
  repository.listModules = async ({ moduleIds }) => moduleIds.map((id) => ({
    id,
    status: 'published',
    is_published: true,
    is_authorized: true,
  }));
  try {
    assert.deepEqual((await service.listModules({}, { id: 8, role: 'mentor' })).map((module) => module.id), [3]);
    assert.deepEqual((await service.listModules({}, { id: 9, role: 'mentor' })).map((module) => module.id), [4]);
  } finally {
    Object.assign(repository, originals);
  }
});

test('mentors cannot open unpublished or unauthorized modules despite active assignment', async () => {
  const originals = {
    getModuleById: repository.getModuleById,
    hasActiveMentorAssignment: repository.hasActiveMentorAssignment,
  };
  repository.getModuleById = async (id) => ({
    id,
    status: 'published',
    is_published: id !== 3,
    is_authorized: id !== 4,
  });
  repository.hasActiveMentorAssignment = async () => true;
  try {
    await assert.rejects(service.getModule(3, { id: 8, role: 'mentor' }), { statusCode: 403 });
    await assert.rejects(service.getModule(4, { id: 8, role: 'mentor' }), { statusCode: 403 });
  } finally {
    Object.assign(repository, originals);
  }
});

test('learning routes expose the required aliases and omit the undefined hint endpoint', () => {
  const router = require('../../src/routes/learning.routes');
  const registered = router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route.path}`));
  const expected = [
    'PUT /modules/:id',
    'GET /mentees/:menteeId/modules',
    'GET /modules/:id',
    'POST /modules',
    'PATCH /modules/:id',
    'DELETE /modules/:id',
    'GET /my/modules/:moduleId',
    'GET /my/modules/:moduleId/progress',
    'GET /my/modules/:moduleId/resources/progress',
    'POST /my/modules/:moduleId/confirm-completion',
    'POST /modules/:moduleId/resources/:resourceId/assignments',
    'GET /my/resources/:resourceId/content',
    'POST /my/resources/:resourceId/complete',
  ];
  for (const route of expected) assert.ok(registered.includes(route), `${route} should be registered`);
  assert.equal(registered.some((route) => /quiz|answer-key-applications/i.test(route)), false);
  assert.ok(registered.some((route) => route.includes('/modules/:moduleId/mentees/:menteeId/access')));
  const retiredRoutes = [
    'GET /modules/:moduleId/contents',
    'POST /modules/:moduleId/contents',
    'GET /modules/:moduleId/contents/:contentId',
    'PATCH /modules/:moduleId/contents/:contentId',
    'PUT /modules/:moduleId/contents/:contentId',
    'DELETE /modules/:moduleId/contents/:contentId',
    'GET /modules/:moduleId/contents/:contentId/file',
    'POST /modules/:moduleId/content-file',
    'GET /my/modules/:moduleId/contents/progress',
    'POST /my/modules/:moduleId/contents/:contentId/complete',
  ];
  for (const route of retiredRoutes) assert.ok(!registered.includes(route), `${route} should not be registered`);
  assert.equal(registered.some((route) => route.includes('/mentor-permissions')), false);
  assert.equal(registered.some((route) => route.includes('/modules/:moduleId/access')), false);
  assert.equal(typeof service.grantModuleAccess, 'undefined');
  assert.equal(typeof service.getModuleAccess, 'undefined');
  assert.equal(typeof service.revokeModuleAccess, 'undefined');
  assert.equal(typeof validator.parseAccessGrant, 'undefined');
  assert.equal(registered.some((route) => route.includes('/mentor-access')), false);
  assert.ok(!registered.some((route) => route.includes('/hint')));
});

test('learning publication patches change only the fields explicitly supplied', () => {
  assert.deepEqual(validator.parseModulePatch({ isAuthorized: true }), { isAuthorized: true });
  assert.throws(() => validator.parseModulePatch({}), { statusCode: 400 });
});

test('learning material structure migration preserves legacy content and enforces valid field combinations', async () => {
  const { Sequelize, DataTypes } = require('sequelize');
  const migration = require('../../src/database/migrations/20261105000000-add-learning-material-classification');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const queryInterface = sequelize.getQueryInterface();
  try {
    await queryInterface.createTable('learning_module_contents', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      title: DataTypes.STRING,
      file_id: DataTypes.INTEGER,
      content_url: DataTypes.STRING,
    });

    await queryInterface.bulkInsert('learning_module_contents', [{ title: 'Legacy content' }]);
    await migration.up(queryInterface, DataTypes);
    const columns = await queryInterface.describeTable('learning_module_contents');
    assert.ok(columns.category);
    assert.ok(columns.format);
    assert.ok(columns.assessment_stage);
    const [legacy] = await sequelize.query(
      'SELECT category, format, assessment_stage FROM learning_module_contents WHERE id = 1',
      { type: Sequelize.QueryTypes.SELECT }
    );
    assert.equal(legacy.category, null);
    assert.equal(legacy.format, null);
    assert.equal(legacy.assessment_stage, null);
    await queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Valid exam PDF',
      category: 'EXAMINATION',
      format: 'PDF',
      file_id: 1,
      assessment_stage: 'PRETEST',
    }]);
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Invalid exam',
      category: 'EXAMINATION',
      format: 'PDF',
      file_id: 1,
      assessment_stage: null,
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Invalid manual stage',
      category: 'PARTICIPANT_MANUAL',
      format: 'PDF',
      file_id: 1,
      assessment_stage: 'PRETEST',
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Ambiguous link',
      category: 'ANSWER_KEY',
      format: 'LINK',
      file_id: 1,
      content_url: 'https://example.test/key',
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Missing file',
      category: 'PARTICIPANT_MANUAL',
      format: 'PDF',
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Missing link',
      category: 'PARTICIPANT_MANUAL',
      format: 'LINK',
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Non-PDF examination',
      category: 'EXAMINATION',
      format: 'PPTX',
      file_id: 1,
      assessment_stage: 'PRETEST',
    }]));
    await assert.rejects(queryInterface.bulkInsert('learning_module_contents', [{
      title: 'Non-PDF answer key',
      category: 'ANSWER_KEY',
      format: 'VIDEO',
      file_id: 1,
    }]));
  } finally {
    await sequelize.close();
  }
});

test('learning completion confirmation rejects modules with unfinished required content', async () => {
  const originals = {
    getModuleById: repository.getModuleById,
		hasActiveResourceAssignmentForMenteeModule: repository.hasActiveResourceAssignmentForMenteeModule,
    confirmProgress: resourceProgressService.confirmProgress,
  };
  repository.getModuleById = async (id) => ({ id, status: 'published', is_published: true, is_authorized: true });
	repository.hasActiveResourceAssignmentForMenteeModule = async () => true;
  resourceProgressService.confirmProgress = async () => { throw { statusCode: 409 }; };
  try {
    await assert.rejects(
      service.confirmModuleCompletion({ menteeId: 4, moduleId: 8 }),
      { statusCode: 409 }
    );
  } finally {
    repository.getModuleById = originals.getModuleById;
		repository.hasActiveResourceAssignmentForMenteeModule = originals.hasActiveResourceAssignmentForMenteeModule;
    resourceProgressService.confirmProgress = originals.confirmProgress;
  }
});

test('confirmed module completion notifies the mentee and scoped active mentor after persistence', async () => {
  const originals = {
    getModuleById: repository.getModuleById,
    hasActiveResourceAssignmentForMenteeModule: repository.hasActiveResourceAssignmentForMenteeModule,
    confirmProgress: resourceProgressService.confirmProgress,
    publishEventForActiveAssignment: notificationService.publishEventForActiveAssignment,
  };
  const progress = { id: 45, status: 'completed', cycle_id: 3 };
  let event;
  repository.getModuleById = async (id) => ({
    id,
    title: 'Confirmed module',
    thematic_area_id: 2,
    status: 'published',
    is_published: true,
    is_authorized: true,
  });
  repository.hasActiveResourceAssignmentForMenteeModule = async () => true;
  resourceProgressService.confirmProgress = async () => ({
    progress,
    context: { facility_id: 4, cycle_id: 3, thematic_area_id: 2 },
  });
  notificationService.publishEventForActiveAssignment = async (value) => { event = value; return []; };
  try {
    const result = await service.confirmModuleCompletion({ menteeId: 7, moduleId: 8, cycleId: 3 });
    assert.equal(result, progress);
    assert.equal(event.eventType, 'batch.completed');
    assert.equal(event.eventKey, 'learning-module-progress:45:completed');
    assert.equal(event.referenceType, 'learning_module');
    assert.equal(event.referenceId, 8);
    assert.equal(event.menteeId, 7);
    assert.equal(event.facilityId, 4);
  } finally {
    repository.getModuleById = originals.getModuleById;
    repository.hasActiveResourceAssignmentForMenteeModule = originals.hasActiveResourceAssignmentForMenteeModule;
    resourceProgressService.confirmProgress = originals.confirmProgress;
    notificationService.publishEventForActiveAssignment = originals.publishEventForActiveAssignment;
  }
});

test('additive Learning migration creates missing progress and selected-option schema in memory', async () => {
  const { Sequelize, DataTypes } = require('sequelize');
  const migration = require('../../src/database/migrations/20261011100000-learning-content-progress');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const queryInterface = sequelize.getQueryInterface();
  const idColumn = { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true };
  try {
    await queryInterface.createTable('users', { id: idColumn });
    await queryInterface.createTable('learning_modules', { id: idColumn });
    await queryInterface.createTable('learning_module_contents', {
      id: idColumn,
      module_id: DataTypes.INTEGER,
    });
    await queryInterface.createTable('learning_module_progress', {
      id: idColumn,
      mentee_id: DataTypes.INTEGER,
      module_id: DataTypes.INTEGER,
    });
    await queryInterface.createTable('quizzes', { id: idColumn });
    await queryInterface.createTable('quiz_attempt_answers', { id: idColumn });
    await queryInterface.createTable('quiz_question_options', { id: idColumn });

    await migration.up(queryInterface, DataTypes);
    assert.ok((await queryInterface.describeTable('quizzes')).is_published);
    assert.ok((await queryInterface.describeTable('learning_content_progress')).content_id);
    assert.ok((await queryInterface.describeTable('quiz_attempt_answer_options')).option_id);
    assert.ok((await queryInterface.showIndex('learning_content_progress')).some((index) => index.unique));
    await assert.rejects(migration.down(queryInterface, DataTypes), /irreversible/);
  } finally {
    await sequelize.close();
  }
});

test('cycle progress migration preserves legacy rows and permits multiple NULL-cycle rows', async () => {
	const { Sequelize, DataTypes } = require('sequelize');
	const migration = require('../../src/database/migrations/20261114000000-cycle-scope-learning-module-progress');
	const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
	const queryInterface = sequelize.getQueryInterface();
	const idColumn = { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true };
	try {
		await queryInterface.createTable('mentorship_cycles', { id: idColumn });
		await queryInterface.createTable('learning_module_progress', {
			id: idColumn,
			mentee_id: DataTypes.INTEGER,
			module_id: DataTypes.INTEGER,
			status: DataTypes.STRING,
		});
		await queryInterface.addIndex('learning_module_progress', ['mentee_id', 'module_id'], {
			unique: true,
			name: 'uq_learning_module_progress_mentee_module',
		});
		await queryInterface.bulkInsert('learning_module_progress', [{
			mentee_id: 7,
			module_id: 3,
			status: 'completed',
		}]);
		await queryInterface.bulkInsert('mentorship_cycles', [{ id: 1 }]);

		await migration.up(queryInterface, DataTypes);
		assert.ok((await queryInterface.describeTable('learning_module_progress')).cycle_id);
		const [legacy] = await sequelize.query(
			'SELECT cycle_id, status FROM learning_module_progress WHERE mentee_id = 7 AND module_id = 3',
			{ type: Sequelize.QueryTypes.SELECT }
		);
		assert.equal(legacy.cycle_id, null);
		assert.equal(legacy.status, 'completed');
		await queryInterface.bulkInsert('learning_module_progress', [
			{ mentee_id: 7, module_id: 3, cycle_id: null, status: 'in_progress' },
			{ mentee_id: 7, module_id: 3, cycle_id: 1, status: 'not_started' },
		]);
		await assert.rejects(sequelize.query(
			"INSERT INTO learning_module_progress (mentee_id, module_id, cycle_id, status) VALUES (7, 3, 1, 'completed')"
		));
		const indexes = await queryInterface.showIndex('learning_module_progress');
		assert.ok(indexes.some((index) => index.unique
			&& index.fields.map((field) => field.attribute || field.name).join(',') === 'mentee_id,module_id,cycle_id'));
		await assert.rejects(migration.down(queryInterface, DataTypes), /irreversible/);
	} finally {
		await sequelize.close();
	}
});

test('learning authorization migration adds a non-null false default without losing existing modules', async () => {
  const { Sequelize, DataTypes } = require('sequelize');
  const migration = require('../../src/database/migrations/20261012100000-learning-material-authorization');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const queryInterface = sequelize.getQueryInterface();
  const idColumn = { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true };

  try {
    await queryInterface.createTable('users', { id: idColumn });
    await queryInterface.createTable('learning_modules', {
      id: idColumn,
      title: DataTypes.STRING,
    });
    await queryInterface.createTable('learning_module_contents', {
      id: idColumn,
      title: DataTypes.STRING,
    });
    await queryInterface.createTable('quizzes', { id: idColumn });
    await queryInterface.createTable('learning_module_progress', { id: idColumn });
    await queryInterface.bulkInsert('learning_modules', [{ title: 'Existing module' }]);
    await queryInterface.bulkInsert('learning_module_contents', [{ title: 'Existing content' }]);

    await migration.up(queryInterface, DataTypes);

    const moduleColumns = await queryInterface.describeTable('learning_modules');
    const contentColumns = await queryInterface.describeTable('learning_module_contents');
    assert.equal(moduleColumns.is_authorized.allowNull, false);
    assert.equal(contentColumns.is_published.allowNull, false);
    assert.equal(contentColumns.is_authorized.allowNull, false);
    const [existingModule] = await sequelize.query(
      'SELECT is_authorized FROM learning_modules WHERE id = 1',
      { type: Sequelize.QueryTypes.SELECT }
    );
    const [existingContent] = await sequelize.query(
      'SELECT is_published, is_authorized FROM learning_module_contents WHERE id = 1',
      { type: Sequelize.QueryTypes.SELECT }
    );
    assert.equal(Boolean(existingModule.is_authorized), false);
    assert.equal(Boolean(existingContent.is_published), false);
    assert.equal(Boolean(existingContent.is_authorized), false);
  } finally {
    await sequelize.close();
  }
});

test('learning mentor-access migration creates indexed mentor grants without altering module data', async () => {
  const { Sequelize, DataTypes } = require('sequelize');
  const migration = require('../../src/database/migrations/20261017100000-learning-module-mentor-access');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const queryInterface = sequelize.getQueryInterface();
  const idColumn = { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true };

  try {
    await queryInterface.createTable('users', { id: idColumn });
    await queryInterface.createTable('learning_modules', { id: idColumn, title: DataTypes.STRING });
    await queryInterface.bulkInsert('learning_modules', [{ title: 'Existing module' }]);
    await migration.up(queryInterface, DataTypes);

    const columns = await queryInterface.describeTable('learning_module_mentor_access');
    const indexes = await queryInterface.showIndex('learning_module_mentor_access');
    assert.ok(columns.module_id);
    assert.ok(columns.mentor_id);
    assert.ok(columns.granted_by);
    assert.ok(indexes.some((index) => index.unique
      && index.fields.map((field) => field.attribute || field.name).join(',') === 'module_id,mentor_id'));
    assert.equal(await queryInterface.rawSelect('learning_modules', { where: { id: 1 } }, 'id'), 1);
    await assert.rejects(migration.down(queryInterface, DataTypes), /irreversible/);
  } finally {
    await sequelize.close();
  }
});

test('learning mentor-permissions migration creates indexed permission grants and migrates legacy access', async () => {
  const { Sequelize, DataTypes } = require('sequelize');
  const migration = require('../../src/database/migrations/20261018100000-learning-module-mentor-permissions');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const queryInterface = sequelize.getQueryInterface();
  const idColumn = { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true };

  try {
    await queryInterface.createTable('users', { id: idColumn });
    await queryInterface.bulkInsert('users', [
      { id: 2 },
      { id: 5 },
    ]);
    await queryInterface.createTable('learning_modules', { id: idColumn, title: DataTypes.STRING });
    await queryInterface.createTable('learning_module_mentor_access', {
      id: idColumn,
      module_id: DataTypes.INTEGER,
      mentor_id: DataTypes.INTEGER,
      granted_by: DataTypes.INTEGER,
      granted_at: DataTypes.DATE,
      revoked_at: DataTypes.DATE,
    });
    await queryInterface.bulkInsert('learning_modules', [{ title: 'Existing module' }]);
    await queryInterface.bulkInsert('learning_module_mentor_access', [{
      module_id: 1,
      mentor_id: 5,
      granted_by: 2,
      granted_at: new Date(),
      revoked_at: null,
    }]);

    await migration.up(queryInterface, DataTypes);

    const columns = await queryInterface.describeTable('learning_module_mentor_permissions');
    assert.ok(columns.module_id);
    assert.ok(columns.mentor_id);
    assert.ok(columns.permission);
    assert.ok(columns.granted_by);
    assert.ok(columns.revoked_by);
    assert.ok(columns.revoked_at);

    const migrated = await sequelize.query(
      'SELECT module_id, mentor_id, permission, granted_by FROM learning_module_mentor_permissions WHERE module_id = 1',
      { type: Sequelize.QueryTypes.SELECT }
    );
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].mentor_id, 5);
    assert.equal(migrated[0].permission, 'learning.resources.view');
    await assert.rejects(migration.down(queryInterface, DataTypes), /irreversible/);
  } finally {
    await sequelize.close();
  }
});
