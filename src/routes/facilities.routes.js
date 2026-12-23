// src/routes/facilities.routes.js
const express = require('express');
const { validationResult } = require('express-validator');
const controller = require('../controllers/facilities.controller');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const requireRole = require('../middlewares/auth/require-role.middleware');
const { ADMIN_ROLES, FACILITY_MANAGEMENT_ROLES } = require('../constants/roles.constants');
const {
	facilityFields,
	createFacilityValidation,
	updateFacilityValidation,
	facilityIdValidation,
	listFacilitiesValidation,
} = require('../validators/facilities.validator');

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

function rejectUnexpectedFields(allowedFields) {
	return (req, res, next) => {
		const fields = Object.keys(req.body || {});
		const unexpected = fields.filter((field) => !allowedFields.includes(field));
		if (unexpected.length || fields.length === 0) {
			return res.status(400).json({
				success: false,
				error: {
					code: 'VALIDATION_ERROR',
					message: 'Request contains unsupported fields or no editable fields.',
					details: unexpected.map((field) => `Unsupported field: ${field}`),
				},
			});
		}
		return next();
	};
}

router.use(authenticate);

router.get('/', listFacilitiesValidation, validateRequest, controller.list);

router.get('/:id', facilityIdValidation, validateRequest, controller.getById);

router.post(
	'/',
	requireRole(ADMIN_ROLES),
	rejectUnexpectedFields(facilityFields),
	createFacilityValidation,
	validateRequest,
	controller.create
);

router.patch(
	'/:id',
	requireRole(ADMIN_ROLES),
	facilityIdValidation,
	rejectUnexpectedFields(facilityFields),
	updateFacilityValidation,
	validateRequest,
	controller.update
);

/**
 * @openapi
 * /api/v1/facilities/{id}:
 *   delete:
 *     summary: Delete a facility
 *     description: System Admin only. Permanently deletes a facility. Facilities referenced by users, mentorship cycle links, or mentor-mentee assignments cannot be deleted and must have those references removed first.
 *     tags: [Facilities]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: Facility deleted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     id: { type: integer }
 *                     deleted: { type: boolean }
 *       400:
 *         description: Invalid facility ID
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Authentication required
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       403:
 *         description: System Admin role required
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       404:
 *         description: Facility not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       409:
 *         description: Facility is referenced by users, cycle links, or assignments
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.delete(
	'/:id',
	requireRole(ADMIN_ROLES),
	facilityIdValidation,
	validateRequest,
	controller.remove
);

module.exports = router;
