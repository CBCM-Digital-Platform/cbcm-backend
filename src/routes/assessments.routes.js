// src/routes/assessments.routes.js
const express = require('express');
const { validationResult } = require('express-validator');
const controller = require('../controllers/assessments.controller');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const {
	createAssessmentValidation,
	updateAssessmentValidation,
	assessmentIdValidation,
	setPreTestScoresValidation,
	setPostTestScoreValidation,
	setChecklistItemsValidation,
	addEvidenceValidation,
	reviewAssessmentValidation,
	listAssessmentsValidation,
	setPracticalResultValidation,
	practicalChecklistQueryValidation,
	practicalEvaluationValidation,
	practicalResultIdValidation,
} = require('../validators/assessments.validator');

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

/**
 * @openapi
 * /api/v1/assessments:
 *   get:
 *     summary: List assessments
 *     description: Lists assessments with authorized filters and pagination. Mentors see their mentees' assessments; Mentees see their own; Facility Admins see their facility's assessments.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *       - in: query
 *         name: mentee_id
 *         schema: { type: integer }
 *       - in: query
 *         name: mentor_id
 *         schema: { type: integer }
 *       - in: query
 *         name: facility_id
 *         schema: { type: integer }
 *       - in: query
 *         name: cycle_id
 *         schema: { type: integer }
 *       - in: query
 *         name: thematic_area_id
 *         schema: { type: integer }
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [draft, in_review, finalized, reviewed] }
 *     responses:
 *       200:
 *         description: Paginated assessments
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                 meta:
 *                   type: object
 *       400:
 *         description: Invalid filters
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 */
router.get('/', listAssessmentsValidation, validateRequest, controller.list);

/**
 * @openapi
 * /api/v1/assessments/{id}:
 *   get:
 *     summary: Get an assessment
 *     description: Retrieves a specific assessment by ID with pre-test scores, checklist items (each tagged with module_id, module_title, procedure, and practical_checklist_id/version, plus a practical_checklist_groups array grouping items by module/procedure/checklist), per-module practical results (practical_results, one entry per evaluated module/procedure scope), and evidence.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Assessment details
 *       400:
 *         description: Invalid assessment ID
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.get('/:id', assessmentIdValidation, validateRequest, controller.getById);

/**
 * @openapi
 * /api/v1/assessments:
 *   post:
 *     summary: Create an assessment
 *     description: Creates a new draft assessment for a mentee-mentor pair. Requires an active assignment.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - mentee_id
 *               - mentor_id
 *               - facility_id
 *               - cycle_id
 *             properties:
 *               mentee_id:
 *                 type: integer
 *               mentor_id:
 *                 type: integer
 *               facility_id:
 *                 type: integer
 *               cycle_id:
 *                 type: integer
 *               thematic_area_id:
 *                 type: integer
 *               prerequisites_met:
 *                 type: boolean
 *     responses:
 *       201:
 *         description: Assessment created
 *       400:
 *         description: Validation error or business rule violation
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Related entity not found
 */
router.post('/', createAssessmentValidation, validateRequest, controller.create);

/**
 * @openapi
 * /api/v1/assessments/{id}:
 *   patch:
 *     summary: Update an assessment
 *     description: Updates draft or in-review assessment fields (feedback, prerequisites_met).
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               feedback:
 *                 type: string
 *               prerequisites_met:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Assessment updated
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.patch('/:id', updateAssessmentValidation, validateRequest, controller.update);

/**
 * @openapi
 * /api/v1/assessments/{id}:
 *   delete:
 *     summary: Delete a draft assessment
 *     description: Permanently deletes a draft assessment and all of its child records (pre-test scores, checklist items, evidence, per-module practical results). Only draft assessments can be deleted — finalized or reviewed assessments are certificate-eligibility history. Allowed for the assigned mentor, facility admins in scope, and system admins.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Assessment deleted
 *       400:
 *         description: Invalid assessment ID
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 *       409:
 *         description: Assessment is not a draft (ASSESSMENT_NOT_DELETABLE)
 */
router.delete('/:id', assessmentIdValidation, validateRequest, controller.deleteAssessment);

/**
 * @openapi
 * /api/v1/assessments/{id}/finalize:
 *   post:
 *     summary: Finalize an assessment
 *     description: Finalizes a draft or in-review assessment once every required component is complete — required checklist scores, prerequisites, a recorded post-test score, module-scoped practical completion (or a legacy practical result), and the applicable active passing rule. On success the assessment is finalized and certificate eligibility/issuance is attempted best-effort; a certificate failure is reported in certificate_issuance without failing finalization, and admins can retry via POST /api/v1/certificates.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Assessment finalized
 *       400:
 *         description: Invalid status transition or incomplete assessment
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 *       422:
 *         description: No active passing rule configured for the assessment scope
 */
router.post('/:id/finalize', assessmentIdValidation, validateRequest, controller.finalize);

/**
 * @openapi
 * /api/v1/assessments/{id}/review:
 *   post:
 *     summary: Review an assessment
 *     description: Reviews a finalized assessment. Admins only.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               feedback:
 *                 type: string
 *               aggregate_score:
 *                 type: number
 *     responses:
 *       200:
 *         description: Assessment reviewed
 *       400:
 *         description: Invalid status transition
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.post('/:id/review', reviewAssessmentValidation, validateRequest, controller.review);

/**
 * @openapi
 * /api/v1/assessments/{id}/pre-test-scores:
 *   post:
 *     summary: Set pre-test rubric scores (manual fallback)
 *     description: Sets or updates manually recorded pre-test rubric scores. Moves assessment to in_review status.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - pre_test_scores
 *             properties:
 *               pre_test_scores:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     criterion:
 *                       type: string
 *                     score:
 *                       type: number
 *     responses:
 *       200:
 *         description: Pre-test scores set
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.post('/:id/pre-test-scores', setPreTestScoresValidation, validateRequest, controller.setPreTestScores);

/**
 * @openapi
 * /api/v1/assessments/{id}/post-test-score:
 *   post:
 *     summary: Set post-test score (manual fallback)
 *     description: Sets or updates the post-test score manually. post_test_score is evaluated against the active passing rule's post_test_threshold.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               post_test_score:
 *                 type: number
 *                 minimum: 0
 *                 maximum: 100
 *     responses:
 *       200:
 *         description: Post-test score set
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.post('/:id/post-test-score', setPostTestScoreValidation, validateRequest, controller.setPostTestScore);

/**
 * @openapi
 * /api/v1/assessments/{id}/checklist-items:
 *   post:
 *     summary: Set assessment checklist items
 *     description: Sets or updates checklist items for an assessment.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - checklist_items
 *             properties:
 *               checklist_items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     item:
 *                       type: string
 *                     checked:
 *                       type: boolean
 *     responses:
 *       200:
 *         description: Checklist items set
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.post('/:id/checklist-items', setChecklistItemsValidation, validateRequest, controller.setChecklistItems);

/**
 * @openapi
 * /api/v1/assessments/{id}/evidence:
 *   post:
 *     summary: Add evidence to an assessment
 *     description: Adds evidence (file reference) to an assessment.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - title
 *               - file_id
 *             properties:
 *               title:
 *                 type: string
 *               file_id:
 *                 type: integer
 *     responses:
 *       201:
 *         description: Evidence added
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.post('/:id/evidence', addEvidenceValidation, validateRequest, controller.addEvidence);

/**
 * @openapi
 * /api/v1/assessments/{id}/practical-result:
 *   post:
 *     summary: Set practical assessment result
 *     description: The assigned mentor records the practical assessment result (1-5 scale) for an assessment. Legacy endpoint only — it writes the single assessment-level practical fields and is rejected with 409 MODULE_SCOPED_PRACTICAL once the assessment has per-module practical results or the mentee has module assignments in scope; use POST /{id}/practical-evaluation for module-scoped practical exams.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - practical_score
 *             properties:
 *               practical_score:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 5
 *               assessment_date:
 *                 type: string
 *                 format: date
 *               practical_feedback:
 *                 type: string
 *     responses:
 *       200:
 *         description: Practical result set
 *       400:
 *         description: Invalid status or validation error
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 *       409:
 *         description: Assessment uses per-module practical evaluations (MODULE_SCOPED_PRACTICAL)
 */
router.post('/:id/practical-result', setPracticalResultValidation, validateRequest, controller.setPracticalResult);

/**
 * @openapi
 * /api/v1/assessments/{id}/practical-checklist:
 *   get:
 *     summary: Get applicable practical checklists
 *     description: Returns the published practical checklist templates applicable to the assessment's thematic area (latest version per module + procedure). Optionally filter by procedure name or module_id. Each checklist includes its module_id and items. The response also exposes rating_options — the five mentor ratings (EXCELLENT=5, VERY_GOOD=4, GOOD=3, SATISFACTORY=2, POOR=1) that must be submitted per item. Assigned mentors, facility admins in scope, and system admins may view.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *       - in: query
 *         name: procedure
 *         schema: { type: string }
 *       - in: query
 *         name: module_id
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Applicable published practical checklists
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.get('/:id/practical-checklist', practicalChecklistQueryValidation, validateRequest, controller.getPracticalChecklist);

/**
 * @openapi
 * /api/v1/assessments/{id}/practical-evaluation:
 *   post:
 *     summary: Submit practical checklist evaluation
 *     description: The assigned mentor evaluates the mentee against a published practical checklist for the assessment's thematic area. When the checklist is scoped to a learning module, module_id is required and must match the checklist's module; the mentee must also hold an active learning-module assignment for that module in the assessment's cycle and the mentor must have module access. Module-less legacy checklists reject an explicit module_id and skip module authorization. Item ratings use the five-value scale EXCELLENT/VERY_GOOD/GOOD/SATISFACTORY/POOR which the backend maps to 5/4/3/2/1 points — clients never submit official scores or percentages (a client-supplied score is ignored when a rating is present). For module-scoped checklists, submitting requires a rating on every required item. Each evaluation is stored as an independent per-module practical result (assessment_practical_results) keyed by module and procedure with total_earned_points, maximum_possible_points and practical_percentage, plus per-item rows in assessment_practical_item_results that snapshot the checklist version; evaluating one module never overwrites another module's result. The assessment-level practical_* fields mirror the most recent evaluation for backward compatibility. Set submit=true to finalize the evaluation; all required items must then have a response. An optional overall practical_score (1-5) records the mentor's rating and is converted to a percentage (score * 20) before comparison with the active passing rule's practical_threshold (0-100). Saving with submit=false stores a draft result that can be updated until submitted; a draft save cannot overwrite a submitted evaluation. A successful submit=true also transitions the assessment from draft to in_review (an in_review assessment stays in_review); it never finalizes the assessment directly.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [checklist_id]
 *             properties:
 *               checklist_id:
 *                 type: integer
 *               module_id:
 *                 type: integer
 *                 description: Required when the checklist is module-scoped; must equal the checklist module_id. The mentee's active module assignment and the mentor's module access are verified server-side.
 *               responses:
 *                 type: array
 *                 description: Item responses (alias items accepts the same shape)
 *                 items:
 *                   type: object
 *                   required: [checklist_item_id]
 *                   properties:
 *                     checklist_item_id: { type: integer }
 *                     rating:
 *                       type: string
 *                       enum: [EXCELLENT, VERY_GOOD, GOOD, SATISFACTORY, POOR]
 *                       description: Backend maps to 5/4/3/2/1 points; required for every required item on module-scoped submit
 *                     status:
 *                       type: string
 *                       enum: [performed_correctly, needs_improvement, not_observed, not_applicable]
 *                     score: { type: integer, minimum: 0, maximum: 4, description: Legacy score; ignored when rating is present }
 *                     comment: { type: string }
 *                     not_applicable_reason: { type: string }
 *               items:
 *                 type: array
 *                 description: Alias for responses
 *                 items:
 *                   type: object
 *                   properties:
 *                     checklist_item_id: { type: integer }
 *                     rating:
 *                       type: string
 *                       enum: [EXCELLENT, VERY_GOOD, GOOD, SATISFACTORY, POOR]
 *                     status:
 *                       type: string
 *                       enum: [performed_correctly, needs_improvement, not_observed, not_applicable]
 *                     score: { type: integer, minimum: 0, maximum: 4 }
 *                     comment: { type: string }
 *                     not_applicable_reason: { type: string }
 *               practical_score: { type: integer, minimum: 1, maximum: 5 }
 *               practical_feedback: { type: string }
 *               submit: { type: boolean, default: false }
 *     responses:
 *       200:
 *         description: Practical evaluation saved
 *       400:
 *         description: Validation error, incomplete checklist, or module/checklist scope mismatch
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Only the assigned mentor can submit, or the mentee lacks an active module assignment / the mentor lacks module access (MODULE_NOT_ASSIGNED, MODULE_ACCESS_DENIED)
 *       404:
 *         description: Assessment or checklist not found
 *       409:
 *         description: Checklist is not published or assessment status invalid
 *       422:
 *         description: No active passing rule configured
 */
router.post('/:id/practical-evaluation', practicalEvaluationValidation, validateRequest, controller.submitPracticalEvaluation);

/**
 * @openapi
 * /api/v1/assessments/{id}/practical-results/{resultId}:
 *   delete:
 *     summary: Delete a per-module practical result
 *     description: Deletes one practical evaluation result (assessment_practical_results row) and its scoped checklist item responses for the assessment. The affected module returns to pending for certificate eligibility until a new evaluation is submitted. Allowed for the assigned mentor, facility admins in scope, and system admins; only draft or in-review assessments can be modified.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *       - in: path
 *         name: resultId
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Practical result deleted
 *       400:
 *         description: Invalid IDs or assessment status does not allow updates
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment or practical result not found
 */
router.delete('/:id/practical-results/:resultId', practicalResultIdValidation, validateRequest, controller.deletePracticalResult);

/**
 * @openapi
 * /api/v1/assessments/{id}/certificate-eligibility:
 *   get:
 *     summary: Get certificate eligibility
 *     description: Returns pre-test, post-test, and practical results compared against the applicable active passing rule configured by the Super Admin (pre_test_threshold, post_test_threshold, practical_threshold), plus prerequisite and finalized/reviewed lifecycle requirements. Pre-test is diagnostic/informational only (components.pre_test.informational=true, required_for_certificate=false) and never blocks eligibility; only the post-test score and the practical score are mandatory certificate requirements. When the mentee has active learning-module assignments in the assessment's thematic area, components.practical.status is derived from per-module practical percentages stored in assessment_practical_results — each module's percentage is its pooled earned/max item points, the thematic-area practical_percentage is the equal-weighted mean of module percentages (aggregation_method=EQUAL_MODULE_WEIGHTING), and PASS/FAIL compares that percentage against practical_threshold (a 0-100 percentage, like the other thresholds). The official percentage and status stay pending until every required module has all its published procedures submitted; components.practical exposes required/completed/pending module counts and per-module percentage, points, and status. Without module assignments, the legacy single assessment-level practical result applies. Exam POST_TEST results are synchronized to the assessment score fields. If no applicable active passing rule exists, a 422 NO_ACTIVE_PASSING_RULE error is returned instead of falling back to hardcoded thresholds. Mentors may view their mentees' assessments, mentees their own, Facility Admins assessments in their facility, and System Admins within their permitted scope.
 *     tags: [Assessments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Certificate eligibility details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AssessmentEligibilityResponse'
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Authorization failed
 *       404:
 *         description: Assessment not found
 */
router.get('/:id/certificate-eligibility', assessmentIdValidation, validateRequest, controller.getCertificateEligibility);

module.exports = router;
