const AppError = require('../errors/app-error');
const Role = require('../enums/role.enum');
const examsRepository = require('../repositories/exams.repository');
const attemptsRepository = require('../repositories/exam-attempts.repository');
const eligibilityService = require('./exam-eligibility.service');
const { MAX_DURATION_MINUTES } = require('./exam-attempts.service');

const STAGES = ['PRE_TEST', 'POST_TEST'];

function plain(record) {
	return record?.get ? record.get({ plain: true }) : record;
}

function isValidDuration(value) {
	const duration = Number(value);
	return Number.isSafeInteger(duration) && duration >= 1 && duration <= MAX_DURATION_MINUTES;
}

function latestQuestionSet(questionSets, stage, { publishedOnly = false } = {}) {
	return (questionSets || [])
		.filter((set) => set.stage === stage
			&& (!publishedOnly || (set.is_published && set.is_authorized)))
		.sort((left, right) => Number(right.version) - Number(left.version))[0] || null;
}

function toAvailableStage(set, activeAttempt) {
	return {
		stage: set.stage,
		version: Number(set.version),
		totalQuestions: Number(set.total_questions),
		totalMarks: Number(set.total_marks),
		durationMinutes: Number(set.duration_minutes),
		...(activeAttempt ? { activeAttempt: true } : {}),
	};
}

function toExamMetadata(exam, stages, submittedStages) {
	return {
		id: Number(exam.id),
		title: exam.title,
		description: exam.description ?? null,
		cycleId: Number(exam.cycle_id),
		thematicAreaId: Number(exam.thematic_area_id),
		cycle: exam.cycle ? {
			id: Number(exam.cycle.id),
			name: exam.cycle.name,
			status: exam.cycle.status,
		} : null,
		thematicArea: exam.thematicArea ? {
			id: Number(exam.thematicArea.id),
			code: exam.thematicArea.code,
			name: exam.thematicArea.name,
		} : null,
		stages,
		...(submittedStages.length ? { submittedStages } : {}),
	};
}

async function getAvailableExams(actor) {
	const menteeId = Number(actor?.id);
	const facilityId = Number(actor?.facility_id);
	if (String(actor?.role || '').toLowerCase() !== Role.MENTEE
		|| !Number.isSafeInteger(menteeId) || menteeId <= 0
		|| !Number.isSafeInteger(facilityId) || facilityId <= 0) {
		throw new AppError('You do not have permission to discover examinations.', 403, 'FORBIDDEN');
	}

	const exams = await examsRepository.findExamsForMentee({ menteeId, facilityId });
	const availableExams = [];

	for (const record of exams) {
		const exam = plain(record);
		try {
			await eligibilityService.assertMenteeExamScope({ actor, exam });
		} catch (error) {
			if (error instanceof AppError && ['EXAM_ACCESS_DENIED', 'FORBIDDEN'].includes(error.code)) continue;
			throw error;
		}

		const availableStages = [];
		const submittedStages = [];
		for (const stage of STAGES) {
			const [submission, activeAttempt] = await Promise.all([
				attemptsRepository.findSubmission({ examId: exam.id, menteeId, stage }),
				attemptsRepository.findActiveAttempt({ examId: exam.id, menteeId, stage }),
			]);
			if (submission) {
				submittedStages.push(stage);
				continue;
			}

			if (activeAttempt) {
				if (new Date(activeAttempt.deadline_at).getTime() > Date.now()) {
					const activeSet = (exam.questionSets || []).find((set) => set.stage === stage
						&& Number(set.version) === Number(activeAttempt.question_set_version));
					availableStages.push(toActiveStage(activeSet, activeAttempt, stage));
				}
				continue;
			}

			const set = latestQuestionSet(exam.questionSets, stage, { publishedOnly: stage === 'PRE_TEST' });
			if (!set || !set.is_published || !set.is_authorized || !isValidDuration(set.duration_minutes)) continue;

			if (stage === 'POST_TEST') {
				const readiness = await eligibilityService.getPostTestReadiness({ actor, exam });
				if (!readiness.eligible) continue;
			}

			availableStages.push(toAvailableStage(set, false));
		}

		if (availableStages.length || submittedStages.length) {
			availableExams.push(toExamMetadata(exam, availableStages, submittedStages));
		}
	}

	return availableExams;
}

function toActiveStage(activeSet, activeAttempt, stage) {
	return activeSet
		? toAvailableStage(activeSet, true)
		: {
			stage,
			version: Number(activeAttempt.question_set_version),
			totalQuestions: null,
			totalMarks: null,
			durationMinutes: Number(activeAttempt.duration_minutes),
			activeAttempt: true,
		};
}

module.exports = { getAvailableExams };
