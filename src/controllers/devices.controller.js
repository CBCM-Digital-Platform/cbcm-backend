const service = require('../services/devices.service');

const asyncHandler = (handler) => (req, res, next) => {
	Promise.resolve(handler(req, res, next)).catch(next);
};

module.exports = {
	registerFcmToken: asyncHandler(async (req, res) => {
		await service.registerDevice({
			userId: req.user.id,
			fcmToken: req.body.fcm_token,
			deviceType: req.body.device_type,
			previousFcmToken: req.body.previous_fcm_token,
		});
		return res.json({ success: true, data: { registered: true } });
	}),
	deleteFcmToken: asyncHandler(async (req, res) => {
		const result = await service.deleteDevice({
			userId: req.user.id,
			fcmToken: req.body.fcm_token,
		});
		return res.json({ success: true, data: result });
	}),
};
