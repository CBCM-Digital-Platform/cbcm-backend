'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const service = require('../../src/services/learning.service');
const repository = require('../../src/repositories/learning.repository');
const Role = require('../../src/enums/role.enum');
const models = require('../../src/models');

const mentor = { id: 11, role: Role.MENTOR, facility_id: 4 };
const moduleRecord = { id: 7, thematic_area_id: 3, status: 'published', is_published: true, is_authorized: true };
const context = { facility_id: 4, cycle_id: 18, thematic_area_id: 3 };

async function withStubs(stubs, run) {
	const originals = Object.fromEntries(Object.keys(stubs).map((key) => [key, repository[key]]));
	Object.assign(repository, stubs);
	try {
		await run();
	} finally {
		Object.assign(repository, originals);
	}
}

test('mentor grants a published module for the resolved active cycle', async () => {
	let saved;
	await withStubs({
		getModuleById: async () => moduleRecord,
		isMentee: async () => true,
		listActiveMentorMenteeContexts: async () => [context],
		assignModuleToMentee: async (input) => (saved = input),
	}, async () => {
		await service.assignModuleToMentee({ moduleId: 7, menteeId: 22, actor: mentor });
	});
	assert.deepEqual(saved, { moduleId: 7, menteeId: 22, mentorId: 11, cycleId: 18 });
});

test('mentor cannot grant a module to a mentee without an active matching thematic assignment', async () => {
	await withStubs({
		getModuleById: async () => moduleRecord,
		isMentee: async () => true,
		listActiveMentorMenteeContexts: async () => [],
	}, async () => {
		await assert.rejects(service.assignModuleToMentee({ moduleId: 7, menteeId: 22, actor: mentor }), { statusCode: 403 });
	});
});

test('mentor cannot grant a module from a different thematic area', async () => {
	await withStubs({
		getModuleById: async () => moduleRecord,
		isMentee: async () => true,
		listActiveMentorMenteeContexts: async () => [{ ...context, thematic_area_id: 99 }],
	}, async () => {
		await assert.rejects(service.assignModuleToMentee({ moduleId: 7, menteeId: 22, actor: mentor }), { statusCode: 403 });
	});
});

test('unpublished modules are rejected before creating a grant', async () => {
	await withStubs({
		getModuleById: async () => ({ ...moduleRecord, is_published: false }),
		isMentee: async () => true,
		listActiveMentorMenteeContexts: async () => [context],
	}, async () => {
		await assert.rejects(service.assignModuleToMentee({ moduleId: 7, menteeId: 22, actor: mentor }), { statusCode: 409 });
	});
});

test('ambiguous active cycles are rejected with an error message', async () => {
	await withStubs({
		getModuleById: async () => moduleRecord,
		isMentee: async () => true,
		listActiveMentorMenteeContexts: async () => [context, { ...context, cycle_id: 19 }],
	}, async () => {
		await assert.rejects(service.assignModuleToMentee({ moduleId: 7, menteeId: 22, actor: mentor }), { code: 'AMBIGUOUS_CYCLE_CONTEXT' });
	});
});

test('validator rejects cycleId in request body', () => {
	const validator = require('../../src/validators/learning.validator');
	assert.throws(() => validator.parseModuleAccess({ cycleId: 18 }), { message: /cycleId must not be provided/ });
	assert.throws(() => validator.parseModuleAccess({ cycle_id: 18 }), { message: /cycleId must not be provided/ });
	assert.doesNotThrow(() => validator.parseModuleAccess({}));
	assert.doesNotThrow(() => validator.parseModuleAccess({ otherField: 'value' }));
});

test('only the granting mentor sees their active module mentees', async () => {
	const grants = [
		{ id: 1, assigned_by: 11, status: 'not_started' },
		{ id: 2, assigned_by: 99, status: 'not_started' },
	];
	await withStubs({
		getModuleById: async () => moduleRecord,
		hasActiveMentorAssignment: async () => true,
		listModuleProgress: async () => grants,
	}, async () => {
		assert.deepEqual(await service.listModuleMentees({ moduleId: 7, actor: mentor }), [grants[0]]);
	});
});

test('revocation is scoped to the resolved cycle and mentor', async () => {
	let revoked;
	await withStubs({
		getModuleById: async () => moduleRecord,
		listActiveMentorMenteeContexts: async () => [context],
		revokeModuleAssignment: async (input) => (revoked = input, true),
	}, async () => {
		await service.revokeModuleAssignment({ moduleId: 7, menteeId: 22, actor: mentor });
	});
	assert.deepEqual(revoked, { moduleId: 7, menteeId: 22, mentorId: 11, cycleId: 18 });
});

test('repeated grants are idempotent and keep one active mentee/module/cycle row', async () => {
	const model = require('../../src/models').LearningModuleProgress;
	const original = model.findOrCreate;
	const existing = { id: 5, assigned_by: 11, status: 'in_progress', access_revoked_at: null };
	let findOrCreateCalls = 0;
	model.findOrCreate = async () => { findOrCreateCalls += 1; return [existing, false]; };
	try {
		const result = await repository.assignModuleToMentee({ moduleId: 7, menteeId: 22, mentorId: 11, cycleId: 18 });
		assert.equal(result, existing);
		assert.equal(findOrCreateCalls, 1);
	} finally {
		model.findOrCreate = original;
	}
});

test('module access routes use mentor RBAC and retain the existing mentee lookup route', () => {
	const router = require('../../src/routes/learning.routes');
	const routes = router.stack.filter((layer) => layer.route).map((layer) => ({
		path: layer.route.path,
		methods: Object.keys(layer.route.methods),
	}));
	for (const [method, path] of [
		['post', '/modules/:moduleId/mentees/:menteeId/access'],
		['get', '/modules/:moduleId/mentees'],
		['get', '/mentees/:menteeId/modules'],
		['delete', '/modules/:moduleId/mentees/:menteeId/access'],
	]) assert.ok(routes.some((route) => route.path === path && route.methods.includes(method)));
});

test('module grants expose eligible resources, preserve required completion progress, and revoke access', async () => {
	await models.sequelize.sync({ force: true });
	const admin = await models.User.create({ full_name: 'Access Admin', email: 'access-admin@test.example', role: 'admin', status: 'active' });
	const facility = await models.Facility.create({ id: 1, name: 'Access Facility', type: 'Hospital' });
	const mentorUser = await models.User.create({ full_name: 'Access Mentor', email: 'access-mentor@test.example', role: 'mentor', status: 'active', facility_id: 1 });
	const mentee = await models.User.create({ full_name: 'Access Mentee', email: 'access-mentee@test.example', role: 'mentee', status: 'active', facility_id: 1 });
	const cycle = await models.MentorshipCycle.create({ id: 18, name: 'Access Cycle', status: 'active' });
	const thematicArea = await models.ThematicArea.create({ id: 3, code: 'ACCESS', name: 'Access scope' });
	await models.CycleFacility.create({ cycle_id: cycle.id, facility_id: facility.id });
	await models.CycleThematicArea.create({ cycle_id: cycle.id, thematic_area_id: thematicArea.id });
	await models.Assignment.create({
		mentor_id: mentorUser.id,
		mentee_id: mentee.id,
		facility_id: facility.id,
		cycle_id: cycle.id,
		thematic_area_id: thematicArea.id,
		status: 'active',
		assigned_by: admin.id,
		assigned_at: new Date(),
	});
	const module = await models.LearningModule.create({
		title: 'Module Access Test',
		thematic_area_id: thematicArea.id,
		status: 'published',
		is_published: true,
		is_authorized: true,
	});
	const learnerResource = await models.Resource.create({
		title: 'Eligible resource', type: 'pdf', category: 'POWERPOINT_PRESENTATION',
		thematic_area_id: thematicArea.id, module_id: module.id, is_required: true,
	});
	const resourcesService = require('../../src/services/resources.service');
	const mentorActor = { id: mentorUser.id, role: Role.MENTOR, facility_id: facility.id };
	const menteeActor = { id: mentee.id, role: Role.MENTEE, facility_id: facility.id };
	try {
		await service.assignModuleToMentee({ moduleId: module.id, menteeId: mentee.id, actor: mentorActor });
		const listedModules = await service.getMyModules(mentee.id);
		assert.ok(listedModules.some((record) => Number(record.module_id) === Number(module.id)));
		const listedResources = await resourcesService.listResources({}, menteeActor);
		assert.ok(listedResources.items.some((resource) => Number(resource.id) === Number(learnerResource.id)));
		const beforeCompletion = await require('../../src/services/learning-resource-progress.service').getProgress({ menteeId: mentee.id, module, cycleId: cycle.id });
		assert.equal(beforeCompletion.incompleteRequiredResources, 1);
		await resourcesService.completeMyResourceAssignment(learnerResource.id, cycle.id, menteeActor);
		const completed = await require('../../src/services/learning-resource-progress.service').getProgress({ menteeId: mentee.id, module, cycleId: cycle.id });
		assert.equal(completed.incompleteRequiredResources, 0);
		await service.revokeModuleAssignment({ moduleId: module.id, menteeId: mentee.id, actor: mentorActor });
		await assert.rejects(resourcesService.getResource(learnerResource.id, menteeActor), { statusCode: 403 });
		assert.equal((await service.getMyModules(mentee.id)).some((record) => Number(record.module_id) === Number(module.id)), false);
		assert.equal((await require('../../src/services/learning-resource-progress.service').getProgress({ menteeId: mentee.id, module, cycleId: cycle.id })).incompleteRequiredResources, 0);
	} finally {
		await models.sequelize.sync({ force: true });
	}
});
