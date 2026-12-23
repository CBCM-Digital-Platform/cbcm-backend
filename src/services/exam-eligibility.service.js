const { CycleFacility, CycleThematicArea, LearningModule, LearningModuleProgress } = require('../models');
const AppError = require('../errors/app-error');
const examsRepository = require('../repositories/exams.repository');
const resourceProgressService = require('./learning-resource-progress.service');

function isMentee(actor) {
	return String(actor?.role || '').toLowerCase() === 'mentee';
}

async function assertMenteeExamScope({ actor, exam, transaction }) {
	if (!isMentee(actor) || actor.facility_id == null) {
		throw new AppError('You do not have permission to access this examination.', 403, 'FORBIDDEN');
	}
	const assignment = await examsRepository.findMenteeExamAssignment({
		menteeId: actor.id,
		cycleId: exam.cycle_id,
		thematicAreaId: exam.thematic_area_id,
		facilityId: actor.facility_id,
	}, transaction);
	if (!assignment) {
		throw new AppError('You are not assigned to this examination scope.', 403, 'EXAM_ACCESS_DENIED');
	}

	const [cycleFacility, cycleThematicArea] = await Promise.all([
		CycleFacility.findOne({ where: { cycle_id: exam.cycle_id, facility_id: actor.facility_id }, transaction }),
		CycleThematicArea.findOne({ where: { cycle_id: exam.cycle_id, thematic_area_id: exam.thematic_area_id }, transaction }),
	]);
	if (!cycleFacility || !cycleThematicArea) {
		throw new AppError('You are not assigned to a valid examination cycle and thematic area.', 403, 'EXAM_ACCESS_DENIED');
	}

	return { assignment, cycleId: Number(exam.cycle_id) };
}

async function getRequiredModuleCompletion({ actor, exam, transaction }) {
	const modules = await LearningModule.findAll({
		where: {
			thematic_area_id: exam.thematic_area_id,
			status: 'published',
			is_published: true,
			is_authorized: true,
		},
		attributes: ['id', 'title', 'thematic_area_id'],
		order: [['id', 'ASC']],
		transaction,
	});

	const moduleStatuses = [];
	for (const module of modules) {
		const progress = await resourceProgressService.getProgress({
			menteeId: actor.id,
			module,
			cycleId: exam.cycle_id,
			facilityId: actor.facility_id,
			transaction,
		});
		const requiredResourceCount = Number(progress.totalRequiredResources || 0);
		if (requiredResourceCount === 0) {
			moduleStatuses.push({
				moduleId: Number(module.id),
				title: module.title,
				required: false,
				confirmed: false,
				completed: true,
				readyForPostTest: true,
				completionPercentage: Number(progress.completionPercentage || 0),
				requiredResourceCount: 0,
				completedRequiredResources: 0,
				resources: [],
			});
			continue;
		}

		const confirmation = await LearningModuleProgress.findOne({
			where: {
				mentee_id: actor.id,
				module_id: module.id,
				cycle_id: exam.cycle_id,
				status: 'completed',
			},
			transaction,
		});
		const completed = Boolean(confirmation)
			&& progress.status === 'completed'
			&& progress.incompleteRequiredResources === 0
			&& progress.completionPercentage === 100;
		moduleStatuses.push({
			moduleId: Number(module.id),
			title: module.title,
			required: true,
			confirmed: Boolean(confirmation),
			completed,
			readyForPostTest: completed,
			completionPercentage: Number(progress.completionPercentage || 0),
			requiredResourceCount,
			completedRequiredResources: Number(progress.completedRequiredResources || 0),
			resources: (progress.resources || []).map((resource) => ({
				resourceId: Number(resource.id),
				title: resource.title,
				completed: Boolean(resource.completed),
			})),
		});
	}

	return {
		complete: moduleStatuses.every((module) => module.completed),
		requiredModuleCount: moduleStatuses.filter((module) => module.required).length,
		completedRequiredModuleCount: moduleStatuses.filter((module) => module.required && module.completed).length,
		modules: moduleStatuses,
	};
}

async function getPostTestReadiness({ actor, exam, transaction }) {
	const [preTest, postTestSet, accessGrant] = await Promise.all([
		examsRepository.findSubmission({ examId: exam.id, menteeId: actor.id, stage: 'PRE_TEST' }, transaction),
		examsRepository.findQuestionSetForPublication({ examId: exam.id, stage: 'POST_TEST' }, transaction),
		examsRepository.findPostTestAccessGrant({ examId: exam.id, menteeId: actor.id }, transaction),
	]);
	const moduleCompletion = await getRequiredModuleCompletion({ actor, exam, transaction });
	return {
		preTestSubmitted: Boolean(preTest),
		moduleCompletion,
		postTestPublished: Boolean(postTestSet?.is_published),
		postTestAuthorized: Boolean(postTestSet?.is_authorized),
		accessGrant,
		eligible: Boolean(preTest)
			&& moduleCompletion.complete
			&& Boolean(postTestSet?.is_published)
			&& Boolean(postTestSet?.is_authorized)
			&& Boolean(accessGrant),
	};
}

async function assertExamEligibility({ actor, exam, stage, transaction }) {
	const scope = await assertMenteeExamScope({ actor, exam, transaction });
	if (stage !== 'POST_TEST') return scope;

	const readiness = await getPostTestReadiness({ actor, exam, transaction });
	if (!readiness.preTestSubmitted) {
		throw new AppError('Complete the PRE_TEST before taking the POST_TEST.', 409, 'PRETEST_REQUIRED');
	}
	if (!readiness.moduleCompletion.complete) {
		throw new AppError('Complete and confirm all required modules in this thematic area before taking the POST_TEST.', 409, 'REQUIRED_MODULES_INCOMPLETE');
	}
	if (!readiness.postTestPublished || !readiness.postTestAuthorized) {
		throw new AppError('The POST_TEST is not available yet.', 409, 'POST_TEST_NOT_AVAILABLE');
	}
	if (!readiness.accessGrant) {
		throw new AppError('Your mentor has not granted POST_TEST access.', 403, 'POST_TEST_ACCESS_NOT_GRANTED');
	}

	return scope;
}

module.exports = {
	assertExamEligibility,
	assertMenteeExamScope,
	getRequiredModuleCompletion,
	getPostTestReadiness,
};
