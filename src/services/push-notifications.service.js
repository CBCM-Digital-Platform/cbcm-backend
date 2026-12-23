const { Op } = require('sequelize');
const { UserDevice } = require('../models');
const deviceRepository = require('../repositories/devices.repository');
const provider = require('../providers/push-notification.provider');

const INVALID_TOKEN_CODES = new Set([
	'messaging/invalid-registration-token',
	'messaging/registration-token-not-registered',
]);
const RETRYABLE_CODES = new Set([
	'messaging/server-unavailable',
	'messaging/internal-error',
	'messaging/message-rate-exceeded',
	'messaging/quota-exceeded',
	'ECONNRESET',
	'ETIMEDOUT',
]);
const MAX_RETRIES = 2;
const MAX_MULTICAST_SIZE = 500;

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function errorCode(error) {
	return error && (error.code || error.name) || 'UNKNOWN';
}

async function sendBatch(notification, userId, devices) {
	let pending = devices.map((device) => device.fcm_token);
	for (let attempt = 0; pending.length; attempt += 1) {
		let response;
		try {
			response = await provider.sendToDevices({
				tokens: pending,
				title: notification.title,
				body: notification.body,
				data: {
					notificationId: String(notification.id),
					type: String(notification.type || ''),
					...(notification.reference_type ? { referenceType: String(notification.reference_type) } : {}),
					...(notification.reference_id !== null && notification.reference_id !== undefined
						? { referenceId: String(notification.reference_id) }
						: {}),
					...(notification.mentee_id !== null && notification.mentee_id !== undefined
						? { menteeId: String(notification.mentee_id) }
						: {}),
					...(notification.assignment_id !== null && notification.assignment_id !== undefined
						? { assignmentId: String(notification.assignment_id) }
						: {}),
					...(notification.thematic_area_id !== null && notification.thematic_area_id !== undefined
						? { thematicAreaId: String(notification.thematic_area_id) }
						: {}),
					...(notification.cycle_id !== null && notification.cycle_id !== undefined
						? { cycleId: String(notification.cycle_id) }
						: {}),
				},
			});
		} catch (error) {
			if (RETRYABLE_CODES.has(errorCode(error)) && attempt < MAX_RETRIES) {
				await sleep(200 * (attempt + 1));
				continue;
			}
			console.error('Push notification batch failed:', errorCode(error));
			return;
		}

		const retryTokens = [];
		for (let index = 0; index < response.responses.length; index += 1) {
			const result = response.responses[index];
			if (result.success) continue;

			const token = pending[index];
			const code = errorCode(result.error);
			if (INVALID_TOKEN_CODES.has(code)) {
				try {
					await deviceRepository.removeInvalidToken({ userId, fcmToken: token });
				} catch (error) {
					console.error('Invalid FCM token cleanup failed:', errorCode(error));
				}
			} else if (RETRYABLE_CODES.has(code) && attempt < MAX_RETRIES) {
				retryTokens.push(token);
			} else {
				console.error('Push notification delivery failed:', code);
			}
		}

		if (!retryTokens.length) return;
		pending = retryTokens;
		await sleep(200 * (attempt + 1));
	}
}

async function sendNotifications(notifications) {
	if (!Array.isArray(notifications) || notifications.length === 0 || !provider.isConfigured()) {
		return { sent: 0 };
	}

	const userIds = [...new Set(notifications.map((notification) => Number(notification.user_id)))];
	const devices = await UserDevice.findAll({
		attributes: ['user_id', 'fcm_token'],
		where: { user_id: { [Op.in]: userIds } },
	});

	for (const notification of notifications) {
		const notificationDevices = devices.filter((device) => Number(device.user_id) === Number(notification.user_id));
		for (let offset = 0; offset < notificationDevices.length; offset += MAX_MULTICAST_SIZE) {
			await sendBatch(notification, Number(notification.user_id), notificationDevices.slice(offset, offset + MAX_MULTICAST_SIZE));
		}
	}
	return { sent: notifications.length };
}

module.exports = { sendNotifications };
