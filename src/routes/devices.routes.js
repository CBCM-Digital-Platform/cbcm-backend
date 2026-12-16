const express = require('express');
const { validationResult } = require('express-validator');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const controller = require('../controllers/devices.controller');
const { registerFcmTokenValidation, deleteFcmTokenValidation } = require('../validators/devices.validator');

const router = express.Router();

function rejectUnexpectedFields(allowedFields) {
	return (req, res, next) => {
		const unexpected = Object.keys(req.body || {}).filter((field) => !allowedFields.includes(field));
		if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || unexpected.length) {
			return res.status(400).json({
				success: false,
				error: {
					code: 'VALIDATION_ERROR',
					message: 'Request contains unsupported fields.',
					details: unexpected.map((field) => `Unsupported field: ${field}`),
				},
			});
		}
		return next();
	};
}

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
router.post(
	'/fcm-token',
	rejectUnexpectedFields(['fcm_token', 'device_type', 'previous_fcm_token']),
	registerFcmTokenValidation,
	validateRequest,
	controller.registerFcmToken,
);
router.delete(
	'/fcm-token',
	rejectUnexpectedFields(['fcm_token']),
	deleteFcmTokenValidation,
	validateRequest,
	controller.deleteFcmToken,
);

module.exports = router;
