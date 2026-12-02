const { CycleFacility, CycleThematicArea, LearningModule, LearningModuleProgress } = require('../models');
const AppError = require('../errors/app-error');
const examsRepository = require('../repositories/exams.repository');
const resourceProgressService = require('./learning-resource-progress.service');

function isMentee(actor) {
	return String(actor?.role || '').toLowerCase() === 'mentee';
}

async function assertExamEligibility({ actor, exam, stage }) {
	if (!isMentee(actor) || actor.facility_id == null) {
		throw new AppError('You do not have permission to access this examination.', 403, 'FORBIDDEN');
	}
	const assignment = await examsRepository.findMenteeExamAssignment({
		menteeId: actor.id,
		cycleId: exam.cycle_id,
		thematicAreaId: exam.thematic_area_id,
		facilityId: actor.facility_id,
	});
	if (!assignment) {
		throw new AppError('You are not assigned to this examination scope.', 403, 'EXAM_ACCESS_DENIED');
	}

	const [cycleFacility, cycleThematicArea] = await Promise.all([
		CycleFacility.findOne({ where: { cycle_id: exam.cycle_id, facility_id: actor.facility_id } }),
		CycleThematicArea.findOne({ where: { cycle_id: exam.cycle_id, thematic_area_id: exam.thematic_area_id } }),
	]);
	if (!cycleFacility || !cycleThematicArea) {
		throw new AppError('You are not assigned to a valid examination cycle and thematic area.', 403, 'EXAM_ACCESS_DENIED');
	}

	if (stage !== 'POST_TEST') return { assignment, cycleId: Number(exam.cycle_id) };

	const preTest = await examsRepository.findSubmission({
		examId: exam.id,
		menteeId: actor.id,
		stage: 'PRE_TEST',
	});
	if (!preTest) {
		throw new AppError('Complete the PRE_TEST before taking the POST_TEST.', 409, 'PRETEST_REQUIRED');
	}

	const modules = await LearningModule.findAll({
		where: {
			thematic_area_id: exam.thematic_area_id,
			status: 'published',
			is_published: true,
			is_authorized: true,
		},
		attributes: ['id', 'thematic_area_id'],
		order: [['id', 'ASC']],
	});

	for (const module of modules) {
		const progress = await resourceProgressService.getProgress({
			menteeId: actor.id,
			module,
			cycleId: exam.cycle_id,
		});
		// Modules without eligible required resources do not impose a completion gate.
		if (progress.totalRequiredResources === 0) continue;

		const confirmed = await LearningModuleProgress.findOne({
			where: {
				mentee_id: actor.id,
				module_id: module.id,
				cycle_id: exam.cycle_id,
				status: 'completed',
			},
		});
		if (!confirmed
			|| progress.status !== 'completed'
			|| progress.incompleteRequiredResources !== 0
			|| progress.completionPercentage !== 100) {
			throw new AppError('Complete and confirm all required modules in this thematic area before taking the POST_TEST.', 409, 'REQUIRED_MODULES_INCOMPLETE');
		}
	}

	return { assignment, cycleId: Number(exam.cycle_id) };
}

module.exports = { assertExamEligibility };
