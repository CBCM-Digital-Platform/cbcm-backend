function toPostTestAccessStatus(status) {
	return {
		examId: status.examId,
		menteeId: status.menteeId,
		facilityId: status.facilityId,
		cycleId: status.cycleId,
		thematicAreaId: status.thematicAreaId,
		preTestSubmitted: status.preTestSubmitted,
		postTestSubmitted: status.postTestSubmitted,
		postTestScore: status.postTestScore ? {
			earnedMarks: status.postTestScore.earnedMarks,
			totalMarks: status.postTestScore.totalMarks,
			percentage: status.postTestScore.percentage,
		} : null,
		requiredModules: {
			complete: status.requiredModules.complete,
			requiredModuleCount: status.requiredModules.requiredModuleCount,
			completedRequiredModuleCount: status.requiredModules.completedRequiredModuleCount,
			modules: status.requiredModules.modules.map((module) => ({
				moduleId: module.moduleId,
				title: module.title,
				required: module.required,
				confirmed: module.confirmed,
				completed: module.completed,
				readyForPostTest: module.readyForPostTest,
				completionPercentage: module.completionPercentage,
				requiredResourceCount: module.requiredResourceCount,
				completedRequiredResources: module.completedRequiredResources,
				resources: module.resources.map((resource) => ({
					resourceId: resource.resourceId,
					title: resource.title,
					completed: resource.completed,
				})),
			})),
		},
		postTestPublished: status.postTestPublished,
		postTestAuthorized: status.postTestAuthorized,
		accessGranted: status.accessGranted,
		grantedAt: status.grantedAt,
		grantedByMentorId: status.grantedByMentorId,
		eligibleToGrant: status.eligibleToGrant,
	};
}

function toPostTestAccessGrant(grant) {
	return {
		examId: grant.examId,
		menteeId: grant.menteeId,
		mentorId: grant.mentorId,
		facilityId: grant.facilityId,
		cycleId: grant.cycleId,
		thematicAreaId: grant.thematicAreaId,
		grantedAt: grant.grantedAt,
	};
}

module.exports = { toPostTestAccessStatus, toPostTestAccessGrant };
