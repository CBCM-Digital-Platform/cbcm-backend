// src/services/assessments.service.js
const { sequelize, Assessment, AssessmentCriteriaScore, AssessmentChecklistItem, AssessmentEvidence, AssessmentPracticalResult, AssessmentPracticalItemResult, LearningModule, User, Facility, MentorshipCycle, ThematicArea, Assignment } = require('../models');
const { Op } = require('sequelize');
const AppError = require('../errors/app-error');
const { canAccessFacility, canAccessUser, SYSTEM_ADMIN_ROLES, FACILITY_ADMIN_ROLES } = require('../constants/roles.constants');
const AssessmentStatus = require('../enums/assessment-status.enum');
const CycleStatus = require('../enums/cycle-status.enum');
const AssignmentStatus = require('../enums/assignment-status.enum');
const repository = require('../repositories/assessments.repository');
const assignmentsRepository = require('../repositories/assignments.repository');
const examsRepository = require('../repositories/exams.repository');
const progressService = require('./progress.service');
const Role = require('../enums/role.enum');
const { logActivity } = require('../utils/activity-logger.util');
const notificationService = require('./notifications.service');
const passingRulesService = require('./assessment-passing-rules.service');
const learningRepository = require('../repositories/learning.repository');

const ASSESSMENT_FIELDS = [
	'mentee_id', 'mentor_id', 'facility_id', 'cycle_id', 'thematic_area_id', 'status',
	'aggregate_score', 'feedback', 'prerequisites_met',
	'practical_passed', 'practical_score', 'practical_assessed_by', 'practical_assessed_at',
	'practical_feedback', 'practical_checklist_id', 'practical_checklist_version',
	'pre_test_score', 'pre_test_passed', 'pre_test_synced_at',
	'post_test_score', 'post_test_passed', 'post_test_synced_at',
	'passing_rule_id', 'passing_rule_snapshot', 'finalized_at',
];

const PRACTICAL_RESPONSE_STATUSES = ['performed_correctly', 'needs_improvement', 'not_observed', 'not_applicable'];

// Mentor rating options for every practical checklist item. The backend is
// the source of truth: clients submit a rating, never a numeric score.
const PRACTICAL_ITEM_RATINGS = {
	EXCELLENT: 5,
	VERY_GOOD: 4,
	GOOD: 3,
	SATISFACTORY: 2,
	POOR: 1,
};
const PRACTICAL_ITEM_RATING_OPTIONS = Object.entries(PRACTICAL_ITEM_RATINGS).map(([rating, score]) => ({ rating, score }));

// The configured practical_threshold is a percentage (0-100), matching the
// other passing-rule thresholds. Module-scoped practical results are already
// stored as percentages and compare directly. The legacy assessment-level
// practical_score is a 1-5 mentor rating, so it is converted to a percentage
// (score * 20) before comparison.
function practicalThresholdPercent(threshold) {
	const value = Number(threshold);
	return Number.isFinite(value) ? value : null;
}

function legacyPracticalScorePercent(score) {
	const value = Number(score);
	return Number.isFinite(value) ? value * 20 : null;
}

function roundPercentage(value) {
	return Math.round(value * 100) / 100;
}

function toAssessmentResponse(assessment) {
	if (!assessment) return null;
	const value = assessment.toJSON ? assessment.toJSON() : assessment;
	return Object.fromEntries(
		['id', ...ASSESSMENT_FIELDS, 'created_at', 'updated_at']
			.filter((field) => value[field] !== undefined)
			.map((field) => [field, value[field]])
	);
}

function toAssessmentDetailResponse(assessment) {
	if (!assessment) return null;
	const value = assessment.toJSON ? assessment.toJSON() : assessment;
	const response = toAssessmentResponse(assessment);

	if (value.criteriaScores) {
		response.pre_test_scores = value.criteriaScores.map((cs) => ({
			id: cs.id,
			criterion: cs.criterion,
			score: cs.score,
		}));
	}

	if (value.checklistItems) {
		const checklistScopeOf = (ci) => {
			const checklist = ci.templateItem?.checklist || ci.templateItem?.checklist?.toJSON?.() || null;
			const plain = checklist?.toJSON ? checklist.toJSON() : checklist;
			const moduleInfo = plain?.module?.toJSON ? plain.module.toJSON() : plain?.module;
			return {
				module_id: plain?.module_id ?? null,
				module_title: moduleInfo?.title ?? null,
				procedure: plain?.procedure ?? null,
				practical_checklist_id: plain?.id ?? null,
				practical_checklist_version: plain?.version ?? null,
			};
		};
		response.checklist_items = value.checklistItems.map((ci) => {
			const item = ci.toJSON ? ci.toJSON() : ci;
			const scope = checklistScopeOf(item);
			return {
				id: item.id,
				checklist_item_id: item.checklist_item_id ?? null,
				item: item.item,
				checked: item.checked,
				score: item.score,
				required: item.required,
				response_status: item.response_status ?? null,
				comment: item.comment ?? null,
				not_applicable_reason: item.not_applicable_reason ?? null,
				module_id: scope.module_id,
				module_title: scope.module_title,
				procedure: scope.procedure,
				practical_checklist_id: scope.practical_checklist_id,
				practical_checklist_version: scope.practical_checklist_version,
			};
		});

		// Group items by the practical examination they belong to so items
		// from different modules/procedures are never presented as one exam.
		const groups = new Map();
		for (const item of response.checklist_items) {
			const key = `${item.module_id ?? 'none'}::${item.procedure ?? 'none'}::${item.practical_checklist_id ?? 'none'}`;
			if (!groups.has(key)) {
				groups.set(key, {
					module_id: item.module_id,
					module_title: item.module_title,
					procedure: item.procedure,
					practical_checklist_id: item.practical_checklist_id,
					practical_checklist_version: item.practical_checklist_version,
					items: [],
				});
			}
			groups.get(key).items.push(item);
		}
		response.practical_checklist_groups = [...groups.values()];
	}

	if (value.evidence) {
		response.evidence = value.evidence.map((ev) => ({
			id: ev.id,
			title: ev.title,
			file_id: ev.file_id,
			uploaded_by: ev.uploaded_by,
			uploaded_at: ev.uploaded_at,
		}));
	}

	if (value.practicalResults) {
		response.practical_results = value.practicalResults.map((result) => {
			const row = result.toJSON ? result.toJSON() : result;
			return {
				id: row.id,
				assessment_id: row.assessment_id,
				module_id: row.module_id ?? null,
				module: row.module ? { id: row.module.id, title: row.module.title } : null,
				procedure: row.procedure,
				practical_checklist_id: row.practical_checklist_id ?? null,
				practical_checklist_version: row.practical_checklist_version ?? null,
				practical_score: row.practical_score ?? null,
				practical_passed: row.practical_passed ?? null,
				total_earned_points: row.total_earned_points ?? null,
				maximum_possible_points: row.maximum_possible_points ?? null,
				practical_percentage: row.practical_percentage ?? null,
				item_results: (row.itemResults || []).map((item) => {
					const itemRow = item.toJSON ? item.toJSON() : item;
					return {
						id: itemRow.id,
						checklist_item_id: itemRow.checklist_item_id,
						rating: itemRow.rating ?? null,
						score: itemRow.score ?? null,
						status: itemRow.status,
					};
				}),
				status: row.status,
				evaluated_by: row.evaluated_by ?? null,
				evaluated_at: row.evaluated_at ?? null,
				submitted_at: row.submitted_at ?? null,
				created_at: row.created_at,
				updated_at: row.updated_at,
			};
		});
	}

	return response;
}

async function getExamResultsForAssessment(assessment) {
	const exam = await examsRepository.findExamByScope({
		thematicAreaId: assessment.thematic_area_id,
		cycleId: assessment.cycle_id,
	});
	if (!exam) return { pre_test: null, post_test: null };

	const examRecord = exam.toJSON ? exam.toJSON() : exam;
	const results = await examsRepository.findMenteeSubmissionResults({
		examId: examRecord.id,
		menteeId: assessment.mentee_id,
	});
	const resultByStage = new Map(results.map((result) => [result.stage, result]));
	const summarize = (stage) => {
		const result = resultByStage.get(stage);
		if (!result) return null;
		return {
			exam_id: result.exam_id,
			exam_title: examRecord.title,
			question_set_id: result.question_set_id,
			submission_id: result.submission_id,
			submission_result_id: result.id,
			stage: result.stage,
			earned_marks: result.earned_marks,
			total_marks: result.total_marks,
			percentage: result.percentage,
			evaluated_at: result.evaluated_at,
		};
	};

	return {
		pre_test: summarize('PRE_TEST'),
		post_test: summarize('POST_TEST'),
	};
}

function buildPagination(page = 1, limit = 20) {
	return { page: Number(page), limit: Number(limit), offset: (Number(page) - 1) * Number(limit) };
}

function calculatePracticalPass(checklistItems) {
	const requiredItems = checklistItems.filter((item) => item.required === true);

	// If no required items exist, cannot pass
	if (requiredItems.length === 0) {
		return false;
	}

	// Check if any required item is missing a score
	const hasMissingScores = requiredItems.some((item) => item.score === null || item.score === undefined);
	if (hasMissingScores) {
		return null; // Indicates missing scores, not a fail
	}

	// Check if any required item scored below 3
	const hasLowScore = requiredItems.some((item) => item.score < 3);
	return !hasLowScore;
}

// Modules the mentee is expected to complete practical assessments for are
// derived from their active learning-module progress grants for the
// assessment's cycle, restricted to modules inside the assessment's
// thematic area. Not every module in the thematic area is required.
async function listRequiredPracticalModules(assessment) {
	if (!assessment?.mentee_id) return [];
	const progressRecords = await learningRepository.listProgressForMentee(assessment.mentee_id, {
		cycleId: assessment.cycle_id ?? undefined,
	});
	const moduleIds = [...new Set(
		progressRecords.map((record) => Number(record.module_id)).filter((id) => Number.isFinite(id))
	)];
	if (!moduleIds.length) return [];
	const modules = await LearningModule.findAll({
		where: { id: { [Op.in]: moduleIds } },
		attributes: ['id', 'title', 'thematic_area_id'],
	});
	return modules.filter((module) => Number(module.thematic_area_id) === Number(assessment.thematic_area_id));
}

// Per-module practical evaluation state. The practical requirement for a
// module is every published practical checklist (latest version per
// procedure) in that module: each procedure needs a submitted result.
// Module percentage pools the earned/maximum points of its submitted
// procedure results; the thematic-area percentage is the equal-weighted
// mean of completed module percentages and is compared against the
// configured practical threshold (0-100 percentage).
// Any required module that is not complete keeps the overall result
// 'pending' — completed modules alone never produce a final PASS/FAIL.
// Modules without any published checklist stay pending (fail closed).
// When the mentee has no module grants in scope the mode is 'legacy' and
// callers fall back to the single assessment-level result.
async function getPracticalEvaluationSummary(assessment, practicalThreshold = null) {
	const requiredModules = await listRequiredPracticalModules(assessment);
	const resultRows = await AssessmentPracticalResult.findAll({
		where: { assessment_id: assessment.id },
		order: [['id', 'ASC']],
	});
	const results = resultRows.map((row) => (row.toJSON ? row.toJSON() : row));

	if (!requiredModules.length) {
		return { mode: 'legacy', overall: null, required_modules: [], results };
	}

	// Latest published version per (module, procedure) defines the required
	// practical evaluations. Older published versions are superseded.
	const { PracticalChecklist } = require('../models');
	const publishedChecklists = await PracticalChecklist.findAll({
		where: {
			thematic_area_id: assessment.thematic_area_id,
			module_id: { [Op.in]: requiredModules.map((module) => module.id) },
			status: 'published',
		},
		attributes: ['id', 'module_id', 'procedure', 'version'],
	});
	const requiredByModuleProcedure = new Map();
	for (const checklist of publishedChecklists) {
		const key = `${checklist.module_id}::${String(checklist.procedure).toLowerCase()}`;
		const existing = requiredByModuleProcedure.get(key);
		if (!existing || Number(checklist.version) > Number(existing.version)) {
			requiredByModuleProcedure.set(key, checklist);
		}
	}
	const resultByScope = new Map(results.map((row) => [
		`${row.module_id ?? 'none'}::${String(row.procedure).toLowerCase()}`,
		row,
	]));

	const thresholdPct = practicalThresholdPercent(practicalThreshold);

	const moduleResults = requiredModules.map((module) => {
		const procedures = [...requiredByModuleProcedure.entries()]
			.filter(([key]) => key.startsWith(`${module.id}::`))
			.map(([, checklist]) => {
				const result = resultByScope.get(`${module.id}::${String(checklist.procedure).toLowerCase()}`) || null;
				const submitted = result?.status === 'submitted';
				const percentage = submitted && result.practical_percentage !== null && result.practical_percentage !== undefined
					? Number(result.practical_percentage)
					: null;
				let status;
				if (!result || !submitted) {
					status = 'pending';
				} else if (percentage !== null && thresholdPct !== null) {
					status = percentage >= thresholdPct ? 'passed' : 'failed';
				} else {
					// Legacy results without item-level percentages keep the
					// stored pass flag semantics.
					status = result.practical_passed === true ? 'passed'
						: result.practical_passed === false ? 'failed' : 'pending';
				}
				return {
					procedure: checklist.procedure,
					checklist_id: checklist.id,
					checklist_version: checklist.version,
					result_id: result?.id ?? null,
					practical_score: result?.practical_score ?? null,
					practical_passed: result?.practical_passed ?? null,
					practical_percentage: percentage,
					total_earned_points: result?.total_earned_points ?? null,
					maximum_possible_points: result?.maximum_possible_points ?? null,
					submitted_at: result?.submitted_at ?? null,
					status,
					completed: Boolean(result && submitted),
				};
			});

		const completed = procedures.length > 0 && procedures.every((procedure) => procedure.completed);
		const pointsComplete = completed && procedures.every((procedure) =>
			procedure.total_earned_points !== null && procedure.total_earned_points !== undefined
			&& procedure.maximum_possible_points !== null && procedure.maximum_possible_points !== undefined
			&& Number(procedure.maximum_possible_points) > 0);
		const earned = pointsComplete ? procedures.reduce((sum, procedure) => sum + Number(procedure.total_earned_points), 0) : null;
		const maximum = pointsComplete ? procedures.reduce((sum, procedure) => sum + Number(procedure.maximum_possible_points), 0) : null;
		const percentage = pointsComplete ? roundPercentage((earned / maximum) * 100) : null;

		let status;
		if (!completed) {
			status = 'pending';
		} else if (percentage !== null && thresholdPct !== null) {
			status = percentage >= thresholdPct ? 'passed' : 'failed';
		} else if (procedures.every((procedure) => procedure.status === 'passed')) {
			status = 'passed';
		} else if (procedures.some((procedure) => procedure.status === 'failed')) {
			status = 'failed';
		} else {
			status = 'pending';
		}

		const latest = results.filter((row) => Number(row.module_id) === Number(module.id)).slice(-1)[0] || null;
		return {
			module_id: module.id,
			module_title: module.title ?? null,
			status,
			completed,
			percentage,
			total_earned_points: earned,
			maximum_possible_points: maximum,
			procedures,
			result_id: latest?.id ?? null,
			procedure: latest?.procedure ?? null,
			practical_score: latest?.practical_score ?? null,
			practical_passed: latest?.practical_passed ?? null,
			checklist_id: latest?.practical_checklist_id ?? null,
			checklist_version: latest?.practical_checklist_version ?? null,
			submitted_at: latest?.submitted_at ?? null,
		};
	});

	// The official thematic-area percentage is the equal-weighted mean of
	// module percentages and exists only when every required module is
	// complete. While modules are pending, completed-module percentages are
	// exposed per module but no official overall percentage is produced.
	const allComplete = moduleResults.every((module) => module.completed);
	const percentages = moduleResults.map((module) => module.percentage);
	const hasAllPercentages = percentages.every((value) => value !== null);
	const thematicPercentage = allComplete && hasAllPercentages
		? roundPercentage(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
		: null;

	let overall;
	if (!allComplete) {
		overall = 'pending';
	} else if (thematicPercentage !== null && thresholdPct !== null) {
		overall = thematicPercentage >= thresholdPct ? 'passed' : 'failed';
	} else {
		overall = moduleResults.some((module) => module.status === 'failed') ? 'failed' : 'passed';
	}
	return {
		mode: 'modules',
		overall,
		aggregation_method: 'EQUAL_MODULE_WEIGHTING',
		practical_percentage: thematicPercentage,
		required_modules: moduleResults,
		results,
	};
}

function isUniqueConstraintError(error) {
	return error?.name === 'SequelizeUniqueConstraintError'
		|| error?.original?.code === '23505'
		|| /SQLITE_CONSTRAINT/i.test(error?.original?.message || error?.message || '');
}

// Finds or creates the per-module practical result for
// (assessment_id, module_id, procedure). Runs outside the caller's
// transaction so a concurrent insert that loses the unique-index race can
// be retried as an update instead of aborting the whole transaction.
// Undefined fields are stripped so updates preserve existing values
// (e.g. a draft re-save keeps a previously submitted status/score).
async function upsertPracticalResult(where, data, transaction = null) {
	const cleanData = Object.fromEntries(
		Object.entries(data).filter(([, value]) => value !== undefined)
	);
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const existing = await AssessmentPracticalResult.findOne({
			where,
			...(transaction ? { transaction } : {}),
		});
		if (existing) {
			await existing.update(cleanData, transaction ? { transaction } : {});
			return existing;
		}
		try {
			return await AssessmentPracticalResult.create(
				{ ...where, ...cleanData },
				transaction ? { transaction } : {},
			);
		} catch (error) {
			if (!isUniqueConstraintError(error) || attempt === 2) throw error;
		}
	}
	return null;
}

// Item responses are scoped to an evaluation's (thematic area, module,
// procedure) so re-evaluating never disturbs checklist item rows belonging
// to other modules' practical evaluations on the same assessment.
async function listPracticalScopeItemIds(assessment, moduleId, procedure) {
	const { PracticalChecklist, PracticalChecklistItem } = require('../models');
	const scopeChecklists = await PracticalChecklist.findAll({
		where: {
			thematic_area_id: assessment.thematic_area_id,
			procedure,
			module_id: moduleId ?? null,
		},
		attributes: ['id'],
	});
	const scopeChecklistIds = scopeChecklists.map((row) => row.id);
	if (!scopeChecklistIds.length) return [];
	const scopeItems = await PracticalChecklistItem.findAll({
		where: { checklist_id: { [Op.in]: scopeChecklistIds } },
		attributes: ['id'],
	});
	return scopeItems.map((row) => row.id);
}

function assertCanManageAssessmentResults(assessment, actor) {
	if (!actor) throw new AppError('You do not have permission to manage this assessment.', 403, 'FORBIDDEN');
	if (SYSTEM_ADMIN_ROLES.includes(actor.role)) return;
	if (actor.role === Role.MENTOR && Number(assessment.mentor_id) === Number(actor.id)) return;
	if (actor.role === Role.FACILITY_ADMIN && canAccessFacility(actor, assessment.facility_id)) return;
	throw new AppError('You do not have permission to manage this assessment.', 403, 'FORBIDDEN');
}

async function listAssessments({ page = 1, limit = 20, mentee_id, mentor_id, facility_id, cycle_id, thematic_area_id, status }, actor) {
	const where = {};

	// Enforce facility scope for Facility Admin
	if (actor && actor.role === Role.FACILITY_ADMIN) {
		if (!actor.facility_id) {
			throw new AppError('Facility administrator must be assigned to a facility.', 403, 'FORBIDDEN');
		}
		where.facility_id = actor.facility_id;
	} else if (facility_id) {
		// System Admin can filter by facility if specified
		where.facility_id = facility_id;
	}

	// Mentors can only see assessments for their mentees
	if (actor && actor.role === Role.MENTOR) {
		where.mentor_id = actor.id;
	} else if (mentor_id) {
		where.mentor_id = mentor_id;
	}

	// Mentees can only see their own assessments
	if (actor && actor.role === Role.MENTEE) {
		where.mentee_id = actor.id;
	} else if (mentee_id) {
		where.mentee_id = mentee_id;
	}

	if (cycle_id) where.cycle_id = cycle_id;
	if (thematic_area_id) where.thematic_area_id = thematic_area_id;
	if (status) where.status = status;

	const pagination = buildPagination(page, limit);
	const { count, rows } = await repository.findManyWithIncludes(where, {
		order: [['id', 'DESC']],
		limit: pagination.limit,
		offset: pagination.offset,
	});

	return {
		items: rows.map(toAssessmentResponse),
		total: count,
		page: pagination.page,
		limit: pagination.limit,
		totalPages: Math.max(1, Math.ceil(count / pagination.limit)),
	};
}

async function getAssessment(id, actor) {
	const assessment = await repository.findWithIncludes(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only view assessments for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE && assessment.mentee_id !== actor.id) {
		throw new AppError('You can only view your own assessments.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only view assessments at your facility.', 403, 'FORBIDDEN');
	}

	const response = toAssessmentDetailResponse(assessment);
	response.exam_results = await getExamResultsForAssessment(assessment);
	return response;
}

async function createAssessment(payload, actor) {
	const { mentee_id, mentor_id, facility_id, cycle_id, thematic_area_id, prerequisites_met = false } = payload;

	// Validate mentee
	const mentee = await User.findByPk(mentee_id);
	if (!mentee) throw new AppError('Mentee was not found.', 404, 'MENTEE_NOT_FOUND');
	if (mentee.role !== 'mentee') throw new AppError('Selected user is not a mentee.', 400, 'INVALID_ROLE');

	// Validate mentor
	const mentor = await User.findByPk(mentor_id);
	if (!mentor) throw new AppError('Mentor was not found.', 404, 'MENTOR_NOT_FOUND');
	if (mentor.role !== 'mentor') throw new AppError('Selected user is not a mentor.', 400, 'INVALID_ROLE');

	// Validate facility
	const facility = await Facility.findByPk(facility_id);
	if (!facility) throw new AppError('Facility was not found.', 404, 'FACILITY_NOT_FOUND');

	// Validate cycle
	const cycle = await MentorshipCycle.findByPk(cycle_id);
	if (!cycle) throw new AppError('Mentorship cycle was not found.', 404, 'CYCLE_NOT_FOUND');
	if (cycle.status !== CycleStatus.ACTIVE) {
		throw new AppError('Assessments can only be created during active cycles.', 400, 'INVALID_CYCLE_STATUS');
	}

	// Validate thematic area if provided
	if (thematic_area_id) {
		const thematicArea = await ThematicArea.findByPk(thematic_area_id);
		if (!thematicArea) throw new AppError('Thematic area was not found.', 404, 'THEMATIC_AREA_NOT_FOUND');
	}

	// Verify active assignment exists
	const assignment = await Assignment.findOne({
		where: {
			mentee_id,
			mentor_id,
			facility_id,
			cycle_id,
			...(thematic_area_id ? { thematic_area_id } : {}),
			status: AssignmentStatus.ASSIGNED,
		},
	});
	if (!assignment) {
		throw new AppError('No active assignment found for this mentor-mentee pair in the specified cycle.', 400, 'NO_ACTIVE_ASSIGNMENT');
	}

	// Enforce RBAC scope
	if (actor && actor.role === Role.FACILITY_ADMIN) {
		if (!canAccessFacility(actor, facility_id)) {
			throw new AppError('You can only create assessments within your authorized facility.', 403, 'FORBIDDEN');
		}
	}

	// Mentors can only create assessments for their assigned mentees
	if (actor && actor.role === Role.MENTOR && mentor_id !== actor.id) {
		throw new AppError('You can only create assessments for your mentees.', 403, 'FORBIDDEN');
	}

	const assessment = await Assessment.create({
		mentee_id,
		mentor_id,
		facility_id,
		cycle_id,
		thematic_area_id,
		status: AssessmentStatus.DRAFT,
		prerequisites_met,
		updated_by: actor.id,
	});

	return toAssessmentResponse(assessment);
}

async function updateAssessment(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only update assessments for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE) {
		throw new AppError('Mentees cannot update assessments.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only update assessments at your facility.', 403, 'FORBIDDEN');
	}

	// Only draft assessments can be edited
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS_TRANSITION');
	}

	const { feedback, prerequisites_met } = payload;
	const updateData = {};
	if (feedback !== undefined) updateData.feedback = feedback;
	if (prerequisites_met !== undefined) updateData.prerequisites_met = prerequisites_met;
	updateData.updated_by = actor.id;

	const updated = await repository.update(id, updateData);
	return toAssessmentResponse(updated);
}

function passingRuleSnapshot(rule) {
	if (!rule) return null;
	const value = rule.toJSON ? rule.toJSON() : rule;
	const thresholds = passingRulesService.ruleThresholds(value);
	return {
		id: value.id ?? null,
		cycle_id: value.cycle_id ?? null,
		thematic_area_id: value.thematic_area_id ?? null,
		pre_test_threshold: thresholds.pre_test ?? null,
		post_test_threshold: thresholds.post_test ?? null,
		practical_threshold: thresholds.practical ?? null,
	};
}

async function finalizeAssessment(id, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only finalize assessments for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE) {
		throw new AppError('Mentees cannot finalize assessments.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only finalize assessments at your facility.', 403, 'FORBIDDEN');
	}

	// Validate status transition
	if (!AssessmentStatus.isValidTransition(assessment.status, AssessmentStatus.FINALIZED)) {
		throw new AppError(`Cannot transition from ${assessment.status} to finalized.`, 400, 'INVALID_STATUS_TRANSITION');
	}

	// Pre-test is informational and optional: finalization never requires a
	// pre-test result. When one exists it is summarized for reporting only.
	const criteriaScores = await AssessmentCriteriaScore.findAll({ where: { assessment_id: id } });
	const hasSyncedPreTest = assessment.pre_test_score !== null && assessment.pre_test_score !== undefined;
	const scoredCriteria = criteriaScores.filter((cs) => cs.score !== null && cs.score !== undefined);

	// Validate checklist items for practical assessment
	const checklistItems = await AssessmentChecklistItem.findAll({ where: { assessment_id: id } });
	const requiredItems = checklistItems.filter((item) => item.required === true);

	// Validate that all required checklist items have scores
	if (requiredItems.length > 0) {
		const missingRequiredScores = requiredItems.some((item) => item.score === null || item.score === undefined);
		if (missingRequiredScores) {
			throw new AppError('All required checklist items must have a score before finalization.', 400, 'MISSING_REQUIRED_CHECKLIST_SCORES');
		}
	}

	// Validate prerequisites if required
	if (!assessment.prerequisites_met) {
		throw new AppError('Prerequisites must be met before finalization.', 400, 'PREREQUISITES_NOT_MET');
	}

	// Get the applicable active passing rule configured by the Super Admin.
	// There is no hardcoded fallback: a missing rule is a configuration error.
	const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
	if (!passingRule) {
		throw new AppError('No active passing rule is configured for this assessment scope. Please contact an administrator.', 422, 'NO_ACTIVE_PASSING_RULE');
	}
	const thresholds = passingRulesService.ruleThresholds(passingRule);

	// Pre-test summary (informational only): use the stored score when present,
	// otherwise the average of recorded pre-test rubric scores.
	const hasPreTestData = hasSyncedPreTest || scoredCriteria.length > 0;
	const aggregateScore = hasSyncedPreTest
		? Number(assessment.pre_test_score)
		: hasPreTestData ? scoredCriteria.reduce((sum, cs) => sum + cs.score, 0) / scoredCriteria.length : null;
	const preTestPassed = aggregateScore !== null ? aggregateScore >= thresholds.pre_test : null;

	// The Exam result is synchronized into post_test_score; theory_score is
	// retained as a historical compatibility mirror. Post-test is a mandatory
	// certificate component, so finalization cannot lock an assessment without
	// a recorded post-test result.
	const postTestScore = assessment.post_test_score ?? assessment.theory_score ?? null;
	if (postTestScore === null || postTestScore === undefined) {
		throw new AppError('Post-test score is required before finalization.', 400, 'POST_TEST_INCOMPLETE');
	}
	const postTestPassed = postTestScore >= thresholds.post_test;

	// Practical pass status: when the mentee has module assignments in scope,
	// the equal-weighted thematic-area practical percentage must meet the
	// configured threshold. Otherwise fall back to the single
	// assessment-level practical result. Module-scoped practicals stay
	// pending until every required module has all published procedures
	// submitted; pending modules block finalization.
	const practicalEvaluation = await getPracticalEvaluationSummary(assessment, thresholds.practical);
	if (practicalEvaluation.mode === 'modules' && practicalEvaluation.overall === 'pending') {
		throw new AppError('Practical assessments are incomplete for one or more required modules.', 400, 'PRACTICAL_INCOMPLETE');
	}
	let practicalPassed = null;
	if (practicalEvaluation.mode === 'modules') {
		practicalPassed = practicalEvaluation.overall === 'passed' ? true : false;
	} else if (assessment.practical_score !== null && assessment.practical_score !== undefined) {
		practicalPassed = legacyPracticalScorePercent(assessment.practical_score) >= practicalThresholdPercent(thresholds.practical);
	} else {
		// Fallback to checklist-based calculation if no practical_score
		practicalPassed = calculatePracticalPass(checklistItems);
	}
	if (practicalPassed === null) {
		throw new AppError('Practical assessment is incomplete.', 400, 'PRACTICAL_INCOMPLETE');
	}

	await sequelize.transaction(async (transaction) => {
		await Assessment.update(
			{
				status: AssessmentStatus.FINALIZED,
				aggregate_score: aggregateScore,
				pre_test_score: hasSyncedPreTest ? assessment.pre_test_score : aggregateScore,
				pre_test_passed: preTestPassed,
				post_test_score: postTestScore,
				post_test_passed: postTestPassed,
				practical_passed: practicalPassed,
				passing_rule_id: passingRule.id ?? null,
				passing_rule_snapshot: passingRuleSnapshot(passingRule),
				finalized_at: new Date(),
				updated_by: actor.id,
			},
			{ where: { id }, transaction }
		);
	});

	const updated = await repository.findById(id);
	await notificationService.publishEventSafely({
		eventType: 'assessment.finalized',
		eventKey: `assessment:${id}:finalized`,
		referenceType: 'assessment',
		referenceId: id,
		menteeId: updated.mentee_id,
		thematicAreaId: updated.thematic_area_id,
		cycleId: updated.cycle_id,
		userIds: [updated.mentee_id, updated.mentor_id],
		facilityIds: [updated.facility_id],
	});

	// Create progress snapshot after successful finalization
	try {
		await progressService.createSnapshotFromAssessment(updated, actor);
	} catch (error) {
		// Log error but don't fail the finalization
		// The assessment is already finalized successfully
		console.error(`Failed to create progress snapshot for assessment ${id}:`, error.message);
	}

	// Log the assessment finalization
	await logActivity({
		actorId: actor.id,
		action: 'assessment.finalized',
		entityType: 'assessment',
		entityId: id,
		facilityId: assessment.facility_id,
		outcome: 'success',
		metadata: { aggregate_score: aggregateScore },
	});

	const response = toAssessmentResponse(updated);
	try {
		const certificatesService = require('./certificates.service');
		response.certificate_issuance = await certificatesService.issueCertificateForAssessment(updated, actor);
	} catch (error) {
		// Certificate issuance is a separate workflow: a technical failure must
		// not roll back or fail the finalized assessment. The finalized pass
		// state remains available for admin retry through POST /certificates.
		console.error(`Certificate issuance after assessment ${id} finalization failed:`, error.message);
		response.certificate_issuance = {
			status: 'failed',
			issued: false,
			eligible: null,
			certificate_id: null,
			reason: error.message,
			code: error.code || 'CERTIFICATE_ISSUANCE_FAILED',
		};
	}

	return response;
}

async function reviewAssessment(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check - only facility admins and system admins can review
	if (!actor || (!SYSTEM_ADMIN_ROLES.includes(actor.role) && !FACILITY_ADMIN_ROLES.includes(actor.role))) {
		throw new AppError('Only administrators can review assessments.', 403, 'FORBIDDEN');
	}

	if (actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only review assessments at your facility.', 403, 'FORBIDDEN');
	}

	// Validate status transition
	if (!AssessmentStatus.isValidTransition(assessment.status, AssessmentStatus.REVIEWED)) {
		throw new AppError(`Cannot transition from ${assessment.status} to reviewed.`, 400, 'INVALID_STATUS_TRANSITION');
	}

	// Review can update feedback and optionally adjust aggregate_score
	const { feedback, aggregate_score } = payload;
	const updateData = {
		status: AssessmentStatus.REVIEWED,
		updated_by: actor.id,
	};
	if (feedback !== undefined) updateData.feedback = feedback;
	if (aggregate_score !== undefined) updateData.aggregate_score = aggregate_score;

	const updated = await repository.update(id, updateData);
	await notificationService.publishEventSafely({
		eventType: 'assessment.reviewed',
		eventKey: `assessment:${id}:reviewed`,
		referenceType: 'assessment',
		referenceId: id,
		menteeId: updated.mentee_id,
		thematicAreaId: updated.thematic_area_id,
		cycleId: updated.cycle_id,
		userIds: [updated.mentee_id, updated.mentor_id],
		facilityIds: [updated.facility_id],
	});
	return toAssessmentResponse(updated);
}

async function setPreTestScores(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	assertCanManageAssessmentResults(assessment, actor);
	// Only draft or in-review assessments can be scored
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be scored.', 400, 'INVALID_STATUS');
	}

	const { criteria_scores, pre_test_scores } = payload;
	const scores = criteria_scores || pre_test_scores;
	if (!Array.isArray(scores) || scores.length === 0) {
		throw new AppError('Pre-test scores must be a non-empty array.', 400, 'INVALID_PRE_TEST_SCORES');
	}

	// Validate score values
	for (const cs of scores) {
		if (cs.score !== null && cs.score !== undefined) {
			if (typeof cs.score !== 'number' || cs.score < 0 || cs.score > 100) {
				throw new AppError('Scores must be numbers between 0 and 100.', 400, 'INVALID_SCORE_VALUE');
			}
		}
		if (!cs.criterion || typeof cs.criterion !== 'string' || cs.criterion.trim().length === 0) {
			throw new AppError('Each criterion must have a non-empty string value.', 400, 'INVALID_PRE_TEST_CRITERION');
		}
	}

	await sequelize.transaction(async (transaction) => {
		// Delete existing pre-test (criteria) scores for this assessment
		await AssessmentCriteriaScore.destroy({ where: { assessment_id: id }, transaction });

		// Create new pre-test scores
		for (const cs of scores) {
			await AssessmentCriteriaScore.create(
				{
					assessment_id: id,
					criterion: cs.criterion.trim(),
					score: cs.score,
				},
				{ transaction }
			);
		}

		// Update assessment status to in_review if pre-test scores are provided
		if (assessment.status === AssessmentStatus.DRAFT) {
			await Assessment.update(
				{ status: AssessmentStatus.IN_REVIEW, updated_by: actor.id },
				{ where: { id }, transaction }
			);
		}
	});

	const updated = await repository.findWithIncludes(id);
	return toAssessmentDetailResponse(updated);
}

async function setPostTestScore(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	assertCanManageAssessmentResults(assessment, actor);
	// Only draft or in-review assessments can be updated
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS');
	}

	const postTestScore = payload.post_test_score ?? payload.theory_score;
	if (postTestScore !== null && postTestScore !== undefined) {
		if (typeof postTestScore !== 'number' || postTestScore < 0 || postTestScore > 100) {
			throw new AppError('Post-test score must be a number between 0 and 100.', 400, 'INVALID_SCORE');
		}
	}

	// Get the applicable active passing rule for the post-test threshold
	const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
	if (!passingRule) {
		throw new AppError('No active passing rule is configured for this assessment scope. Please contact an administrator.', 422, 'NO_ACTIVE_PASSING_RULE');
	}
	const thresholds = passingRulesService.ruleThresholds(passingRule);

	// Calculate post_test_passed based on configured threshold
	const postTestPassed = postTestScore !== null && postTestScore !== undefined ? postTestScore >= thresholds.post_test : null;

	await sequelize.transaction(async (transaction) => {
		await Assessment.update(
			{
				// Canonical post-test fields plus legacy theory mirrors.
				post_test_score: postTestScore !== null && postTestScore !== undefined ? postTestScore : null,
				post_test_passed: postTestPassed,
				theory_score: postTestScore !== null && postTestScore !== undefined ? postTestScore : null,
				theory_passed: postTestPassed,
			},
			{ where: { id }, transaction }
		);
	});

	const updated = await repository.findWithIncludes(id);
	return toAssessmentDetailResponse(updated);
}

async function setChecklistItems(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only update checklists for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE) {
		throw new AppError('Mentees cannot update assessment checklists.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only update checklists at your facility.', 403, 'FORBIDDEN');
	}

	// Only draft or in-review assessments can be updated
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS');
	}

	const { checklist_items } = payload;
	if (!Array.isArray(checklist_items)) {
		throw new AppError('checklist_items must be an array.', 400, 'INVALID_CHECKLIST_ITEMS');
	}

	// Validate checklist items
	for (const item of checklist_items) {
		if (!item.item || typeof item.item !== 'string' || item.item.trim().length === 0) {
			throw new AppError('Each checklist item must have a non-empty string value.', 400, 'INVALID_CHECKLIST_ITEM');
		}
		if (typeof item.checked !== 'boolean') {
			throw new AppError('Each checklist item must have a boolean checked value.', 400, 'INVALID_CHECKED_VALUE');
		}
		if (item.score !== null && item.score !== undefined) {
			if (typeof item.score !== 'number' || item.score < 0 || item.score > 4) {
				throw new AppError('Score must be an integer between 0 and 4.', 400, 'INVALID_SCORE');
			}
		}
		if (item.required !== undefined && typeof item.required !== 'boolean') {
			throw new AppError('Required must be a boolean.', 400, 'INVALID_REQUIRED');
		}
	}

	await sequelize.transaction(async (transaction) => {
		// Delete existing checklist items for this assessment
		await AssessmentChecklistItem.destroy({ where: { assessment_id: id }, transaction });

		// Create new checklist items
		for (const item of checklist_items) {
			await AssessmentChecklistItem.create(
				{
					assessment_id: id,
					item: item.item.trim(),
					checked: item.checked,
					score: item.score !== null && item.score !== undefined ? item.score : null,
					required: item.required !== undefined ? item.required : false,
				},
				{ transaction }
			);
		}
	});

	const updated = await repository.findWithIncludes(id);
	return toAssessmentDetailResponse(updated);
}

async function addEvidence(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only add evidence for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE && assessment.mentee_id !== actor.id) {
		throw new AppError('You can only add evidence to your own assessments.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only add evidence at your facility.', 403, 'FORBIDDEN');
	}

	// Only draft or in-review assessments can accept evidence
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can accept evidence.', 400, 'INVALID_STATUS');
	}

	const { title, file_id } = payload;
	if (!title || typeof title !== 'string' || title.trim().length === 0) {
		throw new AppError('Evidence must have a non-empty title.', 400, 'INVALID_EVIDENCE_TITLE');
	}
	if (!file_id || typeof file_id !== 'number') {
		throw new AppError('Evidence must have a valid file_id.', 400, 'INVALID_FILE_ID');
	}

	const evidence = await AssessmentEvidence.create({
		assessment_id: id,
		title: title.trim(),
		file_id,
		uploaded_by: actor.id,
		uploaded_at: new Date(),
	});

	return {
		id: evidence.id,
		assessment_id: evidence.assessment_id,
		title: evidence.title,
		file_id: evidence.file_id,
		uploaded_by: evidence.uploaded_by,
		uploaded_at: evidence.uploaded_at,
	};
}

async function setPracticalResult(id, payload, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	if (!actor || actor.role !== Role.MENTOR || Number(assessment.mentor_id) !== Number(actor.id)) {
		throw new AppError('Only the assigned mentor can submit a practical assessment.', 403, 'FORBIDDEN');
	}

	// Only draft or in-review assessments can be updated
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS');
	}

	// This legacy endpoint writes only the single assessment-level practical
	// fields. Once structured per-module practical results exist — or the
	// mentee has module assignments in scope — practical evaluation must go
	// through the checklist endpoint so the per-module results and the
	// assessment mirror cannot silently contradict each other.
	const practicalEvaluation = await getPracticalEvaluationSummary(assessment);
	if (practicalEvaluation.mode === 'modules' || practicalEvaluation.results.length > 0) {
		throw new AppError('This assessment uses per-module practical evaluations. Submit practical evaluations via the practical-evaluation endpoint instead.', 409, 'MODULE_SCOPED_PRACTICAL');
	}

	const { practical_score, assessment_date, practical_feedback } = payload;

	// Validate practical score (1-5 scale)
	if (practical_score === undefined || practical_score === null) {
		throw new AppError('Practical score is required.', 400, 'MISSING_SCORE');
	}
	if (!Number.isInteger(practical_score) || practical_score < 1 || practical_score > 5) {
		throw new AppError('Practical score must be an integer between 1 and 5.', 400, 'INVALID_SCORE');
	}

	// Get the applicable active passing rule for the practical threshold
	const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
	if (!passingRule) {
		throw new AppError('No active passing rule is configured for this assessment scope. Please contact an administrator.', 422, 'NO_ACTIVE_PASSING_RULE');
	}
	const thresholds = passingRulesService.ruleThresholds(passingRule);

	const practical_passed = legacyPracticalScorePercent(practical_score) >= practicalThresholdPercent(thresholds.practical);

	await sequelize.transaction(async (transaction) => {
		await Assessment.update(
			{
				practical_score,
				practical_passed,
				practical_assessed_by: actor.id,
				practical_assessed_at: assessment_date ? new Date(assessment_date) : new Date(),
				practical_feedback: practical_feedback || null,
				updated_by: actor.id,
			},
			{ where: { id }, transaction }
		);
	});

	const updated = await repository.findWithIncludes(id);
	return toAssessmentDetailResponse(updated);
}

// ---------------------------------------------------------------------------
// Applies a persisted Exam POST_TEST result to the existing assessment record.
async function syncPostTestFromExam({ exam, submissionResult }) {
	const examRecord = exam?.toJSON ? exam.toJSON() : exam;
	const resultRecord = submissionResult?.toJSON ? submissionResult.toJSON() : submissionResult;
	if (!examRecord || examRecord.id == null || examRecord.cycle_id == null || examRecord.thematic_area_id == null
		|| !resultRecord || resultRecord.id == null || resultRecord.submission_id == null
		|| resultRecord.exam_id == null || resultRecord.question_set_id == null || resultRecord.mentee_id == null) {
		throw new AppError('Exam submission result is incomplete.', 400, 'INVALID_EXAM_RESULT');
	}
	if (resultRecord.stage !== 'POST_TEST') {
		throw new AppError('Only POST_TEST Exam results can update theory assessment scores.', 400, 'INVALID_EXAM_STAGE');
	}
	if (Number(resultRecord.exam_id) !== Number(examRecord.id)) {
		throw new AppError('Exam submission result does not belong to the supplied Exam.', 400, 'INVALID_EXAM_RESULT');
	}

	const score = Number(resultRecord.percentage);
	if (!Number.isFinite(score) || score < 0 || score > 100) {
		throw new AppError('Exam percentage must be between 0 and 100.', 400, 'VALIDATION_ERROR');
	}

	return sequelize.transaction(async (transaction) => {
		const assessments = await repository.findEligibleForExamResult(
			{
				menteeId: resultRecord.mentee_id,
				cycleId: examRecord.cycle_id,
				thematicAreaId: examRecord.thematic_area_id,
			},
			{ transaction, lock: transaction.LOCK?.UPDATE },
		);
		if (!assessments.length) {
			return { synced: false, reason: 'No draft or in-review assessment exists for this exam result scope.' };
		}
		if (assessments.length > 1) {
			throw new AppError('Multiple eligible assessments match this Exam result.', 409, 'AMBIGUOUS_ASSESSMENT');
		}

		const assessment = assessments[0];
		const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
		if (!passingRule) {
			throw new AppError('No active passing rule is configured for this assessment scope.', 422, 'NO_ACTIVE_PASSING_RULE');
		}
		const thresholds = passingRulesService.ruleThresholds(passingRule);
		const passed = score >= thresholds.post_test;
		const updateData = {
			post_test_score: score,
			post_test_passed: passed,
			post_test_synced_at: resultRecord.evaluated_at,
			// Keep the theory compatibility fields synchronized for existing assessment consumers.
			theory_score: score,
			theory_passed: passed,
		};
		if (assessment.status === AssessmentStatus.DRAFT) updateData.status = AssessmentStatus.IN_REVIEW;

		const [updated] = await Assessment.update(updateData, {
			where: { id: assessment.id, status: { [Op.in]: [AssessmentStatus.DRAFT, AssessmentStatus.IN_REVIEW] } },
			transaction,
		});
		if (!updated) return { synced: false, reason: 'Assessment is no longer eligible for Exam result synchronization.' };
		return {
			synced: true,
			assessmentId: assessment.id,
			examId: examRecord.id,
			examSubmissionResultId: resultRecord.id,
			score,
			passed,
		};
	});
}

async function getCertificateEligibility(assessmentId, actor) {
	const assessment = await repository.findWithIncludes(assessmentId);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization check
	if (actor && actor.role === Role.MENTOR && assessment.mentor_id !== actor.id) {
		throw new AppError('You can only view eligibility for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE && assessment.mentee_id !== actor.id) {
		throw new AppError('You can only view your own eligibility.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only view eligibility at your facility.', 403, 'FORBIDDEN');
	}

	// The applicable active passing rule configured by the Super Admin is the
	// source of truth. Missing configuration is an explicit error, never a
	// hardcoded fallback.
	const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
	if (!passingRule) {
		throw new AppError('No active passing rule is configured for this assessment scope. Please contact an administrator.', 422, 'NO_ACTIVE_PASSING_RULE');
	}
	const thresholds = passingRulesService.ruleThresholds(passingRule);
	const examResults = await getExamResultsForAssessment(assessment);

	// Pre-test is diagnostic/informational and is not a certificate
	// requirement. Use only assessment-level stored data.
	const preTestScore = assessment.pre_test_score ?? null;
	const preTestCompleted = preTestScore !== null && preTestScore !== undefined;
	const preTestStatus = !preTestCompleted ? 'pending' : preTestScore >= thresholds.pre_test ? 'passed' : 'failed';

	// Post-test is the mandatory theory score. Exam synchronization writes the
	// assessment fields; theory_score remains a stored compatibility fallback.
	const postTestScore = assessment.post_test_score ?? assessment.theory_score ?? null;
	const postTestCompleted = postTestScore !== null && postTestScore !== undefined;
	const postTestStatus = !postTestCompleted ? 'pending' : postTestScore >= thresholds.post_test ? 'passed' : 'failed';

	// Eligibility requires a recorded practical result for every module the
	// mentee is assigned in this thematic area. Per-module results live in
	// assessment_practical_results; when the mentee has no module grants in
	// scope, fall back to the legacy single assessment-level practical result.
	const practicalEvaluation = await getPracticalEvaluationSummary(assessment, thresholds.practical);
	let practicalCompleted;
	let practicalStatus;
	if (practicalEvaluation.mode === 'modules') {
		practicalCompleted = practicalEvaluation.overall !== 'pending';
		practicalStatus = practicalEvaluation.overall;
	} else {
		practicalCompleted = assessment.practical_score !== null && assessment.practical_score !== undefined;
		practicalStatus = !practicalCompleted
			? 'pending'
			: legacyPracticalScorePercent(assessment.practical_score) >= practicalThresholdPercent(thresholds.practical) ? 'passed' : 'failed';
	}

	// Prerequisites
	const prerequisitesMet = assessment.prerequisites_met;

	// Assessment lifecycle state
	const lifecycleReady = assessment.status === AssessmentStatus.FINALIZED || assessment.status === AssessmentStatus.REVIEWED;

	// Overall eligibility: only Post-Test and Practical are score-based
	// certificate requirements. Pre-Test is informational and excluded.
	const requiredComponentsCompleted = postTestCompleted && practicalCompleted;
	const requiredComponentsPassed = postTestStatus === 'passed' && practicalStatus === 'passed';
	const eligible = requiredComponentsCompleted && requiredComponentsPassed && prerequisitesMet && lifecycleReady;

	const eligibilityStatus = !lifecycleReady ? 'pending' : !requiredComponentsCompleted ? 'pending' : !eligible ? 'not_eligible' : 'eligible';

	const unmetRequirements = [];
	if (!prerequisitesMet) unmetRequirements.push('Prerequisites are not met.');
	if (!lifecycleReady) unmetRequirements.push('Assessment must be finalized or reviewed.');
	if (postTestStatus === 'failed') unmetRequirements.push('Post-test score is below the required minimum.');
	if (practicalStatus === 'failed') {
		unmetRequirements.push(practicalEvaluation.mode === 'modules'
			? 'Practical assessment failed for one or more required modules.'
			: 'Practical score is below the required minimum.');
	}
	if (postTestStatus === 'pending') unmetRequirements.push('Post-test assessment is incomplete.');
	if (practicalStatus === 'pending') {
		unmetRequirements.push(practicalEvaluation.mode === 'modules'
			? 'Practical assessments are incomplete for one or more required modules.'
			: 'Practical assessment is incomplete.');
	}

	const preTestComponent = {
		score: preTestScore,
		minimum_score: thresholds.pre_test,
		status: preTestStatus,
		informational: true,
		required_for_certificate: false,
		exam_result: examResults.pre_test,
	};
	const postTestComponent = {
		score: postTestScore,
		minimum_score: thresholds.post_test,
		status: postTestStatus,
		required_for_certificate: true,
		exam_result: examResults.post_test,
	};
	// The module association is derived through the checklist used for the
	// practical evaluation; it is not duplicated on the assessment.
	let practicalModuleId = null;
	if (assessment.practical_checklist_id) {
		const { PracticalChecklist } = require('../models');
		const usedChecklist = await PracticalChecklist.findByPk(assessment.practical_checklist_id, {
			attributes: ['module_id'],
		});
		practicalModuleId = usedChecklist?.module_id ?? null;
	}
	const practicalModules = practicalEvaluation.mode === 'modules' ? practicalEvaluation.required_modules : [];
	const practicalComponent = {
		score: assessment.practical_score,
		score_percentage: legacyPracticalScorePercent(assessment.practical_score),
		minimum_score: thresholds.practical,
		status: practicalStatus,
		required_for_certificate: true,
		checklist_id: assessment.practical_checklist_id ?? null,
		checklist_version: assessment.practical_checklist_version ?? null,
		module_id: practicalModuleId,
		// Per-module breakdown when the mentee has module assignments in scope.
		// The official thematic-area percentage uses equal module weighting and
		// is only present once every required module is complete.
		aggregation_method: practicalEvaluation.mode === 'modules' ? practicalEvaluation.aggregation_method : null,
		practical_percentage: practicalEvaluation.mode === 'modules' ? practicalEvaluation.practical_percentage : null,
		required_modules: practicalModules.length,
		completed_modules: practicalModules.filter((module) => module.completed).length,
		pending_modules: practicalModules.filter((module) => !module.completed).length,
		modules: practicalModules,
	};

	return {
		mentee_id: assessment.mentee_id,
		assessment_id: assessment.id,
		eligibility_status: eligibilityStatus,
		eligible_for_certificate: eligible,
		components: {
			pre_test: preTestComponent,
			post_test: postTestComponent,
			practical: practicalComponent,
		},
		passing_rule: passingRuleSnapshot(passingRule),
		unmet_requirements: unmetRequirements,
		lifecycle_state: assessment.status,
		prerequisites_met: prerequisitesMet,
	};
}

// ---------------------------------------------------------------------------
// Practical assessment: versioned checklist templates + mentor evaluation
// ---------------------------------------------------------------------------

async function getApplicablePracticalChecklists(assessmentId, actor, { procedure, module_id } = {}) {
	const assessment = await repository.findById(assessmentId);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Authorization: assigned mentor, facility admin in scope, or system admin.
	if (actor && actor.role === Role.MENTOR && Number(assessment.mentor_id) !== Number(actor.id)) {
		throw new AppError('You can only view practical checklists for your mentees.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.MENTEE) {
		throw new AppError('Mentees cannot view practical checklists.', 403, 'FORBIDDEN');
	}
	if (actor && actor.role === Role.FACILITY_ADMIN && !canAccessFacility(actor, assessment.facility_id)) {
		throw new AppError('You can only view practical checklists at your facility.', 403, 'FORBIDDEN');
	}
	if (!actor) throw new AppError('You do not have permission to view practical checklists.', 403, 'FORBIDDEN');

	const { PracticalChecklist, PracticalChecklistItem } = require('../models');
	const where = {
		thematic_area_id: assessment.thematic_area_id,
		status: 'published',
	};
	if (module_id !== undefined && module_id !== null) where.module_id = module_id;
	const checklists = await PracticalChecklist.findAll({
		where,
		include: [{
			model: PracticalChecklistItem,
			as: 'items',
			attributes: ['id', 'item_text', 'sort_order', 'is_required', 'is_critical'],
		}],
		order: [['procedure', 'ASC'], ['version', 'DESC']],
	});

	let filtered = checklists;
	if (procedure) {
		const needle = String(procedure).trim().toLowerCase();
		filtered = checklists.filter((checklist) =>
			String(checklist.procedure).toLowerCase().includes(needle)
			|| String(checklist.title).toLowerCase().includes(needle));
	}
	// Only the newest published version per module + procedure is applicable.
	const latestByProcedure = new Map();
	for (const checklist of filtered) {
		const key = `${checklist.module_id ?? 'none'}::${String(checklist.procedure).toLowerCase()}`;
		const existing = latestByProcedure.get(key);
		if (!existing || Number(checklist.version) > Number(existing.version)) {
			latestByProcedure.set(key, checklist);
		}
	}

	return {
		thematic_area_id: assessment.thematic_area_id,
		rating_options: PRACTICAL_ITEM_RATING_OPTIONS,
		checklists: [...latestByProcedure.values()].map((checklist) => {
			const value = checklist.toJSON ? checklist.toJSON() : checklist;
			return {
				id: value.id,
				thematic_area_id: value.thematic_area_id,
				module_id: value.module_id ?? null,
				procedure: value.procedure,
				title: value.title,
				description: value.description,
				version: value.version,
				status: value.status,
				published_at: value.published_at,
				items: (value.items || []).map((item) => ({
					id: item.id,
					item_text: item.item_text,
					sort_order: item.sort_order,
					is_required: item.is_required,
					is_critical: item.is_critical,
				})),
			};
		}),
	};
}

async function submitPracticalEvaluation(assessmentId, payload, actor) {
	const assessment = await repository.findById(assessmentId);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');

	// Only the assigned mentor submits practical evaluations.
	if (!actor || actor.role !== Role.MENTOR || Number(assessment.mentor_id) !== Number(actor.id)) {
		throw new AppError('Only the assigned mentor can submit a practical assessment.', 403, 'FORBIDDEN');
	}
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS');
	}

	const { PracticalChecklist, PracticalChecklistItem } = require('../models');
	const { checklist_id, responses = [], items = [], practical_score, practical_feedback, submit = false, module_id } = payload || {};
	if (!checklist_id) throw new AppError('checklist_id is required.', 400, 'VALIDATION_ERROR');

	const checklist = await PracticalChecklist.findByPk(checklist_id, {
		include: [{ model: PracticalChecklistItem, as: 'items' }],
	});
	if (!checklist) throw new AppError('Practical checklist was not found.', 404, 'CHECKLIST_NOT_FOUND');
	if (checklist.status !== 'published') {
		throw new AppError('Only published practical checklists can be used for evaluation.', 409, 'CHECKLIST_NOT_PUBLISHED');
	}
	if (Number(checklist.thematic_area_id) !== Number(assessment.thematic_area_id)) {
		throw new AppError('The checklist does not belong to this assessment thematic area.', 400, 'CHECKLIST_SCOPE_MISMATCH');
	}
	// Module-scoped checklists must be evaluated against the module they
	// belong to; legacy module-less checklists reject an explicit module_id.
	if (checklist.module_id != null) {
		if (module_id === undefined || module_id === null) {
			throw new AppError('module_id is required when the checklist is scoped to a learning module.', 400, 'VALIDATION_ERROR');
		}
		if (Number(module_id) !== Number(checklist.module_id)) {
			throw new AppError('The checklist does not belong to the specified learning module.', 400, 'MODULE_SCOPE_MISMATCH');
		}
	} else if (module_id !== undefined && module_id !== null) {
		throw new AppError('The checklist is not assigned to a learning module.', 400, 'MODULE_SCOPE_MISMATCH');
	}

	// Module-scoped evaluations require server-verified authorization: the
	// mentee must hold an active learning-module grant for the checklist's
	// module in the assessment's cycle, and the evaluating mentor must have
	// module access. The client-supplied module_id is only a consistency
	// check and is never proof of assignment.
	if (checklist.module_id != null) {
		const moduleGrant = await learningRepository.hasActiveModuleAssignment({
			menteeId: assessment.mentee_id,
			moduleId: checklist.module_id,
			cycleId: assessment.cycle_id,
		});
		if (!moduleGrant) {
			throw new AppError('The mentee does not have an active assignment for this learning module.', 403, 'MODULE_NOT_ASSIGNED');
		}
		const mentorHasModuleAccess = await learningRepository.hasModuleMentorAccess({
			mentorId: actor.id,
			moduleId: checklist.module_id,
		});
		if (!mentorHasModuleAccess) {
			throw new AppError('You do not have access to evaluate practical assessments for this learning module.', 403, 'MODULE_ACCESS_DENIED');
		}
	}

	const templateItems = checklist.items || [];
	const templateItemIds = new Set(templateItems.map((item) => Number(item.id)));

	// `items` is accepted as an alias for `responses` (the documented request
	// shape). Each entry may carry a `rating`; a rating is authoritative and
	// any client-supplied numeric score for that item is ignored — the
	// backend derives the points.
	const allResponses = [...responses, ...(Array.isArray(items) ? items : [])];
	const responseByItem = new Map();
	for (const response of allResponses) {
		const itemId = Number(response.checklist_item_id);
		if (!templateItemIds.has(itemId)) {
			throw new AppError(`Response references checklist item ${response.checklist_item_id} which is not part of this checklist.`, 400, 'INVALID_CHECKLIST_ITEM');
		}
		if (responseByItem.has(itemId)) {
			throw new AppError('Each checklist item may only be evaluated once.', 400, 'VALIDATION_ERROR');
		}
		const rating = response.rating ?? null;
		if (rating !== null && !Object.prototype.hasOwnProperty.call(PRACTICAL_ITEM_RATINGS, rating)) {
			throw new AppError(`Rating must be one of: ${Object.keys(PRACTICAL_ITEM_RATINGS).join(', ')}.`, 400, 'INVALID_RATING');
		}
		// Rating-only responses derive the legacy response_status so existing
		// summary counters stay meaningful; an explicit status always wins.
		const status = response.status ?? (rating
			? (PRACTICAL_ITEM_RATINGS[rating] >= 3 ? 'performed_correctly' : 'needs_improvement')
			: undefined);
		if (!PRACTICAL_RESPONSE_STATUSES.includes(status)) {
			throw new AppError(`Response status must be one of: ${PRACTICAL_RESPONSE_STATUSES.join(', ')}.`, 400, 'INVALID_RESPONSE_STATUS');
		}
		if (status === 'not_applicable' && !(response.not_applicable_reason || '').trim()) {
			throw new AppError('A reason is required when a checklist item is marked not_applicable.', 400, 'REASON_REQUIRED');
		}
		let score = response.score;
		if (rating) {
			score = PRACTICAL_ITEM_RATINGS[rating];
		} else if (score !== undefined && score !== null
			&& (!Number.isInteger(Number(score)) || Number(score) < 0 || Number(score) > 4)) {
			throw new AppError('Item score must be an integer between 0 and 4.', 400, 'INVALID_SCORE');
		}
		responseByItem.set(itemId, { ...response, status, score, rating });
	}

	// On submit, every required item must have a response.
	if (submit) {
		const missing = templateItems.filter((item) => item.is_required && !responseByItem.has(Number(item.id)));
		if (missing.length > 0) {
			throw new AppError(`All required checklist items must be evaluated before submitting. Missing: ${missing.map((item) => item.item_text).join('; ')}`, 400, 'INCOMPLETE_CHECKLIST');
		}
		// Module-scoped checklists are scored from item ratings: every
		// required item must carry a rating so the module percentage is
		// computable from persisted item-level results.
		if (checklist.module_id != null) {
			const missingRatings = templateItems.filter((item) => item.is_required && !responseByItem.get(Number(item.id))?.rating);
			if (missingRatings.length > 0) {
				throw new AppError(`All required checklist items must have a rating before submitting. Missing: ${missingRatings.map((item) => item.item_text).join('; ')}`, 400, 'RATING_REQUIRED');
			}
		}
	}

	// Official points for this evaluation scope: only items with a rating
	// count, each worth its mapped score out of 5.
	const ratedItems = templateItems.filter((item) => responseByItem.get(Number(item.id))?.rating);
	const totalEarnedPoints = ratedItems.length
		? ratedItems.reduce((sum, item) => sum + PRACTICAL_ITEM_RATINGS[responseByItem.get(Number(item.id)).rating], 0)
		: null;
	const maximumPossiblePoints = ratedItems.length ? ratedItems.length * 5 : null;
	const practicalPercentage = maximumPossiblePoints
		? roundPercentage((totalEarnedPoints / maximumPossiblePoints) * 100)
		: null;

	// The configured passing rule is required when an explicit overall
	// practical score is supplied, or when a module-scoped evaluation is
	// submitted with ratings (the percentage decides the pass state).
	const needsPassingRule = (practical_score !== undefined && practical_score !== null)
		|| (submit && checklist.module_id != null && practicalPercentage !== null);
	let thresholds = null;
	if (needsPassingRule) {
		const passingRule = await passingRulesService.getActivePassingRule(assessment.cycle_id, assessment.thematic_area_id);
		if (!passingRule) {
			throw new AppError('No active passing rule is configured for this assessment scope. Please contact an administrator.', 422, 'NO_ACTIVE_PASSING_RULE');
		}
		thresholds = passingRulesService.ruleThresholds(passingRule);
	}

	// Optional overall practical rating (1-5) follows the existing contract.
	let practicalUpdate = {};
	if (practical_score !== undefined && practical_score !== null) {
		if (!Number.isInteger(Number(practical_score)) || Number(practical_score) < 1 || Number(practical_score) > 5) {
			throw new AppError('Practical score must be an integer between 1 and 5.', 400, 'INVALID_SCORE');
		}
		practicalUpdate = {
			practical_score: Number(practical_score),
			practical_passed: Number(practical_score) * 20 >= practicalThresholdPercent(thresholds.practical),
			practical_assessed_by: actor.id,
			practical_assessed_at: new Date(),
			practical_feedback: practical_feedback || null,
		};
	}

	const scopeItemIds = await listPracticalScopeItemIds(assessment, checklist.module_id, checklist.procedure);

	// Per-module pass state: explicit practical_score uses the configured
	// threshold; module-scoped evaluations with ratings compare the
	// calculated percentage (threshold * 20 percent); otherwise fall back
	// to the required-item rule (all required items scored >= 3), matching
	// the legacy checklist-based calculation.
	const itemBasedPassed = calculatePracticalPass(templateItems.map((item) => ({
		required: Boolean(item.is_required),
		score: responseByItem.get(Number(item.id))?.score ?? null,
	})));
	const resultPassed = practical_score !== undefined && practical_score !== null
		? practicalUpdate.practical_passed ?? null
		: (checklist.module_id != null && practicalPercentage !== null && thresholds)
			? practicalPercentage >= practicalThresholdPercent(thresholds.practical)
			: itemBasedPassed;

	const resultWhere = {
		assessment_id: assessmentId,
		module_id: checklist.module_id ?? null,
		procedure: checklist.procedure,
	};

	// A submitted evaluation can only be replaced by another submission —
	// draft saves must never overwrite submitted item ratings.
	const existingResult = await AssessmentPracticalResult.findOne({ where: resultWhere });
	if (existingResult && existingResult.status === 'submitted' && !submit) {
		throw new AppError('This practical evaluation has already been submitted. Resubmit the evaluation to update it.', 409, 'EVALUATION_ALREADY_SUBMITTED');
	}

	let practicalResultRecord = null;
	await sequelize.transaction(async (transaction) => {
		// Ensure the per-scope result row exists inside the same transaction
		// so a rolled-back submission cannot leave a persisted result.
		practicalResultRecord = await upsertPracticalResult(resultWhere, {
			practical_checklist_id: checklist.id,
			practical_checklist_version: checklist.version,
			evaluated_by: actor.id,
			evaluated_at: new Date(),
			updated_at: new Date(),
		}, transaction);
		// Template-based responses for this evaluation scope are replaced
		// wholesale so re-saving a draft or switching checklist versions never
		// duplicates rows. Rows for other modules and legacy free-form rows
		// (checklist_item_id IS NULL) are preserved.
		await AssessmentChecklistItem.destroy({
			where: {
				assessment_id: assessmentId,
				checklist_item_id: { [Op.in]: scopeItemIds.length ? scopeItemIds : [0] },
			},
			transaction,
		});
		for (const item of templateItems) {
			const response = responseByItem.get(Number(item.id));
			await AssessmentChecklistItem.create({
				assessment_id: assessmentId,
				checklist_item_id: item.id,
				item: item.item_text,
				checked: response?.status === 'performed_correctly',
				score: response?.score ?? null,
				required: Boolean(item.is_required),
				response_status: response?.status ?? null,
				comment: response?.comment ?? null,
				not_applicable_reason: response?.not_applicable_reason ?? null,
			}, { transaction });
		}

		// Item-level practical ratings for this result scope are replaced
		// wholesale; every row snapshots the checklist id/version used so
		// historical evaluations stay traceable after checklist updates.
		await AssessmentPracticalItemResult.destroy({
			where: { practical_result_id: practicalResultRecord.id },
			transaction,
		});
		if (templateItems.length) {
			await AssessmentPracticalItemResult.bulkCreate(templateItems.map((item) => {
				const response = responseByItem.get(Number(item.id));
				return {
					practical_result_id: practicalResultRecord.id,
					assessment_id: assessmentId,
					module_id: checklist.module_id ?? null,
					procedure: checklist.procedure,
					practical_checklist_id: checklist.id,
					practical_checklist_version: checklist.version,
					checklist_item_id: item.id,
					rating: response?.rating ?? null,
					score: response?.score ?? null,
					status: submit ? 'submitted' : 'draft',
					evaluated_by: actor.id,
					evaluated_at: new Date(),
				};
			}), { transaction });
		}

		const resultUpdate = Object.fromEntries(Object.entries({
			practical_checklist_id: checklist.id,
			practical_checklist_version: checklist.version,
			practical_score: practical_score !== undefined && practical_score !== null ? Number(practical_score) : undefined,
			// Draft saves without an explicit score preserve the stored pass
			// state; submits always record the freshly computed value (null
			// means incomplete scoring and keeps the scope pending).
			total_earned_points: totalEarnedPoints,
			maximum_possible_points: maximumPossiblePoints,
			practical_percentage: practicalPercentage,
			practical_passed: submit || (practical_score !== undefined && practical_score !== null) ? resultPassed : undefined,
			status: submit ? 'submitted' : undefined,
			evaluated_by: actor.id,
			evaluated_at: new Date(),
			submitted_at: submit ? new Date() : undefined,
			updated_at: new Date(),
		}).filter(([, value]) => value !== undefined));
		await practicalResultRecord.update(resultUpdate, { transaction });

		await Assessment.update({
			practical_checklist_id: checklist.id,
			practical_checklist_version: checklist.version,
			...(submit && practical_score === undefined ? { practical_assessed_at: new Date(), practical_assessed_by: actor.id } : {}),
			...(submit && assessment.status === AssessmentStatus.DRAFT ? { status: AssessmentStatus.IN_REVIEW } : {}),
			...practicalUpdate,
			updated_by: actor.id,
		}, { where: { id: assessmentId }, transaction });
	});

	if (submit) {
		const resultContext = practicalPercentage !== null
			? `${practicalPercentage}%`
			: practical_score !== undefined && practical_score !== null
				? `score ${Number(practical_score)} out of 5`
				: 'result submitted';
		await notificationService.publishEventForActiveAssignment({
			eventType: 'assessment.practical_result_submitted',
			eventKey: `practical-result:${practicalResultRecord.id}:submitted`,
			referenceType: 'assessment_practical_result',
			referenceId: Number(practicalResultRecord.id),
			menteeId: Number(assessment.mentee_id),
			facilityId: Number(assessment.facility_id),
			cycleId: Number(assessment.cycle_id),
			thematicAreaId: Number(assessment.thematic_area_id),
			title: 'Practical assessment result submitted',
			body: `Your practical assessment for ${checklist.procedure} was submitted: ${resultContext}.`,
		});
	}

	const updated = await repository.findWithIncludes(assessmentId);
	const detail = toAssessmentDetailResponse(updated);
	const summary = {
		total_items: templateItems.length,
		responded: responseByItem.size,
		performed_correctly: templateItems.filter((item) => responseByItem.get(Number(item.id))?.status === 'performed_correctly').length,
		needs_improvement: templateItems.filter((item) => responseByItem.get(Number(item.id))?.status === 'needs_improvement').length,
		not_observed: templateItems.filter((item) => responseByItem.get(Number(item.id))?.status === 'not_observed').length,
		not_applicable: templateItems.filter((item) => responseByItem.get(Number(item.id))?.status === 'not_applicable').length,
		submitted: Boolean(submit),
		module_id: checklist.module_id ?? null,
		result_id: practicalResultRecord?.id ?? null,
		total_earned_points: totalEarnedPoints,
		maximum_possible_points: maximumPossiblePoints,
		practical_percentage: practicalPercentage,
		rating_options: PRACTICAL_ITEM_RATING_OPTIONS,
		practical_passed: resultPassed,
	};
	detail.practical_evaluation = summary;
	return detail;
}

// Deletes one per-module practical result and its scoped checklist item
// responses. The module returns to pending for certificate eligibility
// until a new evaluation is submitted.
async function deletePracticalResult(assessmentId, resultId, actor) {
	const assessment = await repository.findById(assessmentId);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');
	assertCanManageAssessmentResults(assessment, actor);
	if (assessment.status !== AssessmentStatus.DRAFT && assessment.status !== AssessmentStatus.IN_REVIEW) {
		throw new AppError('Only draft or in-review assessments can be updated.', 400, 'INVALID_STATUS');
	}

	const result = await AssessmentPracticalResult.findOne({
		where: { id: resultId, assessment_id: assessmentId },
	});
	if (!result) throw new AppError('Practical result was not found.', 404, 'PRACTICAL_RESULT_NOT_FOUND');

	const scopeItemIds = await listPracticalScopeItemIds(assessment, result.module_id, result.procedure);
	await sequelize.transaction(async (transaction) => {
		await AssessmentPracticalItemResult.destroy({
			where: { practical_result_id: result.id },
			transaction,
		});
		await AssessmentChecklistItem.destroy({
			where: {
				assessment_id: assessmentId,
				checklist_item_id: { [Op.in]: scopeItemIds.length ? scopeItemIds : [0] },
			},
			transaction,
		});
		await result.destroy({ transaction });
	});

	const updated = await repository.findWithIncludes(assessmentId);
	return toAssessmentDetailResponse(updated);
}

// Deletes a draft assessment and all of its child records (criteria scores,
// checklist items, evidence, practical results). Finalized or reviewed
// assessments are certificate-eligibility history and cannot be deleted.
async function deleteAssessment(id, actor) {
	const assessment = await repository.findById(id);
	if (!assessment) throw new AppError('Assessment was not found.', 404, 'ASSESSMENT_NOT_FOUND');
	assertCanManageAssessmentResults(assessment, actor);
	if (assessment.status !== AssessmentStatus.DRAFT) {
		throw new AppError('Only draft assessments can be deleted. Finalized or reviewed assessments are part of the certificate record.', 409, 'ASSESSMENT_NOT_DELETABLE');
	}
	await sequelize.transaction(async (transaction) => {
		await AssessmentPracticalItemResult.destroy({
			where: { assessment_id: id },
			transaction,
		});
		await AssessmentPracticalResult.destroy({ where: { assessment_id: id }, transaction });
		await AssessmentChecklistItem.destroy({ where: { assessment_id: id }, transaction });
		await AssessmentCriteriaScore.destroy({ where: { assessment_id: id }, transaction });
		await AssessmentEvidence.destroy({ where: { assessment_id: id }, transaction });
		await repository.destroy(id, { transaction });
	});
	return { id: Number(id), deleted: true };
}

module.exports = {
	listAssessments,
	getAssessment,
	createAssessment,
	updateAssessment,
	finalizeAssessment,
	reviewAssessment,
	setPreTestScores,
	setPostTestScore,
	setChecklistItems,
	addEvidence,
	setPracticalResult,
	syncPostTestFromExam,
	getCertificateEligibility,
	getApplicablePracticalChecklists,
	submitPracticalEvaluation,
	deletePracticalResult,
	deleteAssessment,
};
