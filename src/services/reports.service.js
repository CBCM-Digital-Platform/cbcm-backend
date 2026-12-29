// src/services/reports.service.js
const AppError = require('../errors/app-error');
const { SYSTEM_ADMIN_ROLES, FACILITY_ADMIN_ROLES } = require('../constants/roles.constants');
const Role = require('../enums/role.enum');
const repo = require('../repositories/reports.repository');

const MENTOR_CAPACITY = 3;
const STALLED_DAYS = 30;

function isAdmin(actor) {
	return SYSTEM_ADMIN_ROLES.includes(actor.role);
}

function isFacilityAdmin(actor) {
	return FACILITY_ADMIN_ROLES.includes(actor.role);
}

function assertReportAccess(actor) {
	if (!actor || (!isAdmin(actor) && !isFacilityAdmin(actor))) {
		throw new AppError('You do not have access to reports.', 403, 'FORBIDDEN');
	}
}

function num(value) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

function mean(values) {
	const clean = values.map(num).filter((value) => value != null);
	if (!clean.length) return null;
	return Math.round((clean.reduce((sum, value) => sum + value, 0) / clean.length) * 100) / 100;
}

function rate(part, total) {
	return total ? Math.round((part / total) * 1000) / 10 : 0;
}

function daysBetween(start, end) {
	if (!start || !end) return null;
	const diff = new Date(end).getTime() - new Date(start).getTime();
	if (!Number.isFinite(diff) || diff < 0) return null;
	return Math.round((diff / 86400000) * 100) / 100;
}

function paginate(rows, page = 1, limit = 20) {
	const safePage = Math.max(1, Number(page) || 1);
	const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
	const start = (safePage - 1) * safeLimit;
	return {
		items: rows.slice(start, start + safeLimit),
		page: safePage,
		limit: safeLimit,
		total: rows.length,
		totalPages: Math.ceil(rows.length / safeLimit),
	};
}

function sortRows(rows, sort, order, allowed) {
	const key = allowed.includes(sort) ? sort : allowed[0];
	const direction = order === 'desc' ? -1 : 1;
	return [...rows].sort((a, b) => {
		const av = a[key];
		const bv = b[key];
		if (av == null && bv == null) return 0;
		if (av == null) return 1;
		if (bv == null) return -1;
		if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * direction;
		return String(av).localeCompare(String(bv)) * direction;
	});
}

// Resolve the facility scope for a request. facility_admin is always locked
// to the facility on the auth token; any facility_id query param is ignored
// for them. Returns { facilityIds: null|number[], facilities: Map, empty }.
async function buildScope(filters, actor) {
	if (isFacilityAdmin(actor)) {
		if (!actor.facility_id) {
			throw new AppError('Facility administrator must be assigned to a facility.', 403, 'FORBIDDEN');
		}
		const rows = await repo.findScopedFacilities({ facility_id: actor.facility_id });
		return {
			facilityIds: rows.length ? [rows[0].id] : [],
			facilities: new Map(rows.map((row) => [row.id, row])),
			empty: rows.length === 0,
		};
	}

	const hasGeoFilter = filters.region || filters.zone_or_subcity || filters.woreda || filters.facility_id;
	if (!hasGeoFilter) {
		return { facilityIds: null, facilities: new Map(), empty: false };
	}
	const rows = await repo.findScopedFacilities({
		region: filters.region,
		zone_or_subcity: filters.zone_or_subcity,
		woreda: filters.woreda,
		facility_id: filters.facility_id,
	});
	return {
		facilityIds: rows.map((row) => row.id),
		facilities: new Map(rows.map((row) => [row.id, row])),
		empty: rows.length === 0,
	};
}

// Load the mentee cohort for the request plus lookup maps for names.
async function loadCohort(filters, actor, scope) {
	const mentees = scope.empty
		? []
		: await repo.findMentees({
			facilityIds: scope.facilityIds,
			thematicAreaId: filters.thematic_area_id,
			search: filters.search,
		});

	let cohort = mentees;
	if (filters.cycle_id && cohort.length) {
		const cycleMenteeIds = await repo.findMenteeIdsByCycle(filters.cycle_id, scope.facilityIds);
		cohort = cohort.filter((mentee) => cycleMenteeIds.has(mentee.id));
	}

	const maps = await repo.findLookupMaps();
	return {
		menteeIds: cohort.map((mentee) => mentee.id),
		mentees: cohort,
		menteeById: new Map(cohort.map((mentee) => [mentee.id, mentee])),
		maps,
	};
}

function facilityLabel(maps, facilityId) {
	const facility = maps.facilities.get(facilityId);
	return facility ? facility.name : null;
}

function regionLabel(maps, facilityId) {
	const facility = maps.facilities.get(facilityId);
	return facility ? facility.region : null;
}

function cycleLabel(maps, cycleId) {
	const cycle = maps.cycles.get(cycleId);
	return cycle ? cycle.name : null;
}

function thematicLabel(maps, thematicAreaId) {
	const area = maps.thematicAreas.get(thematicAreaId);
	return area ? area.name : null;
}

function userName(maps, userId) {
	const user = maps.users.get(userId);
	return user ? user.full_name : null;
}

// Latest assessment per mentee (by updated_at) drives ledger/funnel status.
function latestAssessmentByMentee(assessments) {
	const map = new Map();
	for (const row of assessments) {
		const current = map.get(row.mentee_id);
		if (!current || new Date(row.updated_at || 0) > new Date(current.updated_at || 0)) {
			map.set(row.mentee_id, row);
		}
	}
	return map;
}

function isCompetencyPassed(assessment) {
	if (!assessment) return false;
	// raw queries return booleans as 1/0 on sqlite and true/false on postgres.
	const truthy = (value) => value === true || value === 1;
	const falsy = (value) => value === false || value === 0;
	if (!truthy(assessment.theory_passed)) return false;
	return !falsy(assessment.practical_passed);
}

function assessmentCompleted(assessment) {
	return assessment && ['finalized', 'reviewed'].includes(assessment.status);
}

// ---------------------------------------------------------------------------
// Shared metric computation
// ---------------------------------------------------------------------------

async function computeOutcomeCore(filters, actor) {
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const factFilters = {
		facilityIds: scope.facilityIds,
		cycleId: filters.cycle_id,
		thematicAreaId: filters.thematic_area_id,
		menteeIds: cohort.menteeIds,
		mentorId: filters.mentor_id,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
	};
	const [assessments, assignments, certificates] = await Promise.all([
		repo.findAssessments(factFilters),
		repo.findAssignments({
			facilityIds: scope.facilityIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			mentorId: filters.mentor_id,
			menteeIds: cohort.menteeIds,
		}),
		repo.findCertificates({
			menteeIds: cohort.menteeIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
		}),
	]);

	const lifts = assessments
		.filter((row) => row.pre_test_score != null && row.post_test_score != null)
		.map((row) => row.post_test_score - row.pre_test_score);

	const osceScores = assessments.map((row) => row.practical_score).filter((value) => value != null);

	const graded = assessments.filter((row) => ['finalized', 'reviewed'].includes(row.status));
	const passedCount = graded.filter(isCompetencyPassed).length;

	// Average days to complete: earliest assignment -> certificate issuance.
	const firstAssignmentByMentee = new Map();
	for (const row of assignments) {
		if (!row.assigned_at || row.status === 'unassigned' || row.status === 'cancelled') continue;
		const current = firstAssignmentByMentee.get(row.mentee_id);
		if (!current || new Date(row.assigned_at) < new Date(current)) {
			firstAssignmentByMentee.set(row.mentee_id, row.assigned_at);
		}
	}
	const completionDays = [];
	for (const cert of certificates) {
		if (cert.status && cert.status !== 'issued') continue;
		const start = firstAssignmentByMentee.get(cert.mentee_id);
		const days = daysBetween(start, cert.issued_at);
		if (days != null) completionDays.push(days);
	}

	return {
		scope,
		cohort,
		assessments,
		assignments,
		certificates,
		avgKnowledgeLift: mean(lifts),
		avgOsceScore: mean(osceScores),
		competencyPassRate: rate(passedCount, graded.length),
		avgDaysToComplete: mean(completionDays),
		gradedCount: graded.length,
	};
}

// ---------------------------------------------------------------------------
// SUPER ADMIN endpoints
// ---------------------------------------------------------------------------

async function getAdminOutcomeSummary(filters, actor) {
	const core = await computeOutcomeCore(filters, actor);
	return {
		avg_knowledge_lift: core.avgKnowledgeLift,
		avg_osce_score: core.avgOsceScore,
		competency_pass_rate: core.competencyPassRate,
		avg_days_to_complete: core.avgDaysToComplete,
		cohort_size: core.cohort.menteeIds.length,
		assessment_count: core.assessments.length,
		filters_applied: {
			date_from: filters.date_from || null,
			date_to: filters.date_to || null,
			cycle_id: filters.cycle_id || null,
			region: filters.region || null,
			zone_or_subcity: filters.zone_or_subcity || null,
			woreda: filters.woreda || null,
			facility_id: filters.facility_id || null,
			thematic_area_id: filters.thematic_area_id || null,
		},
	};
}

async function getAdminLearningOutcomes(filters, actor) {
	const groupBy = ['thematic_area', 'region', 'cycle'].includes(filters.group_by) ? filters.group_by : 'thematic_area';
	const core = await computeOutcomeCore(filters, actor);
	const buckets = new Map();

	for (const row of core.assessments) {
		if (row.pre_test_score == null || row.post_test_score == null) continue;
		let key;
		let label;
		if (groupBy === 'thematic_area') {
			key = row.thematic_area_id;
			label = thematicLabel(core.cohort.maps, row.thematic_area_id) || `Area ${row.thematic_area_id}`;
		} else if (groupBy === 'cycle') {
			key = row.cycle_id;
			label = cycleLabel(core.cohort.maps, row.cycle_id) || `Cycle ${row.cycle_id}`;
		} else {
			key = row.facility_id;
			label = regionLabel(core.cohort.maps, row.facility_id) || facilityLabel(core.cohort.maps, row.facility_id) || `Facility ${row.facility_id}`;
		}
		if (key == null) continue;
		if (!buckets.has(key)) buckets.set(key, { key, label, pre: [], post: [], count: 0 });
		const bucket = buckets.get(key);
		bucket.pre.push(row.pre_test_score);
		bucket.post.push(row.post_test_score);
		bucket.count += 1;
	}

	const items = [...buckets.values()].map((bucket) => ({
		group_by: groupBy,
		group_key: bucket.key,
		group_label: bucket.label,
		assessment_count: bucket.count,
		avg_pre_score: mean(bucket.pre),
		avg_post_score: mean(bucket.post),
		avg_knowledge_lift: mean(bucket.post.map((post, index) => post - bucket.pre[index])),
	}));

	return { group_by: groupBy, items };
}

function bucketKey(date, interval) {
	const d = new Date(date);
	if (Number.isNaN(d.getTime())) return null;
	if (interval === 'quarter') {
		return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
	}
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function getTrends(filters, actor) {
	const interval = filters.interval === 'quarter' ? 'quarter' : 'month';
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const [results, assessments] = await Promise.all([
		repo.findExamSubmissionResults({
			menteeIds: cohort.menteeIds,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
		}),
		repo.findAssessments({
			facilityIds: scope.facilityIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			menteeIds: cohort.menteeIds,
			mentorId: filters.mentor_id,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
		}),
	]);

	// Apply exam-level cycle/thematic filters in JS.
	const examIds = [...new Set(results.map((row) => row.exam_id))];
	const exams = examIds.length ? await repo.findExams({ ids: examIds, cycleId: filters.cycle_id, thematicAreaId: filters.thematic_area_id }) : [];
	const allowedExamIds = new Set(exams.map((row) => row.id));
	const scopedResults = results.filter((row) => allowedExamIds.has(row.exam_id));

	const buckets = new Map();
	const ensure = (key) => {
		if (!buckets.has(key)) buckets.set(key, { period: key, submissions: 0, passed: 0, assessments_created: 0, assessments_completed: 0 });
		return buckets.get(key);
	};
	for (const row of scopedResults) {
		const key = bucketKey(row.evaluated_at, interval);
		if (!key) continue;
		const bucket = ensure(key);
		bucket.submissions += 1;
		if (row.passed) bucket.passed += 1;
	}
	for (const row of assessments) {
		const key = bucketKey(row.created_at, interval);
		if (!key) continue;
		const bucket = ensure(key);
		bucket.assessments_created += 1;
		if (assessmentCompleted(row)) bucket.assessments_completed += 1;
	}

	const series = [...buckets.values()]
		.sort((a, b) => a.period.localeCompare(b.period))
		.map((bucket) => ({
			period: bucket.period,
			interval,
			submissions: bucket.submissions,
			pass_rate: rate(bucket.passed, bucket.submissions),
			assessments_created: bucket.assessments_created,
			assessments_completed: bucket.assessments_completed,
			completion_rate: rate(bucket.assessments_completed, bucket.assessments_created),
		}));

	return { interval, series };
}

async function getTheoryVsPractical(filters, actor) {
	const core = await computeOutcomeCore(filters, actor);
	const theoryScores = core.assessments.map((row) => row.theory_score).filter((value) => value != null);
	const practicalScores = core.assessments.map((row) => row.practical_score).filter((value) => value != null);
	const avgTheory = mean(theoryScores);
	const avgPractical = mean(practicalScores);
	return {
		avg_theory_score: avgTheory,
		avg_practical_score: avgPractical,
		theory_practical_gap: avgTheory != null && avgPractical != null ? Math.round((avgTheory - avgPractical) * 100) / 100 : null,
		theory_assessment_count: theoryScores.length,
		practical_assessment_count: practicalScores.length,
	};
}

// Stage timestamps per mentee used by both funnels.

async function computeFunnel(filters, actor, { facilityMode = false } = {}) {
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const factFilters = {
		facilityIds: scope.facilityIds,
		cycleId: filters.cycle_id,
		thematicAreaId: filters.thematic_area_id,
		menteeIds: cohort.menteeIds,
		mentorId: filters.mentor_id,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
	};
	const [assessments, assignments, certificates, moduleProgress, publishedModules] = await Promise.all([
		repo.findAssessments(factFilters),
		repo.findAssignments({
			facilityIds: scope.facilityIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			mentorId: filters.mentor_id,
			menteeIds: cohort.menteeIds,
		}),
		repo.findCertificates({
			menteeIds: cohort.menteeIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
		}),
		repo.findModuleProgress({ menteeIds: cohort.menteeIds, cycleId: filters.cycle_id }),
		repo.findPublishedModules(),
	]);

	const assessmentByMentee = latestAssessmentByMentee(assessments);
	const certByMentee = new Map();
	for (const cert of certificates) {
		if (cert.status !== 'issued') continue;
		const current = certByMentee.get(cert.mentee_id);
		if (!current || new Date(cert.issued_at || 0) > new Date(current.issued_at || 0)) {
			certByMentee.set(cert.mentee_id, cert);
		}
	}

	// Pairing timestamp = earliest active assignment per mentee.
	const pairedAtByMentee = new Map();
	const activeMenteeIds = new Set();
	for (const row of assignments) {
		if (row.status === 'unassigned' || row.status === 'cancelled') continue;
		activeMenteeIds.add(row.mentee_id);
		if (row.assigned_at) {
			const current = pairedAtByMentee.get(row.mentee_id);
			if (!current || new Date(row.assigned_at) < new Date(current)) pairedAtByMentee.set(row.mentee_id, row.assigned_at);
		}
	}

	// Modules completion: mentee must have every published module for their
	// thematic area marked completed (optionally within the filtered cycle).
	const modulesByThematic = new Map();
	for (const module of publishedModules) {
		const list = modulesByThematic.get(module.thematic_area_id) || [];
		list.push(module.id);
		modulesByThematic.set(module.thematic_area_id, list);
	}
	const completedModulesByMentee = new Map();
	for (const row of moduleProgress) {
		if (row.status !== 'completed') continue;
		const set = completedModulesByMentee.get(row.mentee_id) || new Set();
		set.add(row.module_id);
		completedModulesByMentee.set(row.mentee_id, set);
	}
	const modulesDoneAtByMentee = new Map();
	for (const row of moduleProgress) {
		if (row.status !== 'completed' || !row.completed_at) continue;
		const current = modulesDoneAtByMentee.get(row.mentee_id);
		if (!current || new Date(row.completed_at) > new Date(current)) modulesDoneAtByMentee.set(row.mentee_id, row.completed_at);
	}

	function modulesComplete(mentee) {
		const required = modulesByThematic.get(mentee.thematic_area_id) || [];
		if (!required.length) return false;
		const done = completedModulesByMentee.get(mentee.id) || new Set();
		return required.every((id) => done.has(id));
	}

	const stages = facilityMode
		? ['paired', 'pre_exam_done', 'modules_complete', 'post_exam_done', 'osce_evaluated', 'cert_ready']
		: ['enrolled', 'pre_exam_done', 'modules_done', 'post_exam_done', 'osce_evaluated', 'certified'];
	const counts = Object.fromEntries(stages.map((stage) => [stage, 0]));
	const dayBuckets = Object.fromEntries(stages.slice(1).map((stage) => [stage, []]));

	const now = Date.now();
	let stalledCount = 0;
	let stalledDaysTotal = 0;

	for (const mentee of cohort.mentees) {
		const assessment = assessmentByMentee.get(mentee.id);
		const certificate = certByMentee.get(mentee.id);
		const pairedAt = pairedAtByMentee.get(mentee.id) || null;
		const modulesDone = modulesComplete(mentee);
		const modulesDoneAt = modulesDone ? modulesDoneAtByMentee.get(mentee.id) || null : null;
		const preAt = assessment ? assessment.pre_test_synced_at || (assessment.pre_test_score != null ? assessment.updated_at : null) : null;
		const postAt = assessment ? assessment.post_test_synced_at || (assessment.post_test_score != null ? assessment.updated_at : null) : null;
		const osceAt = assessment ? assessment.practical_assessed_at || (assessment.practical_score != null ? assessment.updated_at : null) : null;
		const certAt = certificate ? certificate.issued_at : null;
		const certReady = Boolean(certAt) || (assessment && ['finalized', 'reviewed'].includes(assessment.status) && isCompetencyPassed(assessment));

		const reached = {
			enrolled: true,
			paired: Boolean(pairedAt),
			pre_exam_done: Boolean(preAt),
			modules_done: modulesDone,
			modules_complete: modulesDone,
			post_exam_done: Boolean(postAt),
			osce_evaluated: Boolean(osceAt),
			certified: Boolean(certAt),
			cert_ready: certReady,
		};

		for (const stage of stages) {
			if (reached[stage]) counts[stage] += 1;
		}

		// Days between consecutive stage timestamps.
		const transitions = facilityMode
			? [
				['paired', pairedAt, 'pre_exam_done', preAt],
				['pre_exam_done', preAt, 'modules_complete', modulesDoneAt],
				['modules_complete', modulesDoneAt, 'post_exam_done', postAt],
				['post_exam_done', postAt, 'osce_evaluated', osceAt],
				['osce_evaluated', osceAt, 'cert_ready', certAt || (certReady ? assessment.updated_at : null)],
			]
			: [
				['enrolled', pairedAt || mentee.created_at, 'pre_exam_done', preAt],
				['pre_exam_done', preAt, 'modules_done', modulesDoneAt],
				['modules_done', modulesDoneAt, 'post_exam_done', postAt],
				['post_exam_done', postAt, 'osce_evaluated', osceAt],
				['osce_evaluated', osceAt, 'certified', certAt],
			];
		for (const [, start, stage, end] of transitions) {
			const days = daysBetween(start, end);
			if (days != null && dayBuckets[stage]) dayBuckets[stage].push(days);
		}

		// Stalled: not at final stage and last known activity older than threshold.
		if (facilityMode && !certReady) {
			const lastActivity = [postAt, osceAt, preAt, pairedAt, mentee.created_at]
				.filter(Boolean)
				.map((value) => new Date(value).getTime())
				.sort((a, b) => b - a)[0];
			if (lastActivity && now - lastActivity > STALLED_DAYS * 86400000) {
				stalledCount += 1;
				stalledDaysTotal += Math.floor((now - lastActivity) / 86400000);
			}
		}
	}

	const funnel = stages.map((stage, index) => ({
		stage,
		count: counts[stage],
		avg_days_from_previous: index === 0 ? null : mean(dayBuckets[stage]),
	}));

	return {
		funnel,
		cohort_size: cohort.menteeIds.length,
		...(facilityMode ? {
			stalled_mentee_count: stalledCount,
			avg_days_waiting_stalled: stalledCount ? Math.round((stalledDaysTotal / stalledCount) * 100) / 100 : null,
		} : {}),
	};
}

async function getAdminFunnel(filters, actor) {
	return computeFunnel(filters, actor);
}

async function getAssessmentFailures(filters, actor) {
	assertReportAccess(actor);
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const items = await repo.findMissedQuestions({
		menteeIds: cohort.menteeIds,
		cycleId: filters.cycle_id,
		thematicAreaId: filters.thematic_area_id,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
		limit: 50,
	});
	return { items, total: items.length };
}

async function getOsceFailures(filters, actor) {
	assertReportAccess(actor);
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const items = await repo.findOsceFailures({
		menteeIds: cohort.menteeIds,
		cycleId: filters.cycle_id,
		thematicAreaId: filters.thematic_area_id,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
		criticalOnly: filters.critical_only !== 'false',
		limit: 50,
	});
	return { items, total: items.length };
}

// Per-mentee outcome rows shared by the certification ledger and exports.
async function buildMenteeOutcomeRows(filters, actor) {
	const core = await computeOutcomeCore(filters, actor);
	const { maps, menteeById } = core.cohort;
	const assessmentByMentee = latestAssessmentByMentee(core.assessments);
	const certByMentee = new Map();
	for (const cert of core.certificates) {
		if (cert.status !== 'issued') continue;
		const current = certByMentee.get(cert.mentee_id);
		if (!current || new Date(cert.issued_at || 0) > new Date(current.issued_at || 0)) {
			certByMentee.set(cert.mentee_id, cert);
		}
	}

	const rows = core.cohort.mentees.map((mentee) => {
		const assessment = assessmentByMentee.get(mentee.id);
		const certificate = certByMentee.get(mentee.id);
		const graded = assessment && ['finalized', 'reviewed'].includes(assessment.status);
		let status;
		if (certificate) status = 'Passed';
		else if (graded && isCompetencyPassed(assessment)) status = 'Cert Ready';
		else if (assessment && assessment.status === 'in_review') status = 'Needs Remediation';
		else if (assessment) status = 'Incomplete';
		else status = 'Incomplete';
		return {
			mentee_id: mentee.id,
			mentee_name: mentee.full_name,
			license_registration_id: null, // not stored in current schema
			facility_id: mentee.facility_id,
			facility_name: facilityLabel(maps, mentee.facility_id),
			thematic_area_id: assessment ? assessment.thematic_area_id : mentee.thematic_area_id,
			thematic_area: thematicLabel(maps, assessment ? assessment.thematic_area_id : mentee.thematic_area_id),
			theory_score: assessment ? assessment.theory_score : null,
			practical_score: assessment ? assessment.practical_score : null,
			composite_score: assessment ? assessment.aggregate_score : null,
			completion_date: certificate ? certificate.issued_at : (assessment ? assessment.finalized_at || assessment.updated_at : null),
			status,
			cert_or_cpd_status: certificate ? 'issued' : (graded ? 'pending' : 'none'),
			cycle_id: assessment ? assessment.cycle_id : null,
			cycle_name: cycleLabel(maps, assessment ? assessment.cycle_id : null),
			mentor_id: assessment ? assessment.mentor_id : null,
			mentor_name: userName(maps, assessment ? assessment.mentor_id : null),
		};
	});
	return { rows, menteeById };
}

async function getCertificationLedger(filters, actor) {
	const { rows } = await buildMenteeOutcomeRows(filters, actor);
	let filtered = rows;
	if (filters.search) {
		const term = filters.search.toLowerCase();
		filtered = filtered.filter((row) =>
			(row.mentee_name || '').toLowerCase().includes(term)
			|| (row.facility_name || '').toLowerCase().includes(term)
			|| (row.thematic_area || '').toLowerCase().includes(term)
		);
	}
	const allowedSort = ['mentee_name', 'facility_name', 'thematic_area', 'theory_score', 'practical_score', 'composite_score', 'completion_date', 'status'];
	const sorted = sortRows(filtered, filters.sort, filters.order, allowedSort);
	return paginate(sorted, filters.page, filters.limit);
}

// Count mentees stalled before certification: no issued certificate, not
// competency-passed, and no stage activity within STALLED_DAYS.
function stalledStats(core) {
	const certifiedMenteeIds = new Set(
		core.certificates.filter((cert) => cert.status === 'issued').map((cert) => cert.mentee_id),
	);
	const latestByMentee = latestAssessmentByMentee(core.assessments);
	const pairedAtByMentee = new Map();
	for (const row of core.assignments) {
		if (!row.assigned_at || row.status === 'unassigned' || row.status === 'cancelled') continue;
		const current = pairedAtByMentee.get(row.mentee_id);
		if (!current || new Date(row.assigned_at) < new Date(current)) pairedAtByMentee.set(row.mentee_id, row.assigned_at);
	}
	const now = Date.now();
	let stalled = 0;
	let daysTotal = 0;
	for (const mentee of core.cohort.mentees) {
		if (certifiedMenteeIds.has(mentee.id)) continue;
		const assessment = latestByMentee.get(mentee.id);
		if (assessment && (assessmentCompleted(assessment) || isCompetencyPassed(assessment))) continue;
		const candidates = [
			assessment ? assessment.post_test_synced_at : null,
			assessment ? assessment.pre_test_synced_at : null,
			assessment ? assessment.practical_assessed_at : null,
			pairedAtByMentee.get(mentee.id),
			mentee.created_at,
		].filter(Boolean).map((value) => new Date(value).getTime());
		const lastActivity = candidates.length ? Math.max(...candidates) : null;
		if (lastActivity && now - lastActivity > STALLED_DAYS * 86400000) {
			stalled += 1;
			daysTotal += Math.floor((now - lastActivity) / 86400000);
		}
	}
	return {
		count: stalled,
		avg_days_waiting: stalled ? Math.round((daysTotal / stalled) * 100) / 100 : null,
	};
}

async function getFacilityComparison(filters, actor) {
	assertReportAccess(actor);
	const facilities = filters.facility_id
		? await repo.findScopedFacilities({ facility_id: filters.facility_id })
		: await repo.findScopedFacilities({});

	const perFacility = [];
	for (const facility of facilities) {
		const facilityFilters = { ...filters, facility_id: facility.id, region: undefined, zone_or_subcity: undefined, woreda: undefined };
		const core = await computeOutcomeCore(facilityFilters, actor);
		const menteeCount = core.cohort.menteeIds.length;
		const certified = core.certificates.filter((cert) => cert.status === 'issued').length;
		const stalled = stalledStats(core);
		perFacility.push({
			facility_id: facility.id,
			facility_name: facility.name,
			region: facility.region,
			zone: facility.zone,
			woreda: facility.woreda,
			mentee_count: menteeCount,
			completion_rate: rate(certified, menteeCount),
			avg_knowledge_lift: core.avgKnowledgeLift,
			avg_osce_score: core.avgOsceScore,
			pass_cert_rate: core.competencyPassRate,
			overdue_stalled_rate: rate(stalled.count, menteeCount),
			stalled_mentee_count: stalled.count,
			avg_days_waiting_stalled: stalled.avg_days_waiting,
		});
	}

	// Organization benchmark = mean across facilities.
	const benchmark = {
		completion_rate: mean(perFacility.map((row) => row.completion_rate)),
		avg_knowledge_lift: mean(perFacility.map((row) => row.avg_knowledge_lift)),
		avg_osce_score: mean(perFacility.map((row) => row.avg_osce_score)),
		pass_cert_rate: mean(perFacility.map((row) => row.pass_cert_rate)),
	};

	const rows = perFacility.map((row) => ({
		...row,
		variance_vs_benchmark: {
			completion_rate: Math.round((row.completion_rate - (benchmark.completion_rate || 0)) * 100) / 100,
			avg_knowledge_lift: row.avg_knowledge_lift != null && benchmark.avg_knowledge_lift != null ? Math.round((row.avg_knowledge_lift - benchmark.avg_knowledge_lift) * 100) / 100 : null,
			avg_osce_score: row.avg_osce_score != null && benchmark.avg_osce_score != null ? Math.round((row.avg_osce_score - benchmark.avg_osce_score) * 100) / 100 : null,
			pass_cert_rate: Math.round((row.pass_cert_rate - (benchmark.pass_cert_rate || 0)) * 100) / 100,
		},
	}));

	const allowedSort = ['facility_name', 'completion_rate', 'avg_knowledge_lift', 'avg_osce_score', 'pass_cert_rate', 'overdue_stalled_rate'];
	const sorted = sortRows(rows, filters.sort, filters.order, allowedSort);
	return paginate(sorted, filters.page, filters.limit);
}

// ---------------------------------------------------------------------------
// FACILITY ADMIN endpoints (own facility only)
// ---------------------------------------------------------------------------

async function getFacilityOutcomeSummary(filters, actor) {
	assertReportAccess(actor);
	const core = await computeOutcomeCore(filters, actor);
	const scope = core.scope;

	const [encounters] = await Promise.all([
		repo.findEncounters({
			facilityIds: scope.facilityIds,
			mentorId: filters.mentor_id,
			menteeIds: core.cohort.menteeIds,
			sessionFormat: filters.session_format,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
			cycleId: filters.cycle_id,
		}),
	]);

	const sessionTotal = encounters.filter((row) => row.status !== 'draft' && row.status !== 'cancelled').length;
	const sessionCompleted = encounters.filter((row) => row.status === 'completed').length;
	const sessionCompletionRate = rate(sessionCompleted, sessionTotal);

	// Mentor capacity tiers based on active assignments.
	const activeAssignments = core.assignments.filter((row) => row.status === 'assigned' || row.status === 'completed');
	const loadByMentor = new Map();
	for (const row of activeAssignments) {
		loadByMentor.set(row.mentor_id, (loadByMentor.get(row.mentor_id) || 0) + 1);
	}
	const mentorUsers = [...core.cohort.maps.users.values()]
		.filter((user) => user.role === Role.MENTOR && scope.facilityIds.includes(user.facility_id));
	const capacity = { zero: 0, under_capacity: 0, at_capacity: 0, over_capacity: 0 };
	for (const mentor of mentorUsers) {
		const load = loadByMentor.get(mentor.id) || 0;
		if (load === 0) capacity.zero += 1;
		else if (load < MENTOR_CAPACITY) capacity.under_capacity += 1;
		else if (load === MENTOR_CAPACITY) capacity.at_capacity += 1;
		else capacity.over_capacity += 1;
	}

	// Unassigned mentees: cohort mentees without an active assignment.
	const assignedMenteeIds = new Set(activeAssignments.map((row) => row.mentee_id));
	const unassignedMentees = core.cohort.menteeIds.filter((id) => !assignedMenteeIds.has(id)).length;

	return {
		session_completion_rate: sessionCompletionRate,
		avg_days_to_complete: core.avgDaysToComplete,
		facility_pass_rate: core.competencyPassRate,
		aggregate_knowledge_lift: core.avgKnowledgeLift,
		avg_osce_score: core.avgOsceScore,
		cohort_size: core.cohort.menteeIds.length,
		unassigned_mentees: unassignedMentees,
		mentor_capacity: capacity,
	};
}

async function getFacilityLiftTrends(filters, actor) {
	assertReportAccess(actor);
	const groupBy = ['cycle', 'thematic_area'].includes(filters.group_by) ? filters.group_by : 'cycle';
	const core = await computeOutcomeCore(filters, actor);
	const buckets = new Map();
	for (const row of core.assessments) {
		if (row.pre_test_score == null || row.post_test_score == null) continue;
		const key = groupBy === 'cycle' ? row.cycle_id : row.thematic_area_id;
		if (key == null) continue;
		if (!buckets.has(key)) buckets.set(key, { key, lifts: [], count: 0, osce: [], passed: 0, graded: 0 });
		const bucket = buckets.get(key);
		bucket.lifts.push(row.post_test_score - row.pre_test_score);
		if (row.practical_score != null) bucket.osce.push(row.practical_score);
		if (['finalized', 'reviewed'].includes(row.status)) {
			bucket.graded += 1;
			if (isCompetencyPassed(row)) bucket.passed += 1;
		}
		bucket.count += 1;
	}
	const items = [...buckets.values()].map((bucket) => ({
		group_by: groupBy,
		group_key: bucket.key,
		group_label: groupBy === 'cycle' ? cycleLabel(core.cohort.maps, bucket.key) : thematicLabel(core.cohort.maps, bucket.key),
		assessment_count: bucket.count,
		avg_knowledge_lift: mean(bucket.lifts),
		avg_osce_score: mean(bucket.osce),
		pass_cert_ready_rate: rate(bucket.passed, bucket.graded),
	}));
	return { group_by: groupBy, items };
}

async function getFacilityFunnel(filters, actor) {
	assertReportAccess(actor);
	return computeFunnel(filters, actor, { facilityMode: true });
}

async function getSessionAttendance(filters, actor) {
	assertReportAccess(actor);
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const encounters = await repo.findEncounters({
		facilityIds: scope.facilityIds,
		mentorId: filters.mentor_id,
		menteeIds: cohort.menteeIds,
		sessionFormat: filters.session_format,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
		cycleId: filters.cycle_id,
	});

	const MODES = ['in_person', 'virtual', 'hybrid'];
	const matrix = {};
	for (const mode of MODES) {
		matrix[mode] = { completed: 0, cancelled: 0, missed: 0, other: 0 };
	}
	const adherenceBuckets = new Map();
	for (const row of encounters) {
		const mode = MODES.includes(row.mode) ? row.mode : 'hybrid';
		const status = row.status;
		if (status === 'completed') matrix[mode].completed += 1;
		else if (status === 'cancelled') matrix[mode].cancelled += 1;
		else if (status === 'no_show' || status === 'terminated') matrix[mode].missed += 1;
		else matrix[mode].other += 1;

		const key = bucketKey(row.scheduled_at || row.created_at, filters.interval === 'quarter' ? 'quarter' : 'month');
		if (key) {
			if (!adherenceBuckets.has(key)) adherenceBuckets.set(key, { period: key, scheduled: 0, completed: 0, cancelled: 0, missed: 0 });
			const bucket = adherenceBuckets.get(key);
			if (status === 'scheduled' || status === 'in_progress' || status === 'completed' || status === 'no_show') bucket.scheduled += 1;
			if (status === 'completed') bucket.completed += 1;
			if (status === 'cancelled') bucket.cancelled += 1;
			if (status === 'no_show' || status === 'terminated') bucket.missed += 1;
		}
	}

	const totals = { completed: 0, cancelled: 0, missed: 0 };
	for (const mode of MODES) {
		totals.completed += matrix[mode].completed;
		totals.cancelled += matrix[mode].cancelled;
		totals.missed += matrix[mode].missed;
	}
	const adherence_over_time = [...adherenceBuckets.values()]
		.sort((a, b) => a.period.localeCompare(b.period))
		.map((bucket) => ({
			...bucket,
			adherence_rate: rate(bucket.completed, bucket.scheduled),
		}));

	return {
		session_format: filters.session_format || 'all',
		by_modality: matrix,
		totals,
		adherence_over_time,
	};
}

async function getSessionAttendanceLog(filters, actor) {
	assertReportAccess(actor);
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const encounters = await repo.findEncounters({
		facilityIds: scope.facilityIds,
		mentorId: filters.mentor_id,
		menteeIds: cohort.menteeIds,
		sessionFormat: filters.session_format,
		dateFrom: filters.date_from,
		dateTo: filters.date_to,
		cycleId: filters.cycle_id,
	});
	const { maps } = cohort;
	const rows = encounters
		.map((row) => ({
			id: row.id,
			date: row.scheduled_at || row.created_at,
			mentor_id: row.mentor_id,
			mentor_name: userName(maps, row.mentor_id),
			mentee_id: row.mentee_id,
			mentee_name: userName(maps, row.mentee_id),
			format: row.mode || null,
			status: row.status,
			duration_minutes: row.duration_minutes,
		}))
		.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
	return paginate(rows, filters.page, filters.limit);
}

async function getMentorPerformance(filters, actor) {
	assertReportAccess(actor);
	const scope = await buildScope(filters, actor);
	const cohort = await loadCohort(filters, actor, scope);
	const [encounters, assessments] = await Promise.all([
		repo.findEncounters({
			facilityIds: scope.facilityIds,
			menteeIds: cohort.menteeIds,
			sessionFormat: filters.session_format,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
			cycleId: filters.cycle_id,
		}),
		repo.findAssessments({
			facilityIds: scope.facilityIds,
			cycleId: filters.cycle_id,
			thematicAreaId: filters.thematic_area_id,
			menteeIds: cohort.menteeIds,
			mentorId: filters.mentor_id,
			dateFrom: filters.date_from,
			dateTo: filters.date_to,
		}),
	]);
	const { maps } = cohort;

	const byMentor = new Map();
	const ensure = (mentorId) => {
		if (!byMentor.has(mentorId)) {
			byMentor.set(mentorId, {
				mentor_id: mentorId,
				mentor_name: userName(maps, mentorId),
				sessions_total: 0,
				sessions_completed: 0,
				unlocks: [],
				osceReviews: [],
				overdue_actions: 0,
			});
		}
		return byMentor.get(mentorId);
	};

	for (const row of encounters) {
		if (filters.mentor_id && row.mentor_id !== filters.mentor_id) continue;
		const entry = ensure(row.mentor_id);
		if (row.status === 'draft' || row.status === 'cancelled') continue;
		entry.sessions_total += 1;
		if (row.status === 'completed') entry.sessions_completed += 1;
	}

	const latestByMentee = latestAssessmentByMentee(assessments);
	for (const assessment of assessments) {
		const entry = ensure(assessment.mentor_id);
		const unlockDays = daysBetween(assessment.pre_test_synced_at, assessment.post_test_synced_at);
		if (unlockDays != null) entry.unlocks.push(unlockDays);
		const reviewDays = daysBetween(assessment.post_test_synced_at, assessment.practical_assessed_at);
		if (reviewDays != null) entry.osceReviews.push(reviewDays);
	}
	// Overdue actions: mentees assigned to mentor whose latest assessment is stalled.
	const now = Date.now();
	for (const assessment of latestByMentee.values()) {
		if (filters.mentor_id && assessment.mentor_id !== filters.mentor_id) continue;
		if (assessmentCompleted(assessment) || isCompetencyPassed(assessment)) continue;
		const last = [assessment.post_test_synced_at, assessment.pre_test_synced_at, assessment.updated_at]
			.filter(Boolean)
			.map((value) => new Date(value).getTime())
			.sort((a, b) => b - a)[0];
		if (last && now - last > STALLED_DAYS * 86400000) {
			ensure(assessment.mentor_id).overdue_actions += 1;
		}
	}

	const rows = [...byMentor.values()].map((entry) => ({
		mentor_id: entry.mentor_id,
		mentor_name: entry.mentor_name,
		session_completion_rate: rate(entry.sessions_completed, entry.sessions_total),
		avg_days_to_unlock_post_exam: mean(entry.unlocks),
		avg_days_to_review_osce: mean(entry.osceReviews),
		overdue_action_count: entry.overdue_actions,
		sessions_total: entry.sessions_total,
		sessions_completed: entry.sessions_completed,
	}));
	const allowedSort = ['mentor_name', 'session_completion_rate', 'avg_days_to_unlock_post_exam', 'avg_days_to_review_osce', 'overdue_action_count'];
	return paginate(sortRows(rows, filters.sort, filters.order, allowedSort), filters.page, filters.limit);
}

async function getCompletionLedger(filters, actor) {
	assertReportAccess(actor);
	const { rows } = await buildMenteeOutcomeRows(filters, actor);
	const ledger = rows.map((row) => ({
		mentee_id: row.mentee_id,
		mentee_name: row.mentee_name,
		department_unit: null, // not stored in current schema
		mentor_id: row.mentor_id,
		mentor_name: row.mentor_name,
		cycle_id: row.cycle_id,
		cycle_name: row.cycle_name,
		thematic_area_id: row.thematic_area_id,
		thematic_area: row.thematic_area,
		final_status: row.status === 'Passed' ? 'passed' : row.status === 'Cert Ready' ? 'cert_ready' : row.status === 'Needs Remediation' ? 'needs_remediation' : 'incomplete',
		completion_date: row.completion_date,
	}));
	const allowedSort = ['mentee_name', 'mentor_name', 'cycle_name', 'thematic_area', 'final_status', 'completion_date'];
	return paginate(sortRows(ledger, filters.sort, filters.order, allowedSort), filters.page, filters.limit);
}

async function getDepartmentRollup(filters, actor) {
	assertReportAccess(actor);
	const { rows, menteeById } = await buildMenteeOutcomeRows(filters, actor);
	// department_unit is not stored; roll up by thematic area instead and say so.
	const grouping = filters.group_by === 'department_unit' ? 'thematic_area' : (filters.group_by || 'thematic_area');
	const buckets = new Map();
	for (const row of rows) {
		const mentee = menteeById.get(row.mentee_id);
		const key = grouping === 'thematic_area' ? row.thematic_area_id : (mentee ? mentee.facility_id : null);
		const label = grouping === 'thematic_area'
			? (row.thematic_area || 'Unassigned')
			: (row.facility_name || 'Unknown');
		if (!buckets.has(key)) {
			buckets.set(key, {
				group_key: key,
				group_label: label,
				mentee_count: 0,
				completed: 0,
				passed: 0,
				scores: [],
			});
		}
		const bucket = buckets.get(key);
		bucket.mentee_count += 1;
		if (row.status === 'Passed' || row.status === 'Cert Ready') bucket.completed += 1;
		if (row.status === 'Passed') bucket.passed += 1;
		if (row.composite_score != null) bucket.scores.push(row.composite_score);
	}
	const items = [...buckets.values()].map((bucket) => {
		const bands = { '0-49': 0, '50-69': 0, '70-84': 0, '85-100': 0 };
		for (const score of bucket.scores) {
			if (score < 50) bands['0-49'] += 1;
			else if (score < 70) bands['50-69'] += 1;
			else if (score < 85) bands['70-84'] += 1;
			else bands['85-100'] += 1;
		}
		return {
			group_by: grouping,
			group_key: bucket.group_key,
			group_label: bucket.group_label,
			mentee_count: bucket.mentee_count,
			pass_rate: rate(bucket.passed, bucket.mentee_count),
			completion_rate: rate(bucket.completed, bucket.mentee_count),
			score_bands: bands,
		};
	});
	return {
		group_by: grouping,
		notes: filters.group_by === 'department_unit' ? 'department_unit is not stored in the current schema; results are grouped by thematic_area.' : undefined,
		items,
	};
}

// ---------------------------------------------------------------------------
// CSV exports
// ---------------------------------------------------------------------------

function toCsv(rows, columns) {
	const escape = (value) => {
		if (value == null) return '';
		const text = String(value);
		return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	};
	const header = columns.map((column) => escape(column.label)).join(',');
	const body = rows.map((row) => columns.map((column) => escape(column.value(row))).join(','));
	return [header, ...body].join('\n');
}

const ADMIN_EXPORTS = {
	learning_outcomes: {
		columns: [
			{ label: 'group_by', value: (r) => r.group_by },
			{ label: 'group_key', value: (r) => r.group_key },
			{ label: 'group_label', value: (r) => r.group_label },
			{ label: 'assessment_count', value: (r) => r.assessment_count },
			{ label: 'avg_pre_score', value: (r) => r.avg_pre_score },
			{ label: 'avg_post_score', value: (r) => r.avg_post_score },
			{ label: 'avg_knowledge_lift', value: (r) => r.avg_knowledge_lift },
		],
		build: async (filters, actor) => (await getAdminLearningOutcomes({ ...filters, group_by: filters.group_by || 'thematic_area' }, actor)).items,
	},
	funnel: {
		columns: [
			{ label: 'stage', value: (r) => r.stage },
			{ label: 'count', value: (r) => r.count },
			{ label: 'avg_days_from_previous', value: (r) => r.avg_days_from_previous },
		],
		build: async (filters, actor) => (await getAdminFunnel(filters, actor)).funnel,
	},
	assessment_failures: {
		columns: [
			{ label: 'question_id', value: (r) => r.question_id },
			{ label: 'question_text', value: (r) => r.question_text },
			{ label: 'exam_id', value: (r) => r.exam_id },
			{ label: 'thematic_area_id', value: (r) => r.thematic_area_id },
			{ label: 'attempt_count', value: (r) => r.attempt_count },
			{ label: 'wrong_count', value: (r) => r.wrong_count },
			{ label: 'wrong_answer_rate', value: (r) => r.wrong_answer_rate },
		],
		build: async (filters, actor) => (await getAssessmentFailures(filters, actor)).items,
	},
	osce_failures: {
		columns: [
			{ label: 'checklist_item_id', value: (r) => r.checklist_item_id },
			{ label: 'item_text', value: (r) => r.item_text },
			{ label: 'is_critical', value: (r) => r.is_critical },
			{ label: 'procedure', value: (r) => r.procedure },
			{ label: 'fail_count', value: (r) => r.fail_count },
			{ label: 'evaluation_count', value: (r) => r.evaluation_count },
			{ label: 'fail_rate', value: (r) => r.fail_rate },
		],
		build: async (filters, actor) => (await getOsceFailures(filters, actor)).items,
	},
	facility_comparison: {
		columns: [
			{ label: 'facility_id', value: (r) => r.facility_id },
			{ label: 'facility_name', value: (r) => r.facility_name },
			{ label: 'mentee_count', value: (r) => r.mentee_count },
			{ label: 'completion_rate', value: (r) => r.completion_rate },
			{ label: 'avg_knowledge_lift', value: (r) => r.avg_knowledge_lift },
			{ label: 'avg_osce_score', value: (r) => r.avg_osce_score },
			{ label: 'pass_cert_rate', value: (r) => r.pass_cert_rate },
			{ label: 'overdue_stalled_rate', value: (r) => r.overdue_stalled_rate },
		],
		build: async (filters, actor) => {
			const result = await getFacilityComparison({ ...filters, page: 1, limit: 10000 }, actor);
			return result.items;
		},
	},
	certification_ledger: {
		columns: [
			{ label: 'mentee_name', value: (r) => r.mentee_name },
			{ label: 'license_registration_id', value: (r) => r.license_registration_id },
			{ label: 'facility_name', value: (r) => r.facility_name },
			{ label: 'thematic_area', value: (r) => r.thematic_area },
			{ label: 'theory_score', value: (r) => r.theory_score },
			{ label: 'practical_score', value: (r) => r.practical_score },
			{ label: 'composite_score', value: (r) => r.composite_score },
			{ label: 'completion_date', value: (r) => r.completion_date },
			{ label: 'status', value: (r) => r.status },
			{ label: 'cert_or_cpd_status', value: (r) => r.cert_or_cpd_status },
		],
		build: async (filters, actor) => {
			const result = await getCertificationLedger({ ...filters, page: 1, limit: 10000 }, actor);
			return result.items;
		},
	},
};

const FACILITY_EXPORTS = {
	lift_trends: {
		columns: [
			{ label: 'group_by', value: (r) => r.group_by },
			{ label: 'group_key', value: (r) => r.group_key },
			{ label: 'group_label', value: (r) => r.group_label },
			{ label: 'assessment_count', value: (r) => r.assessment_count },
			{ label: 'avg_knowledge_lift', value: (r) => r.avg_knowledge_lift },
			{ label: 'avg_osce_score', value: (r) => r.avg_osce_score },
			{ label: 'pass_cert_ready_rate', value: (r) => r.pass_cert_ready_rate },
		],
		build: async (filters, actor) => (await getFacilityLiftTrends({ ...filters, group_by: filters.group_by || 'cycle' }, actor)).items,
	},
	funnel: {
		columns: [
			{ label: 'stage', value: (r) => r.stage },
			{ label: 'count', value: (r) => r.count },
			{ label: 'avg_days_from_previous', value: (r) => r.avg_days_from_previous },
		],
		build: async (filters, actor) => (await getFacilityFunnel(filters, actor)).funnel,
	},
	session_attendance: {
		columns: [
			{ label: 'mode', value: (r) => r.mode },
			{ label: 'completed', value: (r) => r.completed },
			{ label: 'cancelled', value: (r) => r.cancelled },
			{ label: 'missed', value: (r) => r.missed },
		],
		build: async (filters, actor) => {
			const result = await getSessionAttendance(filters, actor);
			return ['in_person', 'virtual', 'hybrid'].map((mode) => ({ mode, ...result.by_modality[mode] }));
		},
	},
	session_attendance_log: {
		columns: [
			{ label: 'id', value: (r) => r.id },
			{ label: 'date', value: (r) => r.date },
			{ label: 'mentor_name', value: (r) => r.mentor_name },
			{ label: 'mentee_name', value: (r) => r.mentee_name },
			{ label: 'format', value: (r) => r.format },
			{ label: 'status', value: (r) => r.status },
			{ label: 'duration_minutes', value: (r) => r.duration_minutes },
		],
		build: async (filters, actor) => {
			const result = await getSessionAttendanceLog({ ...filters, page: 1, limit: 10000 }, actor);
			return result.items;
		},
	},
	mentor_performance: {
		columns: [
			{ label: 'mentor_id', value: (r) => r.mentor_id },
			{ label: 'mentor_name', value: (r) => r.mentor_name },
			{ label: 'session_completion_rate', value: (r) => r.session_completion_rate },
			{ label: 'avg_days_to_unlock_post_exam', value: (r) => r.avg_days_to_unlock_post_exam },
			{ label: 'avg_days_to_review_osce', value: (r) => r.avg_days_to_review_osce },
			{ label: 'overdue_action_count', value: (r) => r.overdue_action_count },
		],
		build: async (filters, actor) => {
			const result = await getMentorPerformance({ ...filters, page: 1, limit: 10000 }, actor);
			return result.items;
		},
	},
	completion_ledger: {
		columns: [
			{ label: 'mentee_name', value: (r) => r.mentee_name },
			{ label: 'department_unit', value: (r) => r.department_unit },
			{ label: 'mentor_name', value: (r) => r.mentor_name },
			{ label: 'cycle_name', value: (r) => r.cycle_name },
			{ label: 'thematic_area', value: (r) => r.thematic_area },
			{ label: 'final_status', value: (r) => r.final_status },
			{ label: 'completion_date', value: (r) => r.completion_date },
		],
		build: async (filters, actor) => {
			const result = await getCompletionLedger({ ...filters, page: 1, limit: 10000 }, actor);
			return result.items;
		},
	},
	department_rollup: {
		columns: [
			{ label: 'group_by', value: (r) => r.group_by },
			{ label: 'group_key', value: (r) => r.group_key },
			{ label: 'group_label', value: (r) => r.group_label },
			{ label: 'mentee_count', value: (r) => r.mentee_count },
			{ label: 'pass_rate', value: (r) => r.pass_rate },
			{ label: 'completion_rate', value: (r) => r.completion_rate },
		],
		build: async (filters, actor) => (await getDepartmentRollup(filters, actor)).items,
	},
};

async function exportAdminCsv(filters, actor) {
	assertReportAccess(actor);
	const definition = ADMIN_EXPORTS[filters.type] || ADMIN_EXPORTS.certification_ledger;
	const rows = await definition.build(filters, actor);
	return { filename: `admin-${filters.type || 'certification_ledger'}.csv`, csv: toCsv(rows, definition.columns) };
}

async function exportFacilityCsv(filters, actor) {
	assertReportAccess(actor);
	const definition = FACILITY_EXPORTS[filters.type] || FACILITY_EXPORTS.completion_ledger;
	const rows = await definition.build(filters, actor);
	return { filename: `facility-${filters.type || 'completion_ledger'}.csv`, csv: toCsv(rows, definition.columns) };
}

module.exports = {
	// admin
	getAdminOutcomeSummary,
	getAdminLearningOutcomes,
	getTrends,
	getTheoryVsPractical,
	getAdminFunnel,
	getAssessmentFailures,
	getOsceFailures,
	getFacilityComparison,
	getCertificationLedger,
	exportAdminCsv,
	// facility
	getFacilityOutcomeSummary,
	getFacilityLiftTrends,
	getFacilityFunnel,
	getSessionAttendance,
	getSessionAttendanceLog,
	getMentorPerformance,
	getCompletionLedger,
	getDepartmentRollup,
	exportFacilityCsv,
};
