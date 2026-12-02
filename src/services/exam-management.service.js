const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const { sequelize } = require('../models');
const repository = require('../repositories/exams.repository');
const { toExamSummary, toExamDetails } = require('../dtos/response/exam-management.response.dto');

const roleOf = (actor) => String(actor?.role || '').toLowerCase();

async function listExams(actor) {
	const role = roleOf(actor);
	const facilityId = role === Role.FACILITY_ADMIN ? actor.facility_id : undefined;
	if (role === Role.FACILITY_ADMIN && facilityId == null) throw new AppError('Facility scope is required.', 403, 'FORBIDDEN');
	return (await repository.findExams({ facilityId })).map(toExamSummary);
}

async function getExam(examId, actor) {
	const role = roleOf(actor);
	let exam;
	if (role === Role.FACILITY_ADMIN) {
		if (actor.facility_id == null) throw new AppError('Facility scope is required.', 403, 'FORBIDDEN');
		exam = await repository.findExamDetailsById(examId, { facilityId: actor.facility_id });
	} else {
		exam = await repository.findExamDetailsById(examId);
		if (role === Role.MENTOR && exam) {
			const assignment = await repository.findMentorExamAssignment({ mentorId: actor.id, cycleId: exam.cycle_id, thematicAreaId: exam.thematic_area_id });
			if (!assignment) exam = null;
		}
	}
	if (!exam) throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
	return toExamDetails(exam);
}

async function deleteExam(examId, actor) {
	if (roleOf(actor) !== Role.ADMIN) throw new AppError('Only an administrator can delete an examination.', 403, 'FORBIDDEN');
	try {
		return await sequelize.transaction(async (transaction) => {
			const state = await repository.findExamDeletionState(examId, transaction);
			if (!state) throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
			if (state.submissionCount || state.resultCount || state.attemptCount || state.legacyResultCount) {
				throw new AppError('This Exam has submission history and cannot be deleted.', 409, 'EXAM_HAS_SUBMISSIONS');
			}
			await repository.deleteExamTree(examId, transaction);
			return { examId: Number(examId), deleted: true };
		});
	} catch (error) {
		if (error instanceof AppError) throw error;
		if (error?.name === 'SequelizeForeignKeyConstraintError') {
			throw new AppError('This Exam is referenced by existing records and cannot be deleted.', 409, 'EXAM_HAS_DEPENDENCIES');
		}
		throw error;
	}
}

module.exports = { listExams, getExam, deleteExam };
