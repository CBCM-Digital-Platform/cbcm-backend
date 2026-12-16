const repository = require('../repositories/devices.repository');
const AppError = require('../errors/app-error');

const errorCode = (error) => error && (error.code || error.name) || 'UNKNOWN';

const registerDevice = async ({ userId, fcmToken, deviceType, previousFcmToken }) => {
	try {
		return await repository.registerDevice({ userId, fcmToken, deviceType, previousFcmToken });
	} catch (error) {
		console.error('FCM device registration failed:', errorCode(error));
		throw new AppError('Device token registration failed.', 500, 'DEVICE_REGISTRATION_FAILED');
	}
};

const deleteDevice = async ({ userId, fcmToken }) => {
	try {
		return { deleted: (await repository.deleteDevice({ userId, fcmToken })) > 0 };
	} catch (error) {
		console.error('FCM device deletion failed:', errorCode(error));
		throw new AppError('Device token deletion failed.', 500, 'DEVICE_TOKEN_DELETE_FAILED');
	}
};

module.exports = { registerDevice, deleteDevice };
