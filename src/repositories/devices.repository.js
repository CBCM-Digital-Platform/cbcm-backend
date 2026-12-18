const { sequelize, UserDevice } = require('../models');

const registerDevice = async ({ userId, fcmToken, deviceType, previousFcmToken }) => sequelize.transaction(async (transaction) => {
	if (previousFcmToken && previousFcmToken !== fcmToken) {
		await UserDevice.destroy({
			where: { user_id: userId, fcm_token: previousFcmToken },
			transaction,
		});
	}

	// The unique token constraint makes ownership transfer atomic when a user
	// signs in on a device previously associated with another account.
	await UserDevice.upsert({
		user_id: userId,
		fcm_token: fcmToken,
		device_type: deviceType,
	}, { transaction });
});

const deleteDevice = async ({ userId, fcmToken }) => UserDevice.destroy({
	where: { user_id: userId, fcm_token: fcmToken },
});

const removeInvalidToken = async ({ userId, fcmToken }) => UserDevice.destroy({
	where: { user_id: userId, fcm_token: fcmToken },
});

module.exports = { registerDevice, deleteDevice, removeInvalidToken };
