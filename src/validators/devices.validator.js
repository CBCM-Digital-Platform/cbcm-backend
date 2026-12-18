const { body } = require('express-validator');

const registerFcmTokenValidation = [
	body('fcm_token')
		.isString().withMessage('FCM token is required.')
		.bail()
		.trim()
		.notEmpty().withMessage('FCM token is required.')
		.isLength({ max: 4096 }).withMessage('FCM token must not exceed 4096 characters.'),
	body('device_type')
		.isString().withMessage('Device type must be ANDROID or IOS.')
		.bail()
		.trim()
		.isIn(['ANDROID', 'IOS']).withMessage('Device type must be ANDROID or IOS.'),
	body('previous_fcm_token')
		.optional()
		.isString().withMessage('Previous FCM token must be a string.')
		.bail()
		.trim()
		.notEmpty().withMessage('Previous FCM token cannot be empty.')
		.isLength({ max: 4096 }).withMessage('Previous FCM token must not exceed 4096 characters.'),
];

const deleteFcmTokenValidation = [
	body('fcm_token')
		.isString().withMessage('FCM token is required.')
		.bail()
		.trim()
		.notEmpty().withMessage('FCM token is required.')
		.isLength({ max: 4096 }).withMessage('FCM token must not exceed 4096 characters.'),
];

module.exports = { registerFcmTokenValidation, deleteFcmTokenValidation };
