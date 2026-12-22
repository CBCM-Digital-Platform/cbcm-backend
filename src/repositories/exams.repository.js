const { Op } = require('sequelize');
const { Exam, ExamQuestionSet, ExamQuestion, ExamOption, ExamAnswerKey, ExamAttempt, ExamResult, ExamAttemptSession, ThematicArea, MentorshipCycle, CycleThematicArea, CycleFacility, Assignment, ExamSubmission, ExamSubmissionAnswer, ExamSubmissionResult, ExamPostTestAccessGrant, ExamQuestionIndex } = require('../models');

function findThematicArea(id, options = {}) {
	return ThematicArea.findByPk(id, options);
}

function findCycle(id, options = {}) {
	return MentorshipCycle.findByPk(id, options);
}

function findCycleThematicArea(cycleId, thematicAreaId, options = {}) {
	return CycleThematicArea.findOne({ where: { cycle_id: cycleId, thematic_area_id: thematicAreaId }, transaction: options });
}

function findExamByScope({ thematicAreaId, cycleId }, transaction, lock = false) {
	return Exam.findOne({ where: { thematic_area_id: thematicAreaId, cycle_id: cycleId, canonical_exam_id: null }, transaction, ...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}) });
}

async function resolveCanonicalExamId(examId, transaction) {
	const exam = await Exam.findByPk(examId, { attributes: ['id', 'canonical_exam_id'], transaction });
	if (!exam) return null;
	return Number(exam.canonical_exam_id || exam.id);
}

function createExam(data, transaction) {
	return Exam.create(data, { transaction });
}

function createQuestion(data, transaction) {
	return ExamQuestion.create(data, { transaction });
}

function createOptions(data, transaction) {
	return ExamOption.bulkCreate(data, { transaction });
}

function createAnswerKey(data, transaction) { return ExamAnswerKey.create(data, { transaction }); }


async function findQuestionSetForAnswerKey({ examId, stage }, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	return ExamQuestionSet.findOne({
		where: { exam_id: canonicalExamId, stage }, order: [['version', 'DESC']], transaction,
		include: [{ model: Exam, as: 'exam', required: true, attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'] }, {
			model: ExamQuestion, as: 'questions', required: true, attributes: ['id', 'question_text', 'marks', 'order_number'],
			include: [{ model: ExamOption, as: 'options', attributes: ['id', 'option_label', 'option_text'] }, { model: ExamAnswerKey, as: 'answerKey', include: [{ model: ExamOption, as: 'correctOption', attributes: ['id', 'option_label', 'option_text'] }] }],
		}],
	});
}

function findQuestionSetById(id, transaction, lock = false) {
	return ExamQuestionSet.findByPk(id, {
		transaction,
		...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}),
	});
}

function countActiveAttemptsForQuestionSet(questionSetId, transaction) {
	return ExamAttemptSession.count({
		where: { question_set_id: questionSetId, status: 'IN_PROGRESS' },
		transaction,
	});
}

async function replaceAnswerKeys(questionSetId, rows, transaction) {
	const existingRows = await ExamAnswerKey.findAll({ where: { question_set_id: questionSetId }, transaction, lock: transaction?.LOCK?.UPDATE });
	const existingByQuestion = new Map(existingRows.map((row) => [Number(row.question_id), row]));
	const creates = [];
	for (const row of rows) {
		const existing = existingByQuestion.get(Number(row.question_id));
		if (!existing) {
			creates.push(row);
			continue;
		}
		await existing.update({ correct_option_id: row.correct_option_id, updated_by: row.updated_by }, { transaction });
	}
	if (creates.length) await ExamAnswerKey.bulkCreate(creates, { transaction });
	return ExamAnswerKey.findAll({ where: { question_set_id: questionSetId }, transaction });
}

async function findExamById(id, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(id, transaction);
	if (canonicalExamId == null) return null;
	return Exam.findByPk(canonicalExamId, {
		attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'],
		transaction,
	});
}

async function findExamDeletionState(examId, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	const exam = await Exam.findByPk(canonicalExamId, { transaction, lock: transaction?.LOCK?.UPDATE });
	if (!exam) return null;
	const relatedExams = await Exam.findAll({
		where: { [Op.or]: [{ id: canonicalExamId }, { canonical_exam_id: canonicalExamId }] },
		attributes: ['id'], transaction,
	});
	const examIds = relatedExams.map((record) => Number(record.id));
	const [submissionCount, resultCount, attemptCount, legacyResultCount, timedAttemptCount] = await Promise.all([
		ExamSubmission.count({ where: { exam_id: { [Op.in]: examIds } }, transaction }),
		ExamSubmissionResult.count({ where: { exam_id: { [Op.in]: examIds } }, transaction }),
		ExamAttempt.count({ where: { exam_id: { [Op.in]: examIds } }, transaction }),
		ExamResult.count({ where: { exam_id: { [Op.in]: examIds } }, transaction }),
		ExamAttemptSession.count({ where: { exam_id: { [Op.in]: examIds } }, transaction }),
	]);
	return { exam, examIds, submissionCount, resultCount, attemptCount, legacyResultCount, timedAttemptCount, legacyAliasCount: Math.max(0, examIds.length - 1) };
}

async function deleteExamTree(examId, transaction) {
	const questionSets = await ExamQuestionSet.findAll({ where: { exam_id: examId }, attributes: ['id'], transaction });
	const questionSetIds = questionSets.map((set) => set.id);
	const questions = await ExamQuestion.findAll({ where: { question_set_id: { [Op.in]: questionSetIds } }, attributes: ['id'], transaction });
	const questionIds = questions.map((question) => question.id);
	// exam_question_index rows reference exam_questions/question_sets/exams
	// with restrictive FKs — remove them first so deletion cannot violate them.
	await ExamQuestionIndex.destroy({ where: { exam_id: examId }, transaction });
	if (questionSetIds.length) await ExamAnswerKey.destroy({ where: { question_set_id: { [Op.in]: questionSetIds } }, transaction });
	if (questionIds.length) await ExamOption.destroy({ where: { question_id: { [Op.in]: questionIds } }, transaction });
	if (questionSetIds.length) await ExamQuestion.destroy({ where: { question_set_id: { [Op.in]: questionSetIds } }, transaction });
	if (questionSetIds.length) await ExamQuestionSet.destroy({ where: { id: { [Op.in]: questionSetIds } }, transaction });
	return Exam.destroy({ where: { id: examId }, transaction });
}

async function findQuestionSetByVersion({ examId, stage, version }, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	return ExamQuestionSet.findOne({ where: { exam_id: canonicalExamId, stage, version }, transaction });
}

async function findLatestQuestionSet({ examId, stage }, transaction, lock = false) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	return ExamQuestionSet.findOne({ where: { exam_id: canonicalExamId, stage }, order: [['version', 'DESC']], transaction, ...(lock ? { lock: transaction?.LOCK?.UPDATE } : {}) });
}

function createQuestionSet(data, transaction) {
	return ExamQuestionSet.create(data, { transaction });
}

function updateQuestionSetStatus(id, values) {
	return ExamQuestionSet.update(values, { where: { id }, returning: true });
}

async function findQuestionSetForPublication({ examId, stage }, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	return ExamQuestionSet.findOne({ where: { exam_id: canonicalExamId, stage }, order: [['version', 'DESC']], transaction });
}

function cycleScopeInclude(facilityId) {
	return {
		model: MentorshipCycle,
		as: 'cycle',
		attributes: ['id', 'name', 'status'],
		...(facilityId == null ? {} : {
			required: true,
			include: [{ model: CycleFacility, as: 'cycleFacilitiesForFilter', attributes: [], where: { facility_id: facilityId }, required: true }],
		}),
	};
}

function findExams({ facilityId } = {}) {
	return Exam.findAll({
		where: { canonical_exam_id: null },
		attributes: ['id', 'title', 'description', 'cycle_id', 'thematic_area_id'],
		include: [cycleScopeInclude(facilityId), { model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'] }, {
			model: ExamQuestionSet, as: 'questionSets', attributes: ['id', 'stage', 'version', 'total_questions', 'total_marks', 'duration_minutes', 'is_published', 'is_authorized'],
		}],
		order: [['created_at', 'DESC'], ['id', 'DESC']],
	});
}

async function findExamsForMentor(mentorId) {
	const assignments = await Assignment.findAll({
		where: {
			mentor_id: mentorId,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
			cycle_id: { [Op.ne]: null },
			thematic_area_id: { [Op.ne]: null },
		},
		attributes: ['cycle_id', 'thematic_area_id'],
	});
	const scopes = [...new Map(assignments.map((assignment) => {
		const cycleId = Number(assignment.cycle_id);
		const thematicAreaId = Number(assignment.thematic_area_id);
		return [`${cycleId}:${thematicAreaId}`, { cycle_id: cycleId, thematic_area_id: thematicAreaId }];
	})).values()];
	if (!scopes.length) return [];

	return Exam.findAll({
		where: { canonical_exam_id: null, [Op.or]: scopes },
		attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'],
		include: [
			cycleScopeInclude(),
			{ model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'] },
			{
				model: ExamQuestionSet,
				as: 'questionSets',
				where: { stage: 'POST_TEST' },
				required: false,
				attributes: ['stage', 'version', 'is_published', 'is_authorized'],
			},
		],
		order: [[{ model: ExamQuestionSet, as: 'questionSets' }, 'version', 'DESC'], ['created_at', 'DESC'], ['id', 'DESC']],
	});
}

async function findExamsForMentee({ menteeId, facilityId }) {
	const assignments = await Assignment.findAll({
		where: {
			mentee_id: menteeId,
			facility_id: facilityId,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
			cycle_id: { [Op.ne]: null },
			thematic_area_id: { [Op.ne]: null },
		},
		attributes: ['cycle_id', 'thematic_area_id'],
	});
	const scopes = [...new Map(assignments.map((assignment) => {
		const cycleId = Number(assignment.cycle_id);
		const thematicAreaId = Number(assignment.thematic_area_id);
		return [`${cycleId}:${thematicAreaId}`, { cycle_id: cycleId, thematic_area_id: thematicAreaId }];
	})).values()];
	if (!scopes.length) return [];

	return Exam.findAll({
		where: { canonical_exam_id: null, [Op.or]: scopes },
		attributes: ['id', 'title', 'description', 'cycle_id', 'thematic_area_id'],
		include: [
			cycleScopeInclude(facilityId),
			{ model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'] },
			{
				model: ExamQuestionSet,
				as: 'questionSets',
				where: { stage: { [Op.in]: ['PRE_TEST', 'POST_TEST'] } },
				required: false,
				attributes: ['id', 'stage', 'version', 'total_questions', 'total_marks', 'duration_minutes', 'is_published', 'is_authorized'],
			},
		],
		order: [[{ model: ExamQuestionSet, as: 'questionSets' }, 'version', 'DESC'], ['created_at', 'DESC'], ['id', 'DESC']],
	});
}

async function findExamDetailsById(id, { facilityId } = {}) {
	const canonicalExamId = await resolveCanonicalExamId(id);
	if (canonicalExamId == null) return null;
	return Exam.findOne({
		where: { id: canonicalExamId, canonical_exam_id: null },
		attributes: ['id', 'title', 'description', 'cycle_id', 'thematic_area_id'],
		include: [cycleScopeInclude(facilityId), { model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'] }, {
			model: ExamQuestionSet, as: 'questionSets', attributes: ['id', 'stage', 'version', 'total_questions', 'total_marks', 'duration_minutes', 'is_published', 'is_authorized'],
			include: [{ model: ExamQuestion, as: 'questions', attributes: ['id', 'question_text', 'question_type', 'marks', 'order_number'], include: [{ model: ExamOption, as: 'options', attributes: ['id', 'option_label', 'option_text'] }] }],
		}],
		order: [[{ model: ExamQuestionSet, as: 'questionSets' }, 'stage', 'ASC'], [{ model: ExamQuestionSet, as: 'questionSets' }, 'version', 'DESC'], [{ model: ExamQuestionSet, as: 'questionSets' }, { model: ExamQuestion, as: 'questions' }, 'order_number', 'ASC']],
	});
}

function findMentorExamAssignment({ mentorId, cycleId, thematicAreaId, facilityId }, transaction) {
	return Assignment.findOne({
		where: {
			mentor_id: mentorId,
			cycle_id: cycleId,
			thematic_area_id: thematicAreaId,
			...(facilityId == null ? {} : { facility_id: facilityId }),
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
		},
		attributes: ['id', 'mentor_id', 'facility_id', 'cycle_id', 'thematic_area_id'],
		transaction,
	});
}

function findMentorMenteeExamAssignment({ mentorId, menteeId, cycleId, thematicAreaId, facilityId }, transaction) {
	return Assignment.findOne({
		where: {
			mentor_id: mentorId,
			mentee_id: menteeId,
			cycle_id: cycleId,
			thematic_area_id: thematicAreaId,
			facility_id: facilityId,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
		},
		attributes: ['id', 'mentor_id', 'mentee_id', 'facility_id', 'cycle_id', 'thematic_area_id'],
		transaction,
	});
}

function findMenteeExamAssignment({ menteeId, cycleId, thematicAreaId, facilityId }, transaction) {
	return Assignment.findOne({
		where: {
			mentee_id: menteeId,
			cycle_id: cycleId,
			thematic_area_id: thematicAreaId,
			facility_id: facilityId,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
		},
		attributes: ['id', 'mentee_id', 'facility_id', 'cycle_id', 'thematic_area_id'],
		transaction,
	});
}

function findPublishedExams({ cycleId, thematicAreaId, stage }) {
	return ExamQuestionSet.findAll({
		where: { stage, is_published: true, is_authorized: true },
		include: [{ model: Exam, as: 'exam', required: true, where: { cycle_id: cycleId, thematic_area_id: thematicAreaId, canonical_exam_id: null }, attributes: ['id', 'title', 'description', 'cycle_id', 'thematic_area_id'] }, {
			model: ExamQuestion, as: 'questions', required: true,
			attributes: ['id', 'question_text', 'marks', 'order_number'],
			include: [{ model: ExamOption, as: 'options', required: true, attributes: ['id', 'option_label', 'option_text'] }],
		}],
		order: [['version', 'DESC'], [{ model: ExamQuestion, as: 'questions' }, 'order_number', 'ASC'], [{ model: ExamQuestion, as: 'questions' }, { model: ExamOption, as: 'options' }, 'option_label', 'ASC']],
	});
}

async function findPublishedExamForSubmission(examId, stage, transaction) {
	const canonicalExamId = await resolveCanonicalExamId(examId, transaction);
	if (canonicalExamId == null) return null;
	const questionSet = await ExamQuestionSet.findOne({
		where: { exam_id: canonicalExamId, stage, is_published: true, is_authorized: true },
		include: [{ model: Exam, as: 'exam', required: true, attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'] }],
		order: [['version', 'DESC']],
		transaction,
	});
	if (!questionSet) return null;

	const questions = await ExamQuestion.findAll({
		where: { question_set_id: questionSet.id },
		attributes: ['id', 'marks', 'order_number'],
		include: [
			{ model: ExamOption, as: 'options', required: true, attributes: ['id', 'question_id'] },
			{ model: ExamAnswerKey, as: 'answerKey', required: true, attributes: ['correct_option_id'] },
		],
		order: [['order_number', 'ASC']],
		transaction,
	});

	const setValue = questionSet.get({ plain: true });
	return {
		...setValue,
		exam: setValue.exam,
		questions: questions.map((question) => question.get({ plain: true })),
	};
}

function findSubmission({ examId, menteeId, stage }, transaction) {
	return ExamSubmission.findOne({ where: { exam_id: examId, mentee_id: menteeId, stage }, transaction });
}

function findPostTestAccessGrant({ examId, menteeId }, transaction) {
	return ExamPostTestAccessGrant.findOne({ where: { exam_id: examId, mentee_id: menteeId }, transaction });
}

function createPostTestAccessGrant(data, transaction) {
	return ExamPostTestAccessGrant.create(data, { transaction });
}

function createSubmission(data, transaction) {
	return ExamSubmission.create(data, { transaction });
}

function createSubmissionAnswers(data, transaction) {
	return ExamSubmissionAnswer.bulkCreate(data, { transaction });
}

function createSubmissionResult(data, transaction) {
	return ExamSubmissionResult.create(data, { transaction });
}

async function findMenteeSubmissionResults({ examId, menteeId }) {
	const canonicalExamId = await resolveCanonicalExamId(examId);
	if (canonicalExamId == null) return [];
	return ExamSubmissionResult.findAll({
		where: { exam_id: canonicalExamId, mentee_id: menteeId },
		attributes: ['id', 'submission_id', 'exam_id', 'question_set_id', 'mentee_id', 'stage', 'earned_marks', 'total_marks', 'percentage', 'evaluated_at'],
		order: [['stage', 'ASC']],
	});
}

module.exports = {
	findThematicArea,
	findCycle,
	findCycleThematicArea,
	findExamByScope,
	resolveCanonicalExamId,
	findQuestionSetByVersion,
	findLatestQuestionSet,
	createQuestionSet,
	updateQuestionSetStatus,
	findQuestionSetForPublication,
	createExam,
	createQuestion,
	createOptions,
	createAnswerKey,
	findQuestionSetForAnswerKey,
	findQuestionSetById,
	countActiveAttemptsForQuestionSet,
	replaceAnswerKeys,
	findExamById,
	findExamDeletionState,
	deleteExamTree,
	findExams,
	findExamsForMentor,
	findExamsForMentee,
	findExamDetailsById,
	findMentorExamAssignment,
	findMentorMenteeExamAssignment,
	findMenteeExamAssignment,
	findPublishedExams,
	findPublishedExamForSubmission,
	findSubmission,
	findPostTestAccessGrant,
	createPostTestAccessGrant,
	createSubmission,
	createSubmissionAnswers,
	createSubmissionResult,
	findMenteeSubmissionResults,
};
