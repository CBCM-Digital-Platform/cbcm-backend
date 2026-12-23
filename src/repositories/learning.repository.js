
const { Op } = require('sequelize');
const models = require('../models');
const AppError = require('../errors/app-error');
const isLearnerVisible = { is_published: true, is_authorized: true };
const ACTIVE_ASSIGNMENT_STATUSES = ['assigned', 'active'];

const listModules = async ({ status, thematicAreaId, createdBy, publishedOnly = false, authorizedOnly = false, moduleIds } = {}) => {
	const where = {};
	if (status) where.status = status;
	if (thematicAreaId) where.thematic_area_id = thematicAreaId;
	if (createdBy) where.created_by = createdBy;
	if (moduleIds) where.id = { [Op.in]: moduleIds };
	if (publishedOnly) {
		where.is_published = true;
		where.status = 'published';
	}
	if (authorizedOnly) where.is_authorized = true;

	const modules = await models.LearningModule.findAll({
		where,
		include: [{ model: models.ThematicArea, as: 'thematicArea', attributes: ['id', 'name'] }],
		order: [['order_number', 'ASC'], ['id', 'ASC']],
	});

	if (modules.length === 0) return modules;

	const moduleIdsWithCounts = modules.map(m => m.id);
	const moduleById = new Map(modules.map((module) => [Number(module.id), module]));
	const thematicAreaIds = [...new Set(modules.map((module) => Number(module.thematic_area_id)).filter((id) => Number.isFinite(id) && id > 0))];
	const mentorCounts = {};
	if (thematicAreaIds.length && models.Assignment) {
		const assignments = await models.Assignment.findAll({
			where: {
				thematic_area_id: { [Op.in]: thematicAreaIds },
				status: { [Op.in]: ACTIVE_ASSIGNMENT_STATUSES },
				unassigned_at: null,
			},
			attributes: ['mentor_id', 'thematic_area_id'],
		});
		const unique = new Set();
		assignments.forEach((entry) => {
			const key = `${entry.mentor_id}:${entry.thematic_area_id}`;
			if (unique.has(key)) return;
			unique.add(key);
			modules.forEach((module) => {
				if (Number(module.thematic_area_id) === Number(entry.thematic_area_id)) {
					mentorCounts[module.id] = (mentorCounts[module.id] || 0) + 1;
				}
			});
		});
	}

	return modules.map(module => ({
		...module.toJSON(),
		activeMentorCount: mentorCounts[module.id] || 0,
	}));
};

const listModuleIdsForFacility = async (facilityId) => {
	const adminUsers = await models.User.findAll({
		where: { role: 'admin' },
		attributes: ['id'],
	});
	const adminIds = adminUsers.map((entry) => entry.id);
	const adminModules = adminIds.length
		? await models.LearningModule.findAll({
			where: { created_by: { [Op.in]: adminIds } },
			attributes: ['id'],
		})
		: [];
	const adminModuleIds = adminModules.map((entry) => entry.id);

	if (!facilityId) return adminModuleIds;
	const modules = await models.LearningModule.findAll({
		where: { thematic_area_id: { [Op.ne]: null } },
		attributes: ['id', 'thematic_area_id'],
	});
	if (!modules.length) return adminModuleIds;
	const thematicAreaIds = [...new Set(modules.map((module) => module.thematic_area_id))];
	const cycleThematicAreas = await models.CycleThematicArea.findAll({
		where: { thematic_area_id: { [Op.in]: thematicAreaIds } },
		attributes: ['cycle_id', 'thematic_area_id'],
	});
	if (!cycleThematicAreas.length) return adminModuleIds;
	const cycleIds = [...new Set(cycleThematicAreas.map((entry) => entry.cycle_id))];
	const facilityCycles = await models.CycleFacility.findAll({
		where: { facility_id: facilityId, cycle_id: { [Op.in]: cycleIds } },
		attributes: ['cycle_id'],
	});
	const facilityCycleIds = new Set(facilityCycles.map((entry) => Number(entry.cycle_id)));
	const scopedThematicAreaIds = new Set(cycleThematicAreas
		.filter((entry) => facilityCycleIds.has(Number(entry.cycle_id)))
		.map((entry) => Number(entry.thematic_area_id)));
	const facilityScopedIds = modules
		.filter((module) => scopedThematicAreaIds.has(Number(module.thematic_area_id)))
		.map((module) => module.id);
	return [...new Set([...adminModuleIds, ...facilityScopedIds])];
};

const isModuleInFacilityScope = async ({ moduleId, facilityId }) => {
	const module = await models.LearningModule.findByPk(moduleId, { attributes: ['thematic_area_id'] });
	if (!module) return false;
	if (!module.thematic_area_id || !facilityId) return false;
	return isThematicAreaInFacilityScope({
		thematicAreaId: module.thematic_area_id,
		facilityId,
	});
};

const isThematicAreaInFacilityScope = async ({ thematicAreaId, facilityId }) => {
	if (!thematicAreaId || !facilityId) return false;
	const cycleThematicAreas = await models.CycleThematicArea.findAll({
		where: { thematic_area_id: thematicAreaId },
		attributes: ['cycle_id'],
	});
	if (!cycleThematicAreas.length) return false;
	return Boolean(await models.CycleFacility.findOne({
		where: {
			facility_id: facilityId,
			cycle_id: { [Op.in]: cycleThematicAreas.map((entry) => entry.cycle_id) },
		},
		attributes: ['id'],
	}));
};

const getModuleById = async (moduleId, { learnerVisible = false } = {}) => models.LearningModule.findByPk(moduleId, {
	include: [{ model: models.ThematicArea, as: 'thematicArea', attributes: ['id', 'name'] }],
});

const createModule = async (payload = {}) => models.LearningModule.create({
	title: payload.title,
	description: payload.description || null,
	thematic_area_id: payload.thematicAreaId ?? payload.thematic_area_id ?? null,
	protocol_summary: payload.protocolSummary || payload.protocol_summary || null,
	status: payload.status || 'draft',
	order_number: payload.orderNumber ?? payload.order_number ?? 0,
	is_published: payload.isPublished ?? payload.is_published ?? false,
	is_authorized: payload.isAuthorized ?? payload.is_authorized ?? false,
	estimated_duration_minutes: payload.estimatedDurationMinutes ?? payload.estimated_duration_minutes ?? 0,
	created_by: payload.createdBy ?? payload.created_by ?? null,
	updated_by: payload.updatedBy ?? payload.updated_by ?? null,
});

const updateModule = async (moduleId, payload = {}) => {
	const updatePayload = { ...payload };
	if ('thematicAreaId' in updatePayload) updatePayload.thematic_area_id = updatePayload.thematicAreaId;
	if ('protocolSummary' in updatePayload) updatePayload.protocol_summary = updatePayload.protocolSummary;
	if ('orderNumber' in updatePayload) updatePayload.order_number = updatePayload.orderNumber;
	if ('isPublished' in updatePayload) updatePayload.is_published = updatePayload.isPublished;
	if ('isAuthorized' in updatePayload) updatePayload.is_authorized = updatePayload.isAuthorized;
	if ('estimatedDurationMinutes' in updatePayload) updatePayload.estimated_duration_minutes = updatePayload.estimatedDurationMinutes;
	if ('createdBy' in updatePayload) delete updatePayload.createdBy;
	if ('updatedBy' in updatePayload) updatePayload.updated_by = updatePayload.updatedBy;

	const [count] = await models.LearningModule.update(updatePayload, { where: { id: moduleId } });
	if (!count) throw new AppError('Learning module not found.', 404, 'NOT_FOUND');
	return getModuleById(moduleId);
};

const deleteModule = async (moduleId) => models.sequelize.transaction(async (transaction) => {
	const module = await models.LearningModule.findByPk(moduleId, { transaction });
	if (!module) throw new AppError('Learning module not found.', 404, 'NOT_FOUND');
	const moduleProgressCount = await models.LearningModuleProgress.count({ where: { module_id: moduleId }, transaction });
	const contentProgressCount = await models.LearningContentProgress.count({ where: { module_id: moduleId }, transaction });
	if (moduleProgressCount || contentProgressCount) {
		throw new AppError('A learning module with learner access or progress cannot be deleted.', 409, 'CONFLICT');
	}
	await models.LearningModuleContent.destroy({ where: { module_id: moduleId }, transaction });
	await models.LearningContentProgress.destroy({ where: { module_id: moduleId }, transaction });
	await models.LearningModuleProgress.destroy({ where: { module_id: moduleId }, transaction });
	await module.destroy({ transaction });
	return true;
});

const activeModuleProgressWhere = (where) => ({
	...where,
	access_revoked_at: null,
	[Op.or]: [{ status: { [Op.ne]: 'access_revoked' } }, { status: null }],
});

const getModuleProgress = async ({ menteeId, moduleId, cycleId }) => {
	const baseWhere = { mentee_id: menteeId, module_id: moduleId };
	const findLegacyProgress = async () => models.LearningModuleProgress.findOne({
		where: activeModuleProgressWhere({ ...baseWhere, cycle_id: null }),
	});
	if (cycleId != null) {
		const progress = await models.LearningModuleProgress.findOne({
			where: activeModuleProgressWhere({ ...baseWhere, cycle_id: cycleId }),
		});
		return progress && await hasValidMentorGrantedAccess(progress) ? progress : null;
	}
	const cycleScopedProgress = await models.LearningModuleProgress.findOne({
		where: activeModuleProgressWhere({ ...baseWhere, cycle_id: { [Op.ne]: null } }),
	});
	if (cycleScopedProgress) {
		return await hasValidMentorGrantedAccess(cycleScopedProgress) ? cycleScopedProgress : null;
	}
	const legacyProgress = await findLegacyProgress();
	return legacyProgress && await hasValidMentorGrantedAccess(legacyProgress) ? legacyProgress : null;
};

const listModuleProgress = async (moduleId) => {
	const records = await models.LearningModuleProgress.findAll({
		where: activeModuleProgressWhere({ module_id: moduleId }),
		include: [{ model: models.User, as: 'mentee', attributes: ['id', 'full_name', 'email'] }],
		order: [['id', 'ASC']],
	});
	return filterValidMentorGrantedAccess(records);
};

const listActiveMentorMenteeContexts = async ({ mentorId, menteeId, thematicAreaId }) => {
	const mentor = await models.User.findByPk(mentorId, { attributes: ['id', 'role', 'facility_id'] });
	const mentee = await models.User.findByPk(menteeId, { attributes: ['id', 'role', 'facility_id'] });
	if (String(mentor?.role || '').toLowerCase() !== 'mentor'
		|| String(mentee?.role || '').toLowerCase() !== 'mentee') return [];
	if (mentor.facility_id && mentee.facility_id
		&& Number(mentor.facility_id) !== Number(mentee.facility_id)) return [];
	const where = {
		mentor_id: mentorId,
		mentee_id: menteeId,
		thematic_area_id: thematicAreaId,
		status: { [Op.in]: ACTIVE_ASSIGNMENT_STATUSES },
		unassigned_at: null,
		facility_id: { [Op.ne]: null },
		cycle_id: { [Op.ne]: null },
	};
	if (mentor.facility_id) where.facility_id = mentor.facility_id;
	const assignments = await models.Assignment.findAll({ where, attributes: ['facility_id', 'cycle_id', 'thematic_area_id'] });
	const valid = [];
	for (const assignment of assignments) {
		const [facility, area] = await Promise.all([
			models.CycleFacility.findOne({ where: { cycle_id: assignment.cycle_id, facility_id: assignment.facility_id } }),
			models.CycleThematicArea.findOne({ where: { cycle_id: assignment.cycle_id, thematic_area_id: thematicAreaId } }),
		]);
		if (facility && area) valid.push(assignment);
	}
	return [...new Map(valid.map((entry) => [`${entry.facility_id}:${entry.cycle_id}:${entry.thematic_area_id}`, entry])).values()];
};

const hasActiveModuleAssignment = async ({ menteeId, moduleId, cycleId, progressId }) => {
	const grant = await models.LearningModuleProgress.findOne({
		where: {
			...(progressId == null ? {} : { id: progressId }),
			mentee_id: menteeId,
			module_id: moduleId,
			cycle_id: cycleId,
			access_revoked_at: null,
			[Op.or]: [{ status: { [Op.ne]: 'access_revoked' } }, { status: null }],
		},
	});
	if (!grant?.assigned_by) return null;
	const module = await models.LearningModule.findByPk(moduleId, { attributes: ['thematic_area_id'] });
	if (!module?.thematic_area_id) return null;
	const contexts = await listActiveMentorMenteeContexts({
		mentorId: grant.assigned_by,
		menteeId,
		thematicAreaId: module.thematic_area_id,
	});
	return contexts.some((context) => Number(context.cycle_id) === Number(cycleId)) ? grant : null;
};

const isActiveModuleAccessProgress = async ({ progressId, menteeId, moduleId, cycleId }) => Boolean(
	await hasActiveModuleAssignment({ menteeId, moduleId, cycleId, progressId })
);

const listActiveModuleAssignments = async ({ menteeId, moduleId }) => {
	const grants = await models.LearningModuleProgress.findAll({
		where: {
			mentee_id: menteeId,
			module_id: moduleId,
			cycle_id: { [Op.ne]: null },
			access_revoked_at: null,
			[Op.or]: [{ status: { [Op.ne]: 'access_revoked' } }, { status: null }],
		},
		order: [['assigned_at', 'DESC'], ['id', 'DESC']],
	});
	const valid = [];
	for (const grant of grants) {
		if (grant.assigned_by && await hasActiveModuleAssignment({
			progressId: grant.id,
			menteeId,
			moduleId,
			cycleId: grant.cycle_id,
		})) valid.push(grant);
	}
	return valid;
};

const listProgressForMentee = async (menteeId, { mentorId, cycleId } = {}) => {
	const baseWhere = {
		mentee_id: menteeId,
		...(mentorId ? { assigned_by: mentorId } : {}),
	};
	const cycleScopedRecords = cycleId != null
		? await models.LearningModuleProgress.findAll({
			where: activeModuleProgressWhere({ ...baseWhere, cycle_id: cycleId }),
			include: [{
				model: models.LearningModule,
				as: 'module',
				attributes: ['id', 'title', 'status', 'is_published', 'is_authorized'],
				where: { ...isLearnerVisible, status: 'published' },
			}],
			order: [['last_accessed_at', 'DESC'], ['id', 'DESC']],
		})
		: await models.LearningModuleProgress.findAll({
			where: activeModuleProgressWhere({ ...baseWhere, cycle_id: { [Op.ne]: null } }),
			include: [{
				model: models.LearningModule,
				as: 'module',
				attributes: ['id', 'title', 'status', 'is_published', 'is_authorized'],
				where: { ...isLearnerVisible, status: 'published' },
			}],
			order: [['last_accessed_at', 'DESC'], ['id', 'DESC']],
		});
	if (cycleId == null && cycleScopedRecords.length === 0) {
		const legacyRecords = await models.LearningModuleProgress.findAll({
			where: activeModuleProgressWhere({ ...baseWhere, cycle_id: null }),
			include: [{
				model: models.LearningModule,
				as: 'module',
				attributes: ['id', 'title', 'status', 'is_published', 'is_authorized'],
				where: { ...isLearnerVisible, status: 'published' },
			}],
			order: [['last_accessed_at', 'DESC'], ['id', 'DESC']],
		});
		return filterValidMentorGrantedAccess([...cycleScopedRecords, ...legacyRecords]);
	}
	return filterValidMentorGrantedAccess(cycleScopedRecords);
};

// Resource-level assignments can make a published module visible to a mentee
// without creating a full module enrollment/progress record.
const listResourceAssignedModulesForMentee = async (menteeId) => {
	const assignments = await models.ResourceAssignment.findAll({
		where: {
			mentee_id: menteeId,
			assignment_status: { [Op.in]: ['active', 'completed'] },
			revoked_at: null,
		},
		include: [{
			model: models.Resource,
			as: 'resource',
			required: true,
			include: [{
				model: models.LearningModule,
				as: 'module',
				required: true,
				where: { ...isLearnerVisible, status: 'published' },
				attributes: ['id', 'title', 'description', 'status', 'is_published', 'is_authorized', 'thematic_area_id', 'order_number'],
			}],
		}],
		order: [['assigned_at', 'DESC'], ['id', 'DESC']],
	});

	const latestResourceAssignments = new Map();
	for (const assignment of assignments) {
		const resource = assignment.resource;
		if (!resource || resource.category === 'FACILITATOR_GUIDE') continue;
		if (!latestResourceAssignments.has(Number(resource.id))) {
			latestResourceAssignments.set(Number(resource.id), assignment);
		}
	}

	const modules = new Map();
	for (const assignment of latestResourceAssignments.values()) {
		const resource = assignment.resource;
		const module = resource?.module;
		if (!module || modules.has(Number(module.id))) continue;
		if (assignment.module_access_progress_id && !(await isActiveModuleAccessProgress({
			progressId: assignment.module_access_progress_id,
			menteeId,
			moduleId: module.id,
			cycleId: assignment.cycle_id,
		}))) continue;
		modules.set(Number(module.id), {
			id: `resource-assignment-${module.id}`,
			mentee_id: menteeId,
			module_id: module.id,
			assigned_by: assignment.assigned_by,
			assigned_at: assignment.assigned_at,
			status: 'not_started',
			completion_percentage: 0,
			module,
		});
	}
	return [...modules.values()];
};

const hasActiveResourceAssignmentForMenteeModule = async (menteeId, moduleId, cycleId) => {
	const assignments = await models.ResourceAssignment.findAll({
		where: {
			mentee_id: menteeId,
			...(cycleId == null ? {} : { cycle_id: cycleId }),
			assignment_status: { [Op.in]: ['active', 'completed'] },
			revoked_at: null,
		},
		include: [{
			model: models.Resource,
			as: 'resource',
			required: true,
			where: {
				module_id: moduleId,
				[Op.or]: [
					{ category: null },
					{ category: { [Op.notIn]: ['PARTICIPANT_MANUAL', 'FACILITATOR_GUIDE'] } },
				],
			},
		}],
		attributes: ['id', 'module_access_progress_id', 'cycle_id'],
	});
	for (const assignment of assignments) {
		if (!assignment.module_access_progress_id) return true;
		if (await isActiveModuleAccessProgress({
			progressId: assignment.module_access_progress_id,
			menteeId,
			moduleId,
			cycleId: assignment.cycle_id,
		})) return true;
	}
	return false;
};

const assignModuleToMentee = async ({ moduleId, menteeId, mentorId, cycleId }) => {
	const defaults = {
		module_id: moduleId,
		mentee_id: menteeId,
		cycle_id: cycleId,
		assigned_by: mentorId,
		assigned_at: new Date(),
		status: 'not_started',
		completion_percentage: 0,
	};
	const [grant, created] = await models.LearningModuleProgress.findOrCreate({
		where: { module_id: moduleId, mentee_id: menteeId, cycle_id: cycleId },
		defaults,
	});
	if (created) return grant;
	const active = grant.assigned_by != null && !grant.access_revoked_at && grant.status !== 'access_revoked';
	if (active && grant.assigned_by != null && Number(grant.assigned_by) !== Number(mentorId)) {
		throw new AppError('This mentee already has module access granted by another mentor.', 409, 'CONFLICT');
	}
	if (active) return grant;
	await grant.update({
		assigned_by: mentorId,
		assigned_at: new Date(),
		access_revoked_at: null,
		access_revoked_by: null,
		status: grant.status === 'access_revoked' ? 'not_started' : grant.status,
	});
	return grant;
};

const revokeModuleAssignment = async ({ moduleId, menteeId, mentorId, cycleId }) => {
	const scopeWhere = cycleId != null
		? { module_id: moduleId, mentee_id: menteeId, cycle_id: cycleId, assigned_by: mentorId, status: { [Op.ne]: 'access_revoked' } }
		: { module_id: moduleId, mentee_id: menteeId, cycle_id: null, assigned_by: mentorId, status: { [Op.ne]: 'access_revoked' } };
	const [updated] = await models.LearningModuleProgress.update({
		access_revoked_at: new Date(),
		access_revoked_by: mentorId,
	}, { where: { ...scopeWhere, access_revoked_at: null } });
	return Boolean(updated);
};

const listMentorThematicAreaIds = async (mentorId) => {
	if (!mentorId || !models.Assignment) return [];
	const assignments = await models.Assignment.findAll({
		where: {
			mentor_id: mentorId,
			thematic_area_id: { [Op.ne]: null },
			status: { [Op.in]: ACTIVE_ASSIGNMENT_STATUSES },
			unassigned_at: null,
		},
		attributes: ['thematic_area_id'],
	});
	return [...new Set(assignments
		.map((entry) => Number(entry.thematic_area_id))
		.filter((value) => Number.isFinite(value) && value > 0))];
};

const listMentorModuleIds = async (mentorId) => {
	const thematicAreaIds = await listMentorThematicAreaIds(mentorId);
	if (!thematicAreaIds.length) return [];
	const thematicAreaModules = await models.LearningModule.findAll({
		where: {
			thematic_area_id: { [Op.in]: thematicAreaIds },
			is_published: true,
			is_authorized: true,
			status: 'published',
		},
		attributes: ['id'],
	});
	return [...new Set(thematicAreaModules.map((module) => Number(module.id)).filter((value) => Number.isFinite(value) && value > 0))];
};

const hasModuleMentorAccess = async ({ mentorId, moduleId }) => {
	const module = await models.LearningModule.findByPk(moduleId, { attributes: ['id', 'thematic_area_id'] });
	if (!module || !module.thematic_area_id) return false;
	return Boolean(await models.Assignment.findOne({
		where: {
			mentor_id: mentorId,
			thematic_area_id: module.thematic_area_id,
			status: { [Op.in]: ACTIVE_ASSIGNMENT_STATUSES },
			unassigned_at: null,
		},
		attributes: ['id'],
	}));
};

const listActiveMentorThematicAreaIds = listMentorThematicAreaIds;

const listModuleIdsForThematicAreas = async (thematicAreaIds = []) => {
	const normalizedIds = [...new Set((thematicAreaIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
	if (!normalizedIds.length) return [];
	const modules = await models.LearningModule.findAll({
		where: { thematic_area_id: { [Op.in]: normalizedIds } },
		attributes: ['id'],
	});
	return modules.map((module) => module.id);
};

const hasValidMentorGrantedAccess = async (progress) => {
	const mentorId = progress.assigned_by;
	if (!mentorId) return false;
	const mentor = await models.User.findOne({
		where: { id: mentorId, role: 'mentor' },
		attributes: ['id'],
	});
	if (!mentor) return false;
	const moduleAccess = await hasModuleMentorAccess({ mentorId, moduleId: progress.module_id });
	const mentorAssignment = progress.cycle_id != null
		? await hasActiveModuleAssignment({
			progressId: progress.id,
			mentorId,
			menteeId: progress.mentee_id,
			moduleId: progress.module_id,
			cycleId: progress.cycle_id,
		})
		: await hasActiveMentorAssignment({ mentorId, menteeId: progress.mentee_id, moduleId: progress.module_id });
	return moduleAccess && mentorAssignment;
};

const filterValidMentorGrantedAccess = async (records) => {
	const candidates = records.filter((progress) => progress.assigned_by != null);
	if (candidates.length === 0) return [];
	const validity = await Promise.all(candidates.map(async (progress) => {
		const mentorId = Number(progress.assigned_by);
		const mentor = await models.User.findOne({
			where: { id: mentorId, role: 'mentor' },
			attributes: ['id'],
		});
		if (!mentor) return false;
		const moduleAccess = await hasModuleMentorAccess({ mentorId, moduleId: progress.module_id });
		const mentorAssignment = progress.cycle_id != null
			? await hasActiveModuleAssignment({
				progressId: progress.id,
				mentorId,
				menteeId: progress.mentee_id,
				moduleId: progress.module_id,
				cycleId: progress.cycle_id,
			})
			: await hasActiveMentorAssignment({ mentorId, menteeId: progress.mentee_id, moduleId: progress.module_id });
		return moduleAccess && mentorAssignment;
	}));
	return candidates.filter((progress, index) => validity[index]);
};

const hasActiveMentorAssignment = async ({ mentorId, menteeId, moduleId, cycleId }) => {
	const mentor = await models.User.findByPk(mentorId, { attributes: ['id', 'role', 'facility_id'] });
	if (!mentor || mentor.role !== 'mentor') return false;
	const where = {
		mentor_id: mentorId,
		status: { [Op.in]: ACTIVE_ASSIGNMENT_STATUSES },
		unassigned_at: null,
	};
	if (menteeId) {
		const mentee = await models.User.findByPk(menteeId, { attributes: ['id', 'role', 'facility_id'] });
		if (!mentee || mentee.role !== 'mentee') {
			return false;
		}
		if (mentor.facility_id && mentee.facility_id && Number(mentee.facility_id) !== Number(mentor.facility_id)) {
			return false;
		}
		where.mentee_id = menteeId;
		if (mentor.facility_id) {
			where.facility_id = mentor.facility_id;
		}
	}
	if (moduleId) {
		const module = await models.LearningModule.findByPk(moduleId, { attributes: ['thematic_area_id'] });
		if (module?.thematic_area_id) {
			where.thematic_area_id = module.thematic_area_id;
		}
	}
	if (cycleId != null) where.cycle_id = cycleId;
	return Boolean(await models.Assignment.findOne({ where, attributes: ['id'] }));
};

const isMentee = async (menteeId) => {
	const user = await models.User.findByPk(menteeId, { attributes: ['id', 'role'] });
	return String(user?.role || '').toLowerCase() === 'mentee';
};

const getUserById = async (userId) => models.User.findByPk(userId, {
	attributes: ['id', 'role', 'facility_id'],
});

const isMentor = async (mentorId) => {
	const user = await models.User.findByPk(mentorId, { attributes: ['id', 'role'] });
	return String(user?.role || '').toLowerCase() === 'mentor';
};

const isLearningAdmin = async (userId) => {
	const user = await models.User.findByPk(userId, { attributes: ['id', 'role'] });
	return ['admin', 'facility_admin'].includes(String(user?.role || '').toLowerCase());
};

module.exports = {
	listModules, listModuleIdsForFacility, isModuleInFacilityScope, isThematicAreaInFacilityScope,
	getModuleById, createModule, updateModule, deleteModule,
	listMentorModuleIds, listActiveMentorThematicAreaIds, listModuleIdsForThematicAreas, hasModuleMentorAccess,
	listModuleProgress, listActiveMentorMenteeContexts, hasActiveModuleAssignment, isActiveModuleAccessProgress,
	listActiveModuleAssignments, getModuleProgress, listProgressForMentee, listResourceAssignedModulesForMentee,
	hasActiveResourceAssignmentForMenteeModule, assignModuleToMentee, revokeModuleAssignment,
	hasActiveMentorAssignment, isMentor, isLearningAdmin, isMentee, getUserById,
};
