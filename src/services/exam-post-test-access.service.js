const { sequelize, User } = require('../models');
const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const examsRepository = require('../repositories/exams.repository');
const { assertMenteeExamScope, getPostTestReadiness } = require('./exam-eligibility.service');

function assertMentor(actor) {
	if (String(actor?.role || '').toLowerCase() !== Role.MENTOR) {
		throw new AppError('Only the assigned mentor can manage POST_TEST access.', 403, 'FORBIDDEN');
	}
}

function assertPositiveId(value, field) {
	const id = Number(value);
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw new AppError(`${field} must be a positive integer.`, 400, 'VALIDATION_ERROR');
	}
	return id;
}

async function loadScopedMentee({ examId, menteeId, mentor, transaction }) {
	assertMentor(mentor);
	const parsedExamId = assertPositiveId(examId, 'examId');
	const parsedMenteeId = assertPositiveId(menteeId, 'menteeId');
	const exam = await examsRepository.findExamById(parsedExamId, transaction);
	if (!exam) throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
	const mentee = await User.findByPk(parsedMenteeId, {
		attributes: ['id', 'role', 'facility_id'],
		transaction,
	});
	if (!mentee || String(mentee.role || '').toLowerCase() !== Role.MENTEE || mentee.facility_id == null) {
		throw new AppError('Mentee was not found in the requested examination scope.', 404, 'MENTEE_NOT_FOUND');
	}
	const menteeActor = {
		id: Number(mentee.id),
		role: mentee.role,
		facility_id: mentee.facility_id,
	};
	const facilityId = Number(mentee.facility_id);
	const [, mentorAssignment] = await Promise.all([
		assertMenteeExamScope({ actor: menteeActor, exam, transaction }),
		examsRepository.findMentorMenteeExamAssignment({
			mentorId: mentor.id,
			menteeId: menteeActor.id,
			cycleId: exam.cycle_id,
			thematicAreaId: exam.thematic_area_id,
			facilityId,
		}, transaction),
	]);
	if (!mentorAssignment) {
		throw new AppError('You are not the assigned mentor for this mentee and examination scope.', 403, 'EXAM_ACCESS_DENIED');
	}
	return { exam, menteeActor };
}

async function getPostTestAccessStatus({ examId, menteeId, actor }) {
	const { exam, menteeActor } = await loadScopedMentee({ examId, menteeId, mentor: actor });
	const [readiness, submissionResults] = await Promise.all([
		getPostTestReadiness({ actor: menteeActor, exam }),
		examsRepository.findMenteeSubmissionResults({ examId: exam.id, menteeId: menteeActor.id }),
	]);
	const postTestResult = submissionResults.find((result) => result.stage === 'POST_TEST');
	return {
		examId: Number(exam.id),
		menteeId: Number(menteeActor.id),
		facilityId: Number(menteeActor.facility_id),
		cycleId: Number(exam.cycle_id),
		thematicAreaId: Number(exam.thematic_area_id),
		preTestSubmitted: readiness.preTestSubmitted,
		postTestSubmitted: Boolean(postTestResult),
		postTestScore: postTestResult ? {
			earnedMarks: Number(postTestResult.earned_marks),
			totalMarks: Number(postTestResult.total_marks),
			percentage: Number(postTestResult.percentage),
		} : null,
		requiredModules: readiness.moduleCompletion,
		postTestPublished: readiness.postTestPublished,
		postTestAuthorized: readiness.postTestAuthorized,
		accessGranted: Boolean(readiness.accessGrant),
		grantedAt: readiness.accessGrant?.granted_at || null,
		grantedByMentorId: readiness.accessGrant?.mentor_id ?? null,
		eligibleToGrant: readiness.preTestSubmitted
			&& readiness.moduleCompletion.complete
			&& readiness.postTestPublished
			&& readiness.postTestAuthorized
			&& !readiness.accessGrant,
	};
}

async function grantPostTestAccess({ examId, menteeId, actor }) {
	assertMentor(actor);
	try {
		return await sequelize.transaction(async (transaction) => {
			const { exam, menteeActor } = await loadScopedMentee({ examId, menteeId, mentor: actor, transaction });
			const readiness = await getPostTestReadiness({ actor: menteeActor, exam, transaction });
			if (readiness.accessGrant) {
				throw new AppError('POST_TEST access has already been granted to this mentee.', 409, 'POST_TEST_ACCESS_ALREADY_GRANTED');
			}
			if (!readiness.preTestSubmitted || !readiness.moduleCompletion.complete
				|| !readiness.postTestPublished || !readiness.postTestAuthorized) {
				throw new AppError('PRE_TEST, confirmed required modules, and an authorized POST_TEST are required before access can be granted.', 409, 'POST_TEST_ACCESS_REQUIREMENTS_NOT_MET');
			}
			const grantedAt = new Date();
			const grant = await examsRepository.createPostTestAccessGrant({
				exam_id: exam.id,
				mentee_id: menteeActor.id,
				mentor_id: actor.id,
				facility_id: menteeActor.facility_id,
				cycle_id: exam.cycle_id,
				thematic_area_id: exam.thematic_area_id,
				granted_at: grantedAt,
			}, transaction);
			return {
				examId: Number(exam.id),
				menteeId: Number(menteeActor.id),
				mentorId: Number(actor.id),
				facilityId: Number(menteeActor.facility_id),
				cycleId: Number(exam.cycle_id),
				thematicAreaId: Number(exam.thematic_area_id),
				grantedAt: grant.granted_at || grantedAt,
			};
		});
	} catch (error) {
		if (error?.name === 'SequelizeUniqueConstraintError') {
			throw new AppError('POST_TEST access has already been granted to this mentee.', 409, 'POST_TEST_ACCESS_ALREADY_GRANTED');
		}
		throw error;
	}
}

module.exports = { getPostTestAccessStatus, grantPostTestAccess };
