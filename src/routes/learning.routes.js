const express = require('express');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const requireRole = require('../middlewares/auth/require-role.middleware');
const Role = require('../enums/role.enum');
const controller = require('../controllers/learning.controller');
const resourcesController = require('../controllers/resources.controller');
const validator = require('../validators/learning.validator');
const resourceValidator = require('../validators/resources.validator');

const router = express.Router();
const validate = (parser) => (req, res, next) => {
	try {
		req.learningInput = parser(req.body);
		return next();
	} catch (error) {
		return next(error);
	}
};

const validateId = (fieldName) => (req, res, next) => {
	try {
		if (fieldName === 'moduleId') req.params.moduleId = validator.parseId(req.params.moduleId, 'moduleId');
		if (fieldName === 'menteeId') req.params.menteeId = validator.parseId(req.params.menteeId, 'menteeId');
		if (fieldName === 'thematicAreaId') req.params.thematicAreaId = validator.parseId(req.params.thematicAreaId, 'thematicAreaId');
		if (fieldName === 'id') req.params.id = validator.parseId(req.params.id, 'id');
		if (fieldName === 'questionId') req.params.questionId = validator.parseId(req.params.questionId, 'questionId');
		if (fieldName === 'optionId') req.params.optionId = validator.parseId(req.params.optionId, 'optionId');
		if (fieldName === 'menteeId') req.params.menteeId = validator.parseId(req.params.menteeId, 'menteeId');
		if (fieldName === 'mentorId') req.params.mentorId = validator.parseId(req.params.mentorId, 'mentorId');
		if (fieldName === 'resourceId') req.params.resourceId = validator.parseId(req.params.resourceId, 'resourceId');
		if (fieldName === 'applicationId') req.params.applicationId = validator.parseId(req.params.applicationId, 'applicationId');
		if (fieldName === 'assignmentId') req.params.assignmentId = validator.parseId(req.params.assignmentId, 'assignmentId');
		return next();
	} catch (error) {
		return next(error);
	}
};

router.use(authenticate);

router.get('/modules', controller.listModules);
/**
 * @swagger
 * /api/v1/learning/modules/{moduleId}/mentees/{menteeId}/access:
 *   post:
 *     tags: [Mentor-to-Mentee Learning Module Assignment]
 *     summary: Grant a mentee access to a learning module
 *     description: >
 *       Mentors may grant access only to an actively assigned mentee within the module's authorized thematic-area and cycle scope.
 *       The cycleId is automatically resolved from the mentor-mentee assignment; do not provide it in the request body.
 *       If multiple active cycles match the module and mentee, the request is rejected with an ambiguity error.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: moduleId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *       - name: menteeId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties: {}
 *     responses:
 *       '201':
 *         $ref: '#/components/responses/LearningCreated'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *   delete:
 *     tags: [Mentor-to-Mentee Learning Module Assignment]
 *     summary: Revoke a mentee's module access
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: moduleId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *       - name: menteeId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *     responses:
 *       '200':
 *         $ref: '#/components/responses/LearningAction'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
router.post(
	'/modules/:moduleId/mentees/:menteeId/access',
	requireRole(Role.MENTOR),
	validateId('moduleId'),
	validateId('menteeId'),
	validate(validator.parseModuleAccess),
	controller.assignModuleToMentee
);
/**
 * @swagger
 * /api/v1/learning/modules/{moduleId}/mentees:
 *   get:
 *     tags: [Mentor-to-Mentee Learning Module Assignment]
 *     summary: List mentees assigned to a learning module
 *     description: >
 *       Mentors can list mentees whose module access they granted. The module must be published and authorized,
 *       and the mentor must have an active assignment in the module's thematic area.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: moduleId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *     responses:
 *       '200':
 *         description: Module progress records for mentees assigned by the authenticated mentor.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/LearningModuleProgress'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *       '500':
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/modules/:moduleId/mentees', requireRole(Role.MENTOR), validateId('moduleId'), controller.listModuleMentees);
/**
 * @swagger
 * /api/v1/learning/mentees/{menteeId}/modules:
 *   get:
 *     tags: [Mentor-to-Mentee Learning Module Assignment]
 *     summary: List learning modules assigned to a mentee
 *     description: >
 *       Available to system admins, facility admins, and mentors. Facility admins are restricted to mentees in their
 *       facility; mentors can view progress for modules they assigned to the mentee.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: menteeId
 *         in: path
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *     responses:
 *       '200':
 *         description: Module progress records visible to the authenticated user.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/LearningModuleProgress'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '500':
 *         $ref: '#/components/responses/ServerError'
 */
router.get('/mentees/:menteeId/modules', requireRole([Role.ADMIN, Role.FACILITY_ADMIN, Role.MENTOR]), validateId('menteeId'), controller.getMenteeModules);
router.delete(
	'/modules/:moduleId/mentees/:menteeId/access',
	requireRole(Role.MENTOR),
	validateId('moduleId'),
	validateId('menteeId'),
	controller.revokeModuleAssignment
);
router.post('/modules', requireRole(Role.ADMIN), validate(validator.parseModule), controller.createModule);
router.get('/modules/:id', validateId('id'), controller.getModule);
router.patch('/modules/:id', requireRole(Role.ADMIN), validateId('id'), validate(validator.parseModulePatch), controller.updateModule);
router.put('/modules/:id', requireRole(Role.ADMIN), validateId('id'), validate(validator.parseModule), controller.updateModule);
router.delete('/modules/:id', requireRole(Role.ADMIN), validateId('id'), controller.deleteModule);

router.get('/my/modules', requireRole('mentee'), controller.getMyModules);
router.get('/my/modules/:moduleId', requireRole('mentee'), validateId('moduleId'), controller.getMyModuleProgress);
router.get('/my/modules/:moduleId/progress', requireRole('mentee'), validateId('moduleId'), controller.getMyModuleProgress);
router.get('/my/modules/:moduleId/resources/progress', requireRole('mentee'), validateId('moduleId'), controller.getResourceProgress);
router.post('/my/modules/:moduleId/confirm-completion', requireRole('mentee'), validateId('moduleId'), controller.confirmModuleCompletion);

router.post(
	'/modules/:moduleId/resources/:resourceId/assignments',
	requireRole(Role.MENTOR),
	validateId('moduleId'),
	validateId('resourceId'),
	validate(resourceValidator.parseResourceAssignment),
	resourcesController.assignToMenteeInModule
);
router.get(
	'/modules/:moduleId/resources/:resourceId/assignments',
	requireRole(Role.MENTOR),
	validateId('moduleId'),
	validateId('resourceId'),
	resourcesController.listModuleResourceAssignments
);
router.get('/mentees/:menteeId/resources', requireRole(Role.MENTOR), validateId('menteeId'), resourcesController.listMenteeAssignments);
router.post(
	'/resource-assignments/:assignmentId/revoke',
	requireRole([Role.ADMIN, Role.FACILITY_ADMIN, Role.MENTOR]),
	validateId('assignmentId'),
	resourcesController.revokeAssignment
);
router.get('/my/resources', requireRole(Role.MENTEE), resourcesController.listMyAssignments);
router.get('/my/resources/:resourceId', requireRole(Role.MENTEE), validateId('resourceId'), resourcesController.getMyResource);
router.get('/my/resources/:resourceId/content', requireRole(Role.MENTEE), validateId('resourceId'), resourcesController.downloadMyResource);
router.post('/my/resources/:resourceId/complete', requireRole(Role.MENTEE), validateId('resourceId'), resourcesController.completeMyResource);

module.exports = router;
