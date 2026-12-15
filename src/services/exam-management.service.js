const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const { sequelize } = require('../models');
const repository = require('../repositories/exams.repository');
const { toExamSummary, toMentorExamSummary, toExamDetails } = require('../dtos/response/exam-management.response.dto');

const roleOf = (actor) => String(actor?.role || '').toLowerCase();

async function listExams(actor) {
	const role = roleOf(actor);
	if (role === Role.ADMIN) {
		return (await repository.findExams()).map(toExamSummary);
	}
	if (role === Role.MENTOR) {
		const mentorId = Number(actor?.id);
		if (!Number.isSafeInteger(mentorId) || mentorId <= 0) {
			throw new AppError('Mentor identity is required to list assigned examinations.', 403, 'FORBIDDEN');
		}
		return (await repository.findExamsForMentor(mentorId)).map(toMentorExamSummary);
	}
	throw new AppError('You do not have permission to list examinations.', 403, 'FORBIDDEN');
}

async function getExam(examId, actor) {
	const role = roleOf(actor);
	if (role !== Role.ADMIN) {
		throw new AppError('You do not have permission to access Exam question content.', 403, 'FORBIDDEN');
	}
	const exam = await repository.findExamDetailsById(examId);
	if (!exam) throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
	return toExamDetails(exam);
}

async function deleteExam(examId, actor) {
	if (roleOf(actor) !== Role.ADMIN) throw new AppError('Only an administrator can delete an examination.', 403, 'FORBIDDEN');
	try {
		return await sequelize.transaction(async (transaction) => {
			const state = await repository.findExamDeletionState(examId, transaction);
			if (!state) throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
			if (state.submissionCount || state.resultCount || state.attemptCount || state.legacyResultCount || state.timedAttemptCount) {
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
