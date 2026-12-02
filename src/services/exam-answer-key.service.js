const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const repository = require('../repositories/exams.repository');
const Role = require('../enums/role.enum');

const normalize = (role) => String(role || '').trim().toLowerCase();
const validStage = (stage) => {
	const value = String(stage || '').trim().toUpperCase();
	if (!['PRE_TEST', 'POST_TEST'].includes(value)) throw new AppError('stage must be PRE_TEST or POST_TEST.', 400, 'VALIDATION_ERROR');
	return value;
};

function assertAnswerKeyResponseAccess(actor, exam) {
	const role = normalize(actor?.role);
	if (role === Role.MENTEE) throw new AppError('Mentees cannot access examination Answer Keys.', 403, 'FORBIDDEN');
	if (role === Role.MENTOR) return repository.findMentorExamAssignment({ mentorId: actor.id, cycleId: exam.cycle_id, thematicAreaId: exam.thematic_area_id }).then((assignment) => {
		if (!assignment) throw new AppError('You are not assigned to this Exam scope.', 403, 'FORBIDDEN');
	});
	if (![Role.ADMIN, Role.FACILITY_ADMIN].includes(role)) throw new AppError('You do not have permission to access this Answer Key.', 403, 'FORBIDDEN');
	return Promise.resolve();
}

function mapSet(set) {
	const value = set?.get ? set.get({ plain: true }) : set;
	return {
		examId: value.exam.id,
		questionSetId: value.id,
		stage: value.stage,
		version: value.version,
		questions: (value.questions || []).map((question) => ({
			questionId: question.id,
			question: question.question_text,
			marks: question.marks,
			order: question.order_number,
			correctOption: question.answerKey?.correctOption ? {
				id: question.answerKey.correctOption.id,
				label: question.answerKey.correctOption.option_label,
				text: question.answerKey.correctOption.option_text,
			} : null,
		})),
	};
}

async function findSet(examId, stage, actor) {
	const set = await repository.findQuestionSetForAnswerKey({ examId, stage });
	if (!set) throw new AppError('Question set was not found for this Exam stage.', 404, 'EXAM_QUESTION_SET_NOT_FOUND');
	const exam = set.exam?.get ? set.exam.get({ plain: true }) : set.exam;
	if (normalize(actor?.role) === Role.FACILITY_ADMIN) {
		if (actor.facility_id == null || !await repository.findExamDetailsById(examId, { facilityId: actor.facility_id })) {
			throw new AppError('This Exam is outside your facility scope.', 403, 'FORBIDDEN');
		}
	}
	await assertAnswerKeyResponseAccess(actor, exam);
	return set;
}

async function getAnswerKey({ examId, stage, actor }) {
	return mapSet(await findSet(examId, validStage(stage), actor));
}

async function updateAnswerKey({ examId, stage, actor, answers }) {
	const setRecord = await findSet(examId, validStage(stage), actor);
	const set = setRecord?.get ? setRecord.get({ plain: true }) : setRecord;
	const questions = set.questions || [];
	if (!Array.isArray(answers) || answers.length !== questions.length) {
		throw new AppError('Provide exactly one correct option for every question in this stage.', 400, 'VALIDATION_ERROR');
	}
	const qById = new Map(questions.map((q) => [Number(q.id), q]));
	const seen = new Set();
	const records = answers.map((entry) => {
		const questionId = Number(entry?.questionId);
		const optionId = Number(entry?.correctOptionId);
		const question = qById.get(questionId);
		if (!question || seen.has(questionId) || !(question.options || []).some((option) => Number(option.id) === optionId)) {
			throw new AppError('Each Answer Key option must belong to a different question in the selected stage.', 400, 'VALIDATION_ERROR');
		}
		seen.add(questionId);
		return { question_set_id: set.id, question_id: questionId, correct_option_id: optionId, created_by: actor.id, updated_by: actor.id };
	});
	await sequelize.transaction((transaction) => repository.replaceAnswerKeys(set.id, records, transaction));
	return getAnswerKey({ examId, stage, actor });
}

module.exports = { getAnswerKey, updateAnswerKey };
