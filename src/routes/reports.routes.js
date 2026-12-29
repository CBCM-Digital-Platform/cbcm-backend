// src/routes/reports.routes.js
const express = require('express');
const { validationResult } = require('express-validator');
const controller = require('../controllers/reports.controller');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const requireRole = require('../middlewares/auth/require-role.middleware');
const { SYSTEM_ADMIN_ROLES, FACILITY_ADMIN_ROLES } = require('../constants/roles.constants');
const { commonReportFilters, adminExportValidation, facilityExportValidation } = require('../validators/reports.validator');

const router = express.Router();

function validateRequest(req, res, next) {
	const errors = validationResult(req);
	if (!errors.isEmpty()) {
		return res.status(400).json({
			success: false,
			error: {
				code: 'VALIDATION_ERROR',
				message: 'Request validation failed.',
				details: errors.array().map((error) => error.msg),
			},
		});
	}
	return next();
}

router.use(authenticate);

// swagger-jsdoc only reads literal comments, so doc blocks are written out
// in full below. Shared parameters live in components.parameters.

// ---------------------------------------------------------------------------
// SUPER ADMIN REPORTS
// ---------------------------------------------------------------------------

/**
 * @openapi
 * /api/v1/reports/admin/outcome-summary:
 *   get:
 *     summary: Admin outcome summary strip
 *     description: Aggregated outcome metrics across all facilities. Returns null averages and zero counts when the filtered window has no completed data.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Outcome summary
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     avg_knowledge_lift: { type: number, nullable: true }
 *                     avg_osce_score: { type: number, nullable: true }
 *                     competency_pass_rate: { type: number }
 *                     avg_days_to_complete: { type: number, nullable: true }
 *                     cohort_size: { type: integer }
 *                     assessment_count: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/outcome-summary', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminOutcomeSummary);

/**
 * @openapi
 * /api/v1/reports/admin/learning-outcomes:
 *   get:
 *     summary: Learning outcomes grouped by dimension
 *     description: Mean pre-exam vs post-exam scores and knowledge lift grouped by thematic_area, region, or cycle.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportGroupByOutcomes'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Grouped learning outcomes
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     group_by: { type: string }
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           group_by: { type: string }
 *                           group_key: {}
 *                           group_label: { type: string, nullable: true }
 *                           assessment_count: { type: integer }
 *                           avg_pre_score: { type: number, nullable: true }
 *                           avg_post_score: { type: number, nullable: true }
 *                           avg_knowledge_lift: { type: number, nullable: true }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/learning-outcomes', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminLearningOutcomes);

/**
 * @openapi
 * /api/v1/reports/admin/trends:
 *   get:
 *     summary: Period-over-period trend series
 *     description: Monthly or quarterly pass rate and completion rate series built from exam results and assessment finalization.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportInterval'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Trend series
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     interval: { type: string }
 *                     series:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           period: { type: string }
 *                           interval: { type: string }
 *                           submissions: { type: integer }
 *                           pass_rate: { type: number }
 *                           assessments_created: { type: integer }
 *                           assessments_completed: { type: integer }
 *                           completion_rate: { type: number }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/trends', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminTrends);

/**
 * @openapi
 * /api/v1/reports/admin/theory-vs-practical:
 *   get:
 *     summary: Theory vs practical (OSCE) score gap
 *     description: Mean theory score vs mean OSCE/practical score and their gap across the filtered scope.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Theory vs practical comparison
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     avg_theory_score: { type: number, nullable: true }
 *                     avg_practical_score: { type: number, nullable: true }
 *                     theory_practical_gap: { type: number, nullable: true }
 *                     theory_assessment_count: { type: integer }
 *                     practical_assessment_count: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/theory-vs-practical', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminTheoryVsPractical);

/**
 * @openapi
 * /api/v1/reports/admin/funnel:
 *   get:
 *     summary: Cohort funnel and stage timing
 *     description: 'Stage counts and average days per stage: Enrolled -> Pre-Exam Done -> All Modules Done -> Post-Exam Done -> OSCE Evaluated -> Certified.'
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Cohort funnel
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     funnel:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           stage: { type: string }
 *                           count: { type: integer }
 *                           avg_days_from_previous: { type: number, nullable: true }
 *                     cohort_size: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/funnel', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminFunnel);

/**
 * @openapi
 * /api/v1/reports/admin/assessment-failures:
 *   get:
 *     summary: Most-missed theoretical exam questions
 *     description: Theory questions ranked by wrong-answer rate with attempt counts. Requires answered exam submissions in scope.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Most-missed questions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           question_id: { type: integer }
 *                           question_text: { type: string }
 *                           exam_id: { type: integer }
 *                           thematic_area_id: { type: integer, nullable: true }
 *                           attempt_count: { type: integer }
 *                           wrong_count: { type: integer }
 *                           wrong_answer_rate: { type: number }
 *                     total: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/assessment-failures', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminAssessmentFailures);

/**
 * @openapi
 * /api/v1/reports/admin/osce-failures:
 *   get:
 *     summary: Top OSCE critical-step failures
 *     description: Practical checklist items ranked by fail count and fail rate. Critical items only unless critical_only=false.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportCriticalOnly'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Top OSCE failures
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           checklist_item_id: { type: integer }
 *                           item_text: { type: string }
 *                           is_critical: { type: boolean }
 *                           procedure: { type: string, nullable: true }
 *                           practical_checklist_id: { type: integer, nullable: true }
 *                           fail_count: { type: integer }
 *                           evaluation_count: { type: integer }
 *                           fail_rate: { type: number }
 *                     total: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/osce-failures', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminOsceFailures);

/**
 * @openapi
 * /api/v1/reports/admin/facility-comparison:
 *   get:
 *     summary: Facility comparison matrix (outcomes only)
 *     description: Per-facility completion, lift, OSCE, pass/cert rates, stalled rate and variance vs the organization benchmark. Paginated and sortable.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportPage'
 *       - $ref: '#/components/parameters/ReportLimit'
 *       - $ref: '#/components/parameters/ReportSort'
 *       - $ref: '#/components/parameters/ReportOrder'
 *     responses:
 *       200:
 *         description: Facility comparison rows with pagination meta
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       facility_id: { type: integer }
 *                       facility_name: { type: string }
 *                       mentee_count: { type: integer }
 *                       completion_rate: { type: number }
 *                       avg_knowledge_lift: { type: number, nullable: true }
 *                       avg_osce_score: { type: number, nullable: true }
 *                       pass_cert_rate: { type: number }
 *                       overdue_stalled_rate: { type: number }
 *                       stalled_mentee_count: { type: integer }
 *                       avg_days_waiting_stalled: { type: number, nullable: true }
 *                       variance_vs_benchmark: { type: object }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/facility-comparison', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminFacilityComparison);

/**
 * @openapi
 * /api/v1/reports/admin/certification-ledger:
 *   get:
 *     summary: Certification, remediation and audit ledger
 *     description: Paginated, searchable per-mentee outcome table. license_registration_id is returned as null because it is not stored in the current schema.
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportPage'
 *       - $ref: '#/components/parameters/ReportLimit'
 *       - $ref: '#/components/parameters/ReportSort'
 *       - $ref: '#/components/parameters/ReportOrder'
 *     responses:
 *       200:
 *         description: Certification ledger rows with pagination meta
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       mentee_id: { type: integer }
 *                       mentee_name: { type: string, nullable: true }
 *                       license_registration_id: { type: string, nullable: true }
 *                       facility_name: { type: string, nullable: true }
 *                       thematic_area: { type: string, nullable: true }
 *                       theory_score: { type: number, nullable: true }
 *                       practical_score: { type: number, nullable: true }
 *                       composite_score: { type: number, nullable: true }
 *                       completion_date: { type: string, format: date-time, nullable: true }
 *                       status: { type: string, enum: [Passed, Cert Ready, Needs Remediation, Incomplete] }
 *                       cert_or_cpd_status: { type: string }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/certification-ledger', commonReportFilters, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminCertificationLedger);

/**
 * @openapi
 * /api/v1/reports/admin/export:
 *   get:
 *     summary: Export an admin report as CSV
 *     description: 'Filtered CSV export. type selects the dataset: learning_outcomes, funnel, assessment_failures, osce_failures, facility_comparison, certification_ledger.'
 *     tags: [Admin Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportExportTypeAdmin'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportRegion'
 *       - $ref: '#/components/parameters/ReportZoneOrSubcity'
 *       - $ref: '#/components/parameters/ReportWoreda'
 *       - $ref: '#/components/parameters/ReportFacilityId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportCadre'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: CSV file download
 *         content:
 *           text/csv:
 *             schema: { type: string }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/admin/export', adminExportValidation, validateRequest, requireRole(SYSTEM_ADMIN_ROLES), controller.adminExport);

// ---------------------------------------------------------------------------
// FACILITY ADMIN REPORTS (own facility only - facility_id param is ignored)
// ---------------------------------------------------------------------------

/**
 * @openapi
 * /api/v1/reports/facility/outcome-summary:
 *   get:
 *     summary: Facility outcome summary strip
 *     description: Facility-scoped session completion rate, average days to complete, pass rate, aggregate knowledge lift, mentor capacity tiers and unassigned mentee count. Scoped to the facility_admin's token facility.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Facility outcome summary
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     session_completion_rate: { type: number }
 *                     avg_days_to_complete: { type: number, nullable: true }
 *                     facility_pass_rate: { type: number }
 *                     aggregate_knowledge_lift: { type: number, nullable: true }
 *                     avg_osce_score: { type: number, nullable: true }
 *                     cohort_size: { type: integer }
 *                     unassigned_mentees: { type: integer }
 *                     mentor_capacity:
 *                       type: object
 *                       properties:
 *                         zero: { type: integer }
 *                         under_capacity: { type: integer }
 *                         at_capacity: { type: integer }
 *                         over_capacity: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/outcome-summary', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityOutcomeSummary);

/**
 * @openapi
 * /api/v1/reports/facility/lift-trends:
 *   get:
 *     summary: Aggregate lift and cycle trends
 *     description: Mean pre->post lift, mean OSCE score and pass/cert-ready rate grouped by cycle or thematic_area.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportGroupByLift'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Grouped lift trends
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     group_by: { type: string }
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           group_by: { type: string }
 *                           group_key: {}
 *                           group_label: { type: string, nullable: true }
 *                           assessment_count: { type: integer }
 *                           avg_knowledge_lift: { type: number, nullable: true }
 *                           avg_osce_score: { type: number, nullable: true }
 *                           pass_cert_ready_rate: { type: number }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/lift-trends', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityLiftTrends);

/**
 * @openapi
 * /api/v1/reports/facility/trends:
 *   get:
 *     summary: Cycle-over-cycle / period-over-period trends
 *     description: Monthly or quarterly pass rate and completion rate series for the facility.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportInterval'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Trend series
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     interval: { type: string }
 *                     series:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           period: { type: string }
 *                           interval: { type: string }
 *                           submissions: { type: integer }
 *                           pass_rate: { type: number }
 *                           assessments_created: { type: integer }
 *                           assessments_completed: { type: integer }
 *                           completion_rate: { type: number }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/trends', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityTrends);

/**
 * @openapi
 * /api/v1/reports/facility/funnel:
 *   get:
 *     summary: Stage bottlenecks and timing
 *     description: 'Stage counts + average days per stage: Paired -> Pre-Exam Done -> Modules Complete -> Post-Exam Done -> OSCE Evaluated -> Cert-Ready, plus stalled/overdue mentee counts.'
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Facility cohort funnel
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     funnel:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           stage: { type: string }
 *                           count: { type: integer }
 *                           avg_days_from_previous: { type: number, nullable: true }
 *                     cohort_size: { type: integer }
 *                     stalled_mentee_count: { type: integer }
 *                     avg_days_waiting_stalled: { type: number, nullable: true }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/funnel', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityFunnel);

/**
 * @openapi
 * /api/v1/reports/facility/session-attendance:
 *   get:
 *     summary: Session attendance and modality
 *     description: Aggregated Completed/Canceled/Missed counts split by in-person vs virtual (hybrid included) plus adherence over time. No clinical notes or checklist content is exposed.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportInterval'
 *     responses:
 *       200:
 *         description: Session attendance aggregates
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     session_format: { type: string }
 *                     by_modality:
 *                       type: object
 *                       additionalProperties:
 *                         type: object
 *                         properties:
 *                           completed: { type: integer }
 *                           cancelled: { type: integer }
 *                           missed: { type: integer }
 *                           other: { type: integer }
 *                     totals:
 *                       type: object
 *                       properties:
 *                         completed: { type: integer }
 *                         cancelled: { type: integer }
 *                         missed: { type: integer }
 *                     adherence_over_time:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           period: { type: string }
 *                           scheduled: { type: integer }
 *                           completed: { type: integer }
 *                           cancelled: { type: integer }
 *                           missed: { type: integer }
 *                           adherence_rate: { type: number }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/session-attendance', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilitySessionAttendance);

/**
 * @openapi
 * /api/v1/reports/facility/session-attendance-log:
 *   get:
 *     summary: Session attendance metadata log
 *     description: Paginated session metadata (date, mentor, mentee, format, status). Excludes clinical notes, session goals and checklist responses.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportPage'
 *       - $ref: '#/components/parameters/ReportLimit'
 *       - $ref: '#/components/parameters/ReportSort'
 *       - $ref: '#/components/parameters/ReportOrder'
 *     responses:
 *       200:
 *         description: Paginated session attendance log
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: integer }
 *                       date: { type: string, format: date-time, nullable: true }
 *                       mentor_id: { type: integer, nullable: true }
 *                       mentor_name: { type: string, nullable: true }
 *                       mentee_id: { type: integer, nullable: true }
 *                       mentee_name: { type: string, nullable: true }
 *                       format: { type: string, nullable: true }
 *                       status: { type: string, nullable: true }
 *                       duration_minutes: { type: integer, nullable: true }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/session-attendance-log', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilitySessionAttendanceLog);

/**
 * @openapi
 * /api/v1/reports/facility/mentor-performance:
 *   get:
 *     summary: Mentor execution and turnaround
 *     description: Per-mentor session completion rate, average days to unlock the post-exam, average days to review OSCE and overdue action count. Paginated and sortable.
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportPage'
 *       - $ref: '#/components/parameters/ReportLimit'
 *       - $ref: '#/components/parameters/ReportSort'
 *       - $ref: '#/components/parameters/ReportOrder'
 *     responses:
 *       200:
 *         description: Mentor performance rows with pagination meta
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       mentor_id: { type: integer, nullable: true }
 *                       mentor_name: { type: string, nullable: true }
 *                       session_completion_rate: { type: number }
 *                       avg_days_to_unlock_post_exam: { type: number, nullable: true }
 *                       avg_days_to_review_osce: { type: number, nullable: true }
 *                       overdue_action_count: { type: integer }
 *                       sessions_total: { type: integer }
 *                       sessions_completed: { type: integer }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/mentor-performance', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityMentorPerformance);

/**
 * @openapi
 * /api/v1/reports/facility/completion-ledger:
 *   get:
 *     summary: Completion / remediation ledger
 *     description: Paginated per-mentee outcome table with mentor, cycle, thematic area, final status and completion date. department_unit is returned as null (not stored).
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *       - $ref: '#/components/parameters/ReportPage'
 *       - $ref: '#/components/parameters/ReportLimit'
 *       - $ref: '#/components/parameters/ReportSort'
 *       - $ref: '#/components/parameters/ReportOrder'
 *     responses:
 *       200:
 *         description: Completion ledger rows with pagination meta
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       mentee_id: { type: integer }
 *                       mentee_name: { type: string, nullable: true }
 *                       department_unit: { type: string, nullable: true }
 *                       mentor_id: { type: integer, nullable: true }
 *                       mentor_name: { type: string, nullable: true }
 *                       cycle_id: { type: integer, nullable: true }
 *                       cycle_name: { type: string, nullable: true }
 *                       thematic_area_id: { type: integer, nullable: true }
 *                       thematic_area: { type: string, nullable: true }
 *                       final_status: { type: string, enum: [passed, cert_ready, needs_remediation, incomplete] }
 *                       completion_date: { type: string, format: date-time, nullable: true }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/completion-ledger', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityCompletionLedger);

/**
 * @openapi
 * /api/v1/reports/facility/department-rollup:
 *   get:
 *     summary: Department / unit rollup
 *     description: Aggregate pass rate, completion rate and score-band counts. department_unit is not stored in the schema, so grouping falls back to thematic_area (documented in the response notes field).
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportGroupByRollup'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: Department/unit rollup
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     group_by: { type: string }
 *                     notes: { type: string }
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           group_by: { type: string }
 *                           group_key: {}
 *                           group_label: { type: string, nullable: true }
 *                           mentee_count: { type: integer }
 *                           pass_rate: { type: number }
 *                           completion_rate: { type: number }
 *                           score_bands:
 *                             type: object
 *                             properties:
 *                               '0-49': { type: integer }
 *                               '50-69': { type: integer }
 *                               '70-84': { type: integer }
 *                               '85-100': { type: integer }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/department-rollup', commonReportFilters, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityDepartmentRollup);

/**
 * @openapi
 * /api/v1/reports/facility/export:
 *   get:
 *     summary: Export a facility report as CSV
 *     description: 'Filtered CSV export scoped to the facility admin''s own facility. type selects the dataset: lift_trends, funnel, session_attendance, session_attendance_log, mentor_performance, completion_ledger, department_rollup.'
 *     tags: [Facility Reports]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/ReportExportTypeFacility'
 *       - $ref: '#/components/parameters/ReportDateFrom'
 *       - $ref: '#/components/parameters/ReportDateTo'
 *       - $ref: '#/components/parameters/ReportCycleId'
 *       - $ref: '#/components/parameters/ReportThematicAreaId'
 *       - $ref: '#/components/parameters/ReportMentorId'
 *       - $ref: '#/components/parameters/ReportDepartmentUnit'
 *       - $ref: '#/components/parameters/ReportSessionFormat'
 *       - $ref: '#/components/parameters/ReportSearch'
 *     responses:
 *       200:
 *         description: CSV file download
 *         content:
 *           text/csv:
 *             schema: { type: string }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/facility/export', facilityExportValidation, validateRequest, requireRole(FACILITY_ADMIN_ROLES), controller.facilityExport);

module.exports = router;
