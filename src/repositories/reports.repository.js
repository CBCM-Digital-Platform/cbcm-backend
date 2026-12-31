// src/repositories/reports.repository.js
const { Op } = require('sequelize');
const {
	User,
	Facility,
	MentorshipCycle,
	ThematicArea,
	Assignment,
	Assessment,
	ClinicalEncounter,
	Certificate,
	LearningModule,
	LearningModuleProgress,
	Exam,
	ExamSubmission,
	ExamSubmissionResult,
	ExamSubmissionAnswer,
	ExamQuestion,
	ExamAnswerKey,
	AssessmentPracticalItemResult,
	AssessmentPracticalResult,
	PracticalChecklistItem,
	sequelize,
} = require('../models');

const PLAIN = { raw: true };

function inList(field, ids) {
	if (ids == null) return {};
	// An explicit empty list must match nothing, not everything.
	return { [field]: { [Op.in]: ids.length ? ids : [-1] } };
}

function dateRange(field, dateFrom, dateTo) {
	const range = {};
	if (dateFrom) range[Op.gte] = new Date(dateFrom);
	if (dateTo) range[Op.lte] = new Date(dateTo);
	return Object.keys(range).length ? { [field]: range } : {};
}

// Resolve the facility id set for a report scope. Geo filters use
// case-insensitive substring matching because stored values vary
// (e.g. "Amhara" vs "Amhara Region").
async function findScopedFacilities({ region, zone_or_subcity, woreda, facility_id, search } = {}) {
	const conditions = [];
	if (facility_id) conditions.push({ id: facility_id });
	const like = (field, value) => sequelize.where(
		sequelize.fn('lower', sequelize.col(field)),
		{ [Op.like]: `%${String(value).toLowerCase()}%` },
	);
	if (region) conditions.push(like('region', region));
	if (zone_or_subcity) conditions.push(like('zone', zone_or_subcity));
	if (woreda) conditions.push(like('woreda', woreda));
	if (search) {
		conditions.push({
			[Op.or]: [like('name', search), like('region', search), like('zone', search), like('woreda', search)],
		});
	}
	const rows = await Facility.findAll({
		where: conditions.length ? { [Op.and]: conditions } : {},
		attributes: ['id', 'name', 'region', 'zone', 'woreda'],
		...PLAIN,
	});
	return rows;
}

async function findMentees({ facilityIds, thematicAreaId, search } = {}) {
	const conditions = [{ role: 'mentee' }];
	if (facilityIds) conditions.push({ facility_id: { [Op.in]: facilityIds } });
	if (thematicAreaId) conditions.push({ thematic_area_id: thematicAreaId });
	if (search) {
		const term = `%${String(search).toLowerCase()}%`;
		conditions.push({
			[Op.or]: [
				sequelize.where(sequelize.fn('lower', sequelize.col('full_name')), { [Op.like]: term }),
				sequelize.where(sequelize.fn('lower', sequelize.col('email')), { [Op.like]: term }),
			],
		});
	}
	return User.findAll({
		where: { [Op.and]: conditions },
		attributes: ['id', 'full_name', 'email', 'role', 'facility_id', 'thematic_area_id', 'status', 'highest_qualification', 'training_status'],
		...PLAIN,
	});
}

async function findMenteeIdsByCycle(cycleId, facilityIds = null) {
	const where = { cycle_id: cycleId, mentee_id: { [Op.ne]: null } };
	if (facilityIds) where.facility_id = { [Op.in]: facilityIds };
	const [fromAssignments, fromAssessments] = await Promise.all([
		Assignment.findAll({ where, attributes: ['mentee_id'], group: ['mentee_id'], ...PLAIN }),
		Assessment.findAll({ where, attributes: ['mentee_id'], group: ['mentee_id'], ...PLAIN }),
	]);
	return new Set([...fromAssignments, ...fromAssessments].map((row) => row.mentee_id));
}

async function findAssignments({ facilityIds, cycleId, thematicAreaId, mentorId, menteeIds, status } = {}) {
	const where = {};
	Object.assign(where, inList('facility_id', facilityIds), inList('mentee_id', menteeIds));
	if (cycleId) where.cycle_id = cycleId;
	if (thematicAreaId) where.thematic_area_id = thematicAreaId;
	if (mentorId) where.mentor_id = mentorId;
	if (status) where.status = status;
	return Assignment.findAll({
		where,
		attributes: ['id', 'mentor_id', 'mentee_id', 'facility_id', 'cycle_id', 'thematic_area_id', 'status', 'assigned_at', 'unassigned_at'],
		...PLAIN,
	});
}

async function findAssessments({ facilityIds, cycleId, thematicAreaId, menteeIds, mentorId, dateFrom, dateTo } = {}) {
	const where = {};
	Object.assign(where, inList('facility_id', facilityIds), inList('mentee_id', menteeIds));
	if (cycleId) where.cycle_id = cycleId;
	if (thematicAreaId) where.thematic_area_id = thematicAreaId;
	if (mentorId) where.mentor_id = mentorId;
	Object.assign(where, dateRange('updated_at', dateFrom, dateTo));
	return Assessment.findAll({
		where,
		attributes: [
			'id', 'mentee_id', 'mentor_id', 'facility_id', 'cycle_id', 'thematic_area_id',
			'status', 'aggregate_score', 'theory_score', 'theory_passed',
			'pre_test_score', 'pre_test_passed', 'pre_test_synced_at',
			'post_test_score', 'post_test_passed', 'post_test_synced_at',
			'practical_score', 'practical_passed', 'practical_assessed_at',
			'practical_assessed_by', 'practical_checklist_id', 'finalized_at',
			'created_at', 'updated_at',
		],
		...PLAIN,
	});
}

async function findEncounters({ facilityIds, mentorId, menteeIds, sessionFormat, dateFrom, dateTo, cycleId, thematicAreaId } = {}) {
	const where = {};
	Object.assign(where, inList('facility_id', facilityIds), inList('mentee_id', menteeIds));
	if (mentorId) where.mentor_id = mentorId;
	if (sessionFormat && sessionFormat !== 'all') where.mode = sessionFormat;
	Object.assign(where, dateRange('scheduled_at', dateFrom, dateTo));
	const assignmentWhere = {};
	if (cycleId) assignmentWhere.cycle_id = cycleId;
	if (thematicAreaId) assignmentWhere.thematic_area_id = thematicAreaId;
	const rows = await ClinicalEncounter.findAll({
		where,
		attributes: [
			'id', 'assignment_id', 'mentor_id', 'mentee_id', 'facility_id', 'mode',
			'scheduled_at', 'started_at', 'ended_at', 'duration_minutes', 'status',
			'created_at', 'updated_at',
		],
		...(Object.keys(assignmentWhere).length ? { include: [{ model: Assignment, as: 'assignment', attributes: [], required: true, where: assignmentWhere }] } : {}),
		...PLAIN,
	});
	return rows;
}

async function findCertificates({ menteeIds, cycleId, thematicAreaId, dateFrom, dateTo } = {}) {
	const where = {};
	Object.assign(where, inList('mentee_id', menteeIds));
	if (cycleId) where.cycle_id = cycleId;
	if (thematicAreaId) where.thematic_area_id = thematicAreaId;
	Object.assign(where, dateRange('issued_at', dateFrom, dateTo));
	return Certificate.findAll({
		where,
		attributes: ['id', 'mentee_id', 'cycle_id', 'thematic_area_id', 'mentee_name_snapshot', 'status', 'issued_at', 'version'],
		...PLAIN,
	});
}

async function findModuleProgress({ menteeIds, cycleId, thematicAreaId } = {}) {
	const where = {};
	Object.assign(where, inList('mentee_id', menteeIds));
	if (cycleId) where.cycle_id = cycleId;
	return LearningModuleProgress.findAll({
		where,
		attributes: ['id', 'mentee_id', 'module_id', 'cycle_id', 'status', 'completion_percentage', 'completed_at', 'assigned_at'],
		...(thematicAreaId ? { include: [{ model: LearningModule, as: 'module', attributes: [], required: true, where: { thematic_area_id: thematicAreaId } }] } : {}),
		...PLAIN,
	});
}

async function findPublishedModules({ thematicAreaIds = null } = {}) {
	const where = { is_published: true };
	if (thematicAreaIds && thematicAreaIds.length) where.thematic_area_id = { [Op.in]: thematicAreaIds };
	return LearningModule.findAll({
		where,
		attributes: ['id', 'title', 'thematic_area_id', 'status', 'is_published'],
		...PLAIN,
	});
}

async function findMenteeIdsByMentor(mentorId, facilityIds = null) {
	const base = { mentor_id: mentorId, mentee_id: { [Op.ne]: null } };
	if (facilityIds) base.facility_id = { [Op.in]: facilityIds };
	const [fromAssignments, fromAssessments] = await Promise.all([
		Assignment.findAll({ where: base, attributes: ['mentee_id'], group: ['mentee_id'], ...PLAIN }),
		Assessment.findAll({ where: base, attributes: ['mentee_id'], group: ['mentee_id'], ...PLAIN }),
	]);
	return new Set([...fromAssignments, ...fromAssessments].map((row) => row.mentee_id));
}

async function findPracticalResults(assessmentIds = []) {
	if (!assessmentIds.length) return [];
	return AssessmentPracticalResult.findAll({
		where: { assessment_id: { [Op.in]: assessmentIds }, status: 'submitted' },
		attributes: ['id', 'assessment_id', 'module_id', 'practical_score', 'practical_passed', 'practical_percentage', 'evaluated_at', 'submitted_at'],
		...PLAIN,
	});
}

async function findExams({ ids = null, cycleId = null, thematicAreaId = null } = {}) {
	const where = {};
	if (ids && ids.length) where.id = { [Op.in]: ids };
	if (cycleId) where.cycle_id = cycleId;
	if (thematicAreaId) where.thematic_area_id = thematicAreaId;
	return Exam.findAll({
		where,
		attributes: ['id', 'title', 'cycle_id', 'thematic_area_id'],
		...PLAIN,
	});
}

// Exam submission results carry pre/post test scores per mentee/exam/stage.
async function findExamSubmissionResults({ menteeIds, dateFrom, dateTo } = {}) {
	const where = {};
	Object.assign(where, inList('mentee_id', menteeIds), dateRange('evaluated_at', dateFrom, dateTo));
	return ExamSubmissionResult.findAll({
		where,
		attributes: ['id', 'exam_id', 'mentee_id', 'stage', 'percentage', 'passed', 'evaluated_at'],
		...PLAIN,
	});
}

// Most-missed theory questions: submissions -> answers -> answer keys.
// Cycle/thematic-area scoping is applied in JS via the exam lookup.
async function findMissedQuestions({ menteeIds, cycleId, thematicAreaId, dateFrom, dateTo, limit = 20 } = {}) {
	const submissionWhere = {};
	Object.assign(submissionWhere, inList('mentee_id', menteeIds), dateRange('submitted_at', dateFrom, dateTo));
	const submissions = await ExamSubmission.findAll({
		where: submissionWhere,
		attributes: ['id', 'mentee_id', 'exam_id', 'stage'],
		...PLAIN,
	});
	if (!submissions.length) return [];

	const examIds = [...new Set(submissions.map((row) => row.exam_id))];
	const exams = await findExams({ ids: examIds, cycleId, thematicAreaId });
	const allowedExamIds = new Set(exams.map((row) => row.id));
	const examById = new Map(exams.map((row) => [row.id, row]));
	const scopedSubmissions = submissions.filter((row) => allowedExamIds.has(row.exam_id));
	if (!scopedSubmissions.length) return [];
	const submissionIds = scopedSubmissions.map((row) => row.id);
	const submissionById = new Map(scopedSubmissions.map((row) => [row.id, row]));

	const answers = await ExamSubmissionAnswer.findAll({
		where: { submission_id: { [Op.in]: submissionIds } },
		attributes: ['id', 'submission_id', 'question_id', 'selected_option_id'],
		...PLAIN,
	});
	if (!answers.length) return [];

	const questionIds = [...new Set(answers.map((row) => row.question_id))];
	const [questions, keys] = await Promise.all([
		ExamQuestion.findAll({ where: { id: { [Op.in]: questionIds } }, attributes: ['id', 'exam_id', 'question_text', 'marks'], ...PLAIN }),
		ExamAnswerKey.findAll({
			where: { question_id: { [Op.in]: questionIds } },
			attributes: ['question_id', 'correct_option_id'],
			...PLAIN,
		}),
	]);
	const questionById = new Map(questions.map((row) => [row.id, row]));
	const correctByQuestion = new Map(keys.map((row) => [row.question_id, row.correct_option_id]));

	const stats = new Map();
	for (const answer of answers) {
		const submission = submissionById.get(answer.submission_id);
		const question = questionById.get(answer.question_id);
		if (!submission || !question) continue;
		const correctOptionId = correctByQuestion.get(answer.question_id);
		if (correctOptionId == null) continue; // unkeyed questions cannot be scored
		const isCorrect = Number(answer.selected_option_id) === Number(correctOptionId);
		const key = question.id;
		if (!stats.has(key)) {
			const exam = examById.get(question.exam_id);
			stats.set(key, {
				question_id: question.id,
				question_text: question.question_text,
				exam_id: question.exam_id,
				thematic_area_id: exam ? exam.thematic_area_id : null,
				attempt_count: 0,
				wrong_count: 0,
			});
		}
		const entry = stats.get(key);
		entry.attempt_count += 1;
		if (!isCorrect) entry.wrong_count += 1;
	}

	return [...stats.values()]
		.map((entry) => ({
			...entry,
			wrong_answer_rate: entry.attempt_count ? Math.round((entry.wrong_count / entry.attempt_count) * 1000) / 10 : 0,
		}))
		.sort((a, b) => b.wrong_count - a.wrong_count || b.attempt_count - a.attempt_count)
		.slice(0, limit);
}

// Top OSCE / practical checklist failures (critical-step failures).
async function findOsceFailures({ menteeIds, cycleId, thematicAreaId, dateFrom, dateTo, criticalOnly = true, limit = 20 } = {}) {
	const assessmentWhere = {};
	Object.assign(assessmentWhere, inList('mentee_id', menteeIds), dateRange('created_at', dateFrom, dateTo));
	if (cycleId) assessmentWhere.cycle_id = cycleId;
	if (thematicAreaId) assessmentWhere.thematic_area_id = thematicAreaId;
	const assessments = await Assessment.findAll({
		where: assessmentWhere,
		attributes: ['id', 'cycle_id', 'thematic_area_id'],
		...PLAIN,
	});
	if (!assessments.length) return [];
	const assessmentById = new Map(assessments.map((row) => [row.id, row]));

	const results = await AssessmentPracticalItemResult.findAll({
		where: {
			assessment_id: { [Op.in]: [...assessmentById.keys()] },
			status: 'submitted',
		},
		attributes: ['id', 'assessment_id', 'checklist_item_id', 'rating', 'score', 'procedure', 'practical_checklist_id'],
		...PLAIN,
	});
	if (!results.length) return [];

	const itemIds = [...new Set(results.map((row) => row.checklist_item_id).filter(Boolean))];
	const items = await PracticalChecklistItem.findAll({
		where: { id: { [Op.in]: itemIds } },
		attributes: ['id', 'checklist_id', 'item_text', 'is_critical', 'is_required'],
		...PLAIN,
	});
	const itemById = new Map(items.map((row) => [row.id, row]));

	const stats = new Map();
	for (const result of results) {
		const item = itemById.get(result.checklist_item_id);
		if (!item) continue;
		if (criticalOnly && !item.is_critical) continue;
		const failed = result.rating === 'POOR' || (result.score != null && result.score <= 0);
		const key = item.id;
		if (!stats.has(key)) {
			stats.set(key, {
				checklist_item_id: item.id,
				item_text: item.item_text,
				is_critical: Boolean(item.is_critical),
				procedure: result.procedure || null,
				practical_checklist_id: result.practical_checklist_id || null,
				fail_count: 0,
				evaluation_count: 0,
			});
		}
		const entry = stats.get(key);
		entry.evaluation_count += 1;
		if (failed) entry.fail_count += 1;
	}

	return [...stats.values()]
		.map((entry) => ({
			...entry,
			fail_rate: entry.evaluation_count ? Math.round((entry.fail_count / entry.evaluation_count) * 1000) / 10 : 0,
		}))
		.sort((a, b) => b.fail_count - a.fail_count || b.fail_rate - a.fail_rate)
		.slice(0, limit);
}

async function findLookupMaps() {
	const [users, facilities, cycles, thematicAreas, modules] = await Promise.all([
		User.findAll({ attributes: ['id', 'full_name', 'role', 'facility_id', 'thematic_area_id', 'status'], ...PLAIN }),
		Facility.findAll({ attributes: ['id', 'name', 'region', 'zone', 'woreda'], ...PLAIN }),
		MentorshipCycle.findAll({ attributes: ['id', 'name', 'status', 'start_date', 'end_date'], ...PLAIN }),
		ThematicArea.findAll({ attributes: ['id', 'code', 'name'], ...PLAIN }),
		LearningModule.findAll({ attributes: ['id', 'title', 'thematic_area_id'], ...PLAIN }),
	]);
	return {
		users: new Map(users.map((row) => [row.id, row])),
		facilities: new Map(facilities.map((row) => [row.id, row])),
		cycles: new Map(cycles.map((row) => [row.id, row])),
		thematicAreas: new Map(thematicAreas.map((row) => [row.id, row])),
		modules: new Map(modules.map((row) => [row.id, row])),
	};
}

module.exports = {
	findScopedFacilities,
	findMentees,
	findMenteeIdsByCycle,
	findMenteeIdsByMentor,
	findPracticalResults,
	findAssignments,
	findAssessments,
	findEncounters,
	findCertificates,
	findModuleProgress,
	findPublishedModules,
	findExamSubmissionResults,
	findExams,
	findMissedQuestions,
	findOsceFailures,
	findLookupMaps,
};
