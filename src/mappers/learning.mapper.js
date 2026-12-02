const moduleDto = require('../dtos/response/module.response.dto');
const toModule = (moduleRecord) => moduleDto.toModule(moduleRecord);

const toModuleDetail = (moduleRecord) => {
	const value = moduleRecord?.get ? moduleRecord.get({ plain: true }) : (moduleRecord || {});
	return toModule(value);
};

const toProgress = (progress = {}) => ({
	id: progress.id,
	menteeId: progress.mentee_id ?? progress.menteeId ?? null,
	moduleId: progress.module_id ?? progress.moduleId ?? null,
	cycleId: progress.cycle_id ?? progress.cycleId ?? null,
	assignedBy: progress.assigned_by ?? progress.assignedBy ?? null,
	assignedAt: progress.assigned_at ?? progress.assignedAt ?? null,
	status: progress.status || 'not_started',
	completionPercentage: progress.completion_percentage ?? progress.completionPercentage ?? 0,
	startedAt: progress.started_at ?? null,
	lastAccessedAt: progress.last_accessed_at ?? progress.lastAccessedAt ?? null,
	completedAt: progress.completed_at ?? progress.completedAt ?? null,
	module: progress.module ? toModule(progress.module) : null,
	mentee: progress.mentee ? {
		id: progress.mentee.id,
		fullName: progress.mentee.full_name ?? progress.mentee.fullName ?? null,
		email: progress.mentee.email ?? null,
	} : null,
});

const toMentorAccess = (grant = {}) => ({
	id: grant.id,
	moduleId: grant.module_id ?? grant.moduleId ?? null,
	mentorId: grant.mentor_id ?? grant.mentorId ?? null,
	permission: grant.permission ?? null,
	grantedBy: grant.granted_by ?? grant.grantedBy ?? null,
	grantedAt: grant.granted_at ?? grant.grantedAt ?? null,
	revokedBy: grant.revoked_by ?? grant.revokedBy ?? null,
	revokedAt: grant.revoked_at ?? grant.revokedAt ?? null,
	mentor: grant.mentor ? {
		id: grant.mentor.id,
		fullName: grant.mentor.full_name,
		email: grant.mentor.email,
	} : null,
});

const toMentorPermission = (grant = {}) => ({
	...toMentorAccess(grant),
});

module.exports = {
	toModule,
	toModuleDetail,
	toProgress,
	toMentorAccess,
	toMentorPermission,
};
