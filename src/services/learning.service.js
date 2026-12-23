const repository = require('../repositories/learning.repository');
const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const { SYSTEM_ADMIN_ROLES } = require('../constants/roles.constants');
const notificationService = require('./notifications.service');
const aiMaterialIngestion = require('./ai-material-ingestion.service');
const resourceProgressService = require('./learning-resource-progress.service');
const { Op } = require('sequelize');

const normalizeRole = (role) => String(role || '').toLowerCase();
const isSystemAdmin = (role) => SYSTEM_ADMIN_ROLES.includes(normalizeRole(role));
const isFacilityAdmin = (role) => normalizeRole(role) === Role.FACILITY_ADMIN;
const isModulePublishedAndAuthorized = (module) => (
	Boolean(module.is_published)
	&& Boolean(module.is_authorized)
	&& String(module.status).toLowerCase() === 'published'
);
const actorUserId = (actor = {}) => actor.id ?? actor.userId;

const normalizePublicationPayload = (payload = {}) => {
	const status = String(payload.status || '').toLowerCase();
	if (status === 'published') {
		return { ...payload, status: 'published', isPublished: true, isAuthorized: true };
	}
	if (status === 'draft') {
		return { ...payload, status: 'draft', isPublished: false, isAuthorized: false };
	}
	return payload;
};

const ensureModule = async (moduleId) => {
	const module = await repository.getModuleById(moduleId);
	if (!module) throw new AppError('Learning module not found.', 404, 'NOT_FOUND');
	return module;
};

const assertFacilityAdminModuleScope = async (module, actor) => {
	if (!isFacilityAdmin(actor?.role)
		|| !(await repository.isModuleInFacilityScope({ moduleId: module.id, facilityId: actor.facility_id }))) {
		throw new AppError('You do not have permission to access this learning module.', 403, 'FORBIDDEN');
	}
};

const assertSystemAdminModuleManagement = (actor) => {
	if (!isSystemAdmin(actor?.role)) {
		throw new AppError('Only system administrators can manage learning modules.', 403, 'FORBIDDEN');
	}
};

const listModules = async (filters = {}, actor = {}) => {
	let moduleIds = filters.moduleIds;
	if (isFacilityAdmin(actor.role)) {
		moduleIds = await repository.listModuleIdsForFacility(actor.facility_id);
	} else if (normalizeRole(actor.role) === Role.MENTOR || filters.mentorId) {
		const mentorId = normalizeRole(actor.role) === Role.MENTOR ? actor.id : filters.mentorId;
		const thematicAreaIds = await repository.listActiveMentorThematicAreaIds(mentorId);
		if (thematicAreaIds.length === 0) {
			moduleIds = [];
		} else {
			moduleIds = await repository.listModuleIdsForThematicAreas(thematicAreaIds);
		}
		filters = { ...filters, publishedOnly: true, authorizedOnly: true };
	} else if (normalizeRole(actor.role) === Role.MENTEE) {
		moduleIds = [];
	}
	return repository.listModules({ ...filters, moduleIds });
};

const assertMenteeHasModuleAccess = async ({ menteeId, moduleId, cycleId }) => {
	const hasAssignedResource = await repository.hasActiveResourceAssignmentForMenteeModule(menteeId, moduleId, cycleId);
	const moduleGrants = cycleId == null
		? await repository.listActiveModuleAssignments({ menteeId, moduleId })
		: [await repository.hasActiveModuleAssignment({ menteeId, moduleId, cycleId })].filter(Boolean);
	if (!hasAssignedResource && !moduleGrants.length) {
		throw new AppError('Module access has not been granted.', 403, 'FORBIDDEN');
	}
};

const assertModuleAvailableToLearner = async ({ module, role, userId }) => {
	if (!isModulePublishedAndAuthorized(module)) {
		throw new AppError('This learning module is not published and authorized.', 403, 'FORBIDDEN');
	}
	if (normalizeRole(role) === Role.MENTOR) {
		if (!(await repository.hasActiveMentorAssignment({ mentorId: userId, moduleId: module.id }))) {
			throw new AppError('You are not assigned to this module thematic area.', 403, 'FORBIDDEN');
		}
	}
	if (normalizeRole(role) === Role.MENTEE) {
		await assertMenteeHasModuleAccess({ menteeId: userId, moduleId: module.id });
	}
};

const getModule = async (moduleId, actor = {}) => {
	const module = await ensureModule(moduleId);
	if (isFacilityAdmin(actor.role)) {
		await assertFacilityAdminModuleScope(module, actor);
		return module;
	}
	if (!isSystemAdmin(actor.role)) {
		await assertModuleAvailableToLearner({ module, role: actor.role, userId: actorUserId(actor) });
		return repository.getModuleById(moduleId, { learnerVisible: true });
	}
	return module;
};

const createModule = async (payload = {}, actor) => {
	assertSystemAdminModuleManagement(actor);
	if (!payload.title || !String(payload.title).trim()) {
		throw new AppError('title is required.', 400, 'VALIDATION_ERROR');
	}
	return repository.createModule(normalizePublicationPayload({ ...payload, title: String(payload.title).trim() }));
};

const updateModule = async (moduleId, payload = {}, actor) => {
	const previousModule = await ensureModule(moduleId);
	assertSystemAdminModuleManagement(actor);
	if (payload.title !== undefined) {
		const trimmedTitle = String(payload.title).trim();
		if (!trimmedTitle) throw new AppError('title cannot be empty.', 400, 'VALIDATION_ERROR');
		payload = { ...payload, title: trimmedTitle };
	}
	payload = normalizePublicationPayload(payload);
	const module = await repository.updateModule(moduleId, payload);
	// Module publication state gates AI retrieval of its resources; keep the
	// knowledge base in sync whenever a module is updated.
	aiMaterialIngestion.scheduleModuleSync(moduleId);
	if (!isModulePublishedAndAuthorized(previousModule) && isModulePublishedAndAuthorized(module)) {
		await notificationService.publishEventSafely({
			eventType: 'learning.module_access_granted',
			eventKey: `learning-module:${moduleId}:published`,
			referenceType: 'learning_module',
			referenceId: moduleId,
			thematicAreaId: module.thematic_area_id,
			facilityIds: [module.facility_id].filter(Boolean),
		});
	}
	return module;
};

const deleteModule = async (moduleId, actor) => {
	await ensureModule(moduleId);
	assertSystemAdminModuleManagement(actor);
	const result = await repository.deleteModule(moduleId);
	aiMaterialIngestion.scheduleModuleSync(moduleId);
	return result;
};

const getMyModules = async (menteeId) => {
	const [resourceModules, moduleGrants] = await Promise.all([
		repository.listResourceAssignedModulesForMentee(menteeId),
		repository.listProgressForMentee(menteeId),
	]);
	const merged = new Map();
	for (const record of [...resourceModules, ...moduleGrants]) {
		const key = `${record.module_id}:${record.cycle_id ?? 'legacy'}`;
		if (!merged.has(key)) merged.set(key, record);
	}
	return [...merged.values()];
};

const resolveMentorModuleContext = async ({ module, menteeId, mentorId, cycleId }) => {
	if (!module.thematic_area_id) {
		throw new AppError('This learning module is not linked to a thematic area.', 409, 'INVALID_MODULE_SCOPE');
	}
	const contexts = await repository.listActiveMentorMenteeContexts({
		mentorId,
		menteeId,
		thematicAreaId: module.thematic_area_id,
	});
	const matching = contexts.filter((context) => Number(context.thematic_area_id) === Number(module.thematic_area_id));
	if (!matching.length) {
		throw new AppError('You are not actively assigned to this mentee for the module thematic area.', 403, 'FORBIDDEN');
	}
	if (cycleId != null) {
		const selected = matching.filter((context) => Number(context.cycle_id) === Number(cycleId));
		if (!selected.length) {
			throw new AppError('The specified cycle does not match any active mentor-mentee assignment for this module.', 403, 'FORBIDDEN');
		}
		if (selected.length > 1) {
			throw new AppError('Multiple active mentorship cycles match this module and mentee; provide cycleId.', 400, 'AMBIGUOUS_CYCLE_CONTEXT');
		}
		return selected[0];
	}
	if (matching.length > 1) {
		throw new AppError('Multiple active mentorship cycles match this module and mentee; provide cycleId.', 400, 'AMBIGUOUS_CYCLE_CONTEXT');
	}
	return matching[0];
};

const assertMentorCanAccessMentee = async ({ mentorId, menteeId, moduleId }) => {
	if (!(await repository.hasActiveMentorAssignment({ mentorId, menteeId, moduleId }))) {
		throw new AppError('You are not assigned to this mentee.', 403, 'FORBIDDEN');
	}
};

const assignModuleToMentee = async ({ moduleId, menteeId, cycleId, actor }) => {
	if (normalizeRole(actor?.role) !== Role.MENTOR) {
		throw new AppError('Mentor role required.', 403, 'FORBIDDEN');
	}
	const module = await ensureModule(moduleId);
	if (!isModulePublishedAndAuthorized(module)) {
		throw new AppError('Only published and authorized modules can be assigned.', 409, 'CONFLICT');
	}
	const context = await resolveMentorModuleContext({ module, menteeId, mentorId: actor.id, cycleId: null });
	if (!(await repository.isMentee(menteeId))) {
		throw new AppError('Mentee not found.', 404, 'NOT_FOUND');
	}
	return repository.assignModuleToMentee({ moduleId, menteeId, mentorId: actor.id, cycleId: context.cycle_id });
};

const revokeModuleAssignment = async ({ moduleId, menteeId, cycleId, actor }) => {
	if (normalizeRole(actor?.role) !== Role.MENTOR) {
		throw new AppError('Mentor role required.', 403, 'FORBIDDEN');
	}
	const module = await ensureModule(moduleId);
	const context = await resolveMentorModuleContext({ module, menteeId, mentorId: actor.id, cycleId });
	const revoked = await repository.revokeModuleAssignment({ moduleId, menteeId, mentorId: actor.id, cycleId: context.cycle_id });
	if (!revoked) throw new AppError('Active module assignment not found.', 404, 'NOT_FOUND');
	return { revoked: true };
};

const listModuleMentees = async ({ moduleId, actor }) => {
	if (normalizeRole(actor?.role) !== Role.MENTOR) throw new AppError('Mentor role required.', 403, 'FORBIDDEN');
	const module = await ensureModule(moduleId);
	if (!isModulePublishedAndAuthorized(module)) throw new AppError('Only published and authorized modules can be accessed.', 409, 'CONFLICT');
	if (!(await repository.hasActiveMentorAssignment({ mentorId: actor.id, moduleId }))) {
		throw new AppError('You are not assigned to this module thematic area.', 403, 'FORBIDDEN');
	}
	const records = await repository.listModuleProgress(moduleId);
	return records.filter((record) => Number(record.assigned_by) === Number(actor.id));
};

const getMenteeModules = async (menteeId, actor = {}) => {
	if (!(await repository.isMentee(menteeId))) throw new AppError('Mentee not found.', 404, 'NOT_FOUND');
	if (isFacilityAdmin(actor.role)) {
		const mentee = await repository.getUserById(menteeId);
		if (!mentee || Number(mentee.facility_id) !== Number(actor.facility_id)) {
			throw new AppError('You do not have permission to access this mentee.', 403, 'FORBIDDEN');
		}
	}
	return repository.listProgressForMentee(menteeId, {
		mentorId: normalizeRole(actor.role) === Role.MENTOR ? actor.id : undefined,
	});
};

const getMyModuleProgress = async ({ menteeId, moduleId, cycleId }) => {
	const module = await ensureModule(moduleId);
	if (!isModulePublishedAndAuthorized(module)) {
		throw new AppError('This learning module is not published and authorized.', 403, 'FORBIDDEN');
	}
	await assertMenteeHasModuleAccess({ menteeId, moduleId, cycleId });
	return resourceProgressService.getProgress({ menteeId, module, cycleId });
};

const getResourceProgress = async ({ menteeId, moduleId, cycleId }) => {
	const module = await ensureModule(moduleId);
	if (!isModulePublishedAndAuthorized(module)) {
		throw new AppError('This learning module is not published and authorized.', 403, 'FORBIDDEN');
	}
	await assertMenteeHasModuleAccess({ menteeId, moduleId, cycleId });
	return resourceProgressService.getProgress({ menteeId, module, cycleId });
};

const confirmModuleCompletion = async ({ menteeId, moduleId, cycleId }) => {
	const module = await ensureModule(moduleId);
	if (!isModulePublishedAndAuthorized(module)) {
		throw new AppError('This learning module is not published and authorized.', 403, 'FORBIDDEN');
	}
	await assertMenteeHasModuleAccess({ menteeId, moduleId, cycleId });
	if (typeof resourceProgressService.confirmProgress !== 'function') {
		throw new AppError('Module completion confirmation dependency is unavailable.', 500, 'SERVICE_UNAVAILABLE');
	}
	const { progress, context } = await resourceProgressService.confirmProgress({ menteeId, module, cycleId });
	await notificationService.publishEventForActiveAssignment({
		eventType: 'batch.completed',
		eventKey: `learning-module-progress:${progress.id}:completed`,
		referenceType: 'learning_module',
		referenceId: Number(module.id),
		menteeId,
		facilityId: context.facility_id,
		cycleId: context.cycle_id,
		thematicAreaId: context.thematic_area_id,
		title: 'Batch completed',
		body: `You completed the learning module "${module.title}".`,
	});
	return progress;
};




module.exports = {
	listModules,
	getModule,
	createModule,
	updateModule,
	deleteModule,
	assertMentorCanAccessMentee,
	assignModuleToMentee,
	listModuleMentees,
	revokeModuleAssignment,
	getMenteeModules,
	getMyModules,
	getMyModuleProgress,
	getResourceProgress,
	confirmModuleCompletion,
};
