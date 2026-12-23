process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'devices-test-secret';

const assert = require('node:assert/strict');
const { afterEach, test } = require('node:test');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const models = require('../../src/models');
const repository = require('../../src/repositories/devices.repository');
const notificationRepository = require('../../src/repositories/notifications.repository');
const devicesService = require('../../src/services/devices.service');
const pushService = require('../../src/services/push-notifications.service');
const pushProvider = require('../../src/providers/push-notification.provider');
const notificationsService = require('../../src/services/notifications.service');

const originals = [];
const replace = (object, key, value) => {
	originals.push([object, key, object[key]]);
	object[key] = value;
};

afterEach(() => {
	while (originals.length) {
		const [object, key, original] = originals.pop();
		object[key] = original;
	}
});

const request = async (path, options = {}) => {
	const server = app.listen(0);
	await new Promise((resolve) => server.once('listening', resolve));
	const address = server.address();
	try {
		return await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, options);
	} finally {
		server.closeAllConnections();
		await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
	}
};

const authHeaders = (userId) => {
	const token = jwt.sign({
		sub: String(userId),
		token_use: 'access',
		password_version: 0,
	}, process.env.JWT_ACCESS_SECRET);
	return { authorization: `Bearer ${token}` };
};

const activeUser = (id) => ({
	id: Number(id),
	status: 'active',
	password_changed_at: null,
	must_change_password: false,
});

function mockAuth() {
	replace(models.User, 'findByPk', async (id) => activeUser(id));
}

function mockTransaction() {
	replace(models.sequelize, 'transaction', async (callback) => callback({ id: 'test-transaction' }));
}

test('device token routes require authentication', async () => {
	const post = await request('/devices/fcm-token', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ fcm_token: 'token', device_type: 'ANDROID' }),
	});
	const del = await request('/devices/fcm-token', {
		method: 'DELETE',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ fcm_token: 'token' }),
	});
	assert.equal(post.status, 401);
	assert.equal(del.status, 401);
});

test('registration derives the owner from JWT and never returns the token', async () => {
	mockAuth();
	mockTransaction();
	let registered;
	replace(models.UserDevice, 'upsert', async (values) => {
		registered = values;
	});

	const response = await request('/devices/fcm-token', {
		method: 'POST',
		headers: { ...authHeaders(42), 'content-type': 'application/json' },
		body: JSON.stringify({ fcm_token: 'private-token', device_type: 'ANDROID' }),
	});
	assert.equal(response.status, 200);
	assert.deepEqual(registered, {
		user_id: 42,
		fcm_token: 'private-token',
		device_type: 'ANDROID',
	});
	const result = await response.json();
	assert.deepEqual(result, { success: true, data: { registered: true } });
	assert.equal(JSON.stringify(result).includes('private-token'), false);
});

test('registration rejects client-supplied user IDs and unsupported device types', async () => {
	mockAuth();
	let writes = 0;
	replace(models.UserDevice, 'upsert', async () => { writes += 1; });

	const userIdResponse = await request('/devices/fcm-token', {
		method: 'POST',
		headers: { ...authHeaders(4), 'content-type': 'application/json' },
		body: JSON.stringify({ user_id: 99, fcm_token: 'token', device_type: 'IOS' }),
	});
	const typeResponse = await request('/devices/fcm-token', {
		method: 'POST',
		headers: { ...authHeaders(4), 'content-type': 'application/json' },
		body: JSON.stringify({ fcm_token: 'token', device_type: 'WEB' }),
	});
	assert.equal(userIdResponse.status, 400);
	assert.equal(typeResponse.status, 400);
	assert.equal(writes, 0);
});

test('token rotation removes only the authenticated user’s previous token', async () => {
	mockAuth();
	mockTransaction();
	const deletions = [];
	let updated;
	replace(models.UserDevice, 'destroy', async (options) => {
		deletions.push(options);
		return 1;
	});
	replace(models.UserDevice, 'upsert', async (values) => { updated = values; });

	const response = await request('/devices/fcm-token', {
		method: 'POST',
		headers: { ...authHeaders(11), 'content-type': 'application/json' },
		body: JSON.stringify({
			fcm_token: 'new-token',
			previous_fcm_token: 'old-token',
			device_type: 'IOS',
		}),
	});
	assert.equal(response.status, 200);
	assert.deepEqual(deletions[0].where, { user_id: 11, fcm_token: 'old-token' });
	assert.deepEqual(updated, { user_id: 11, fcm_token: 'new-token', device_type: 'IOS' });
});

test('the unique token upsert transfers ownership and preserves multiple devices per user', async () => {
	mockTransaction();
	const tokens = new Map();
	replace(models.UserDevice, 'upsert', async ({ user_id, fcm_token, device_type }) => {
		tokens.set(fcm_token, { user_id, fcm_token, device_type });
	});

	await repository.registerDevice({ userId: 7, fcmToken: 'shared', deviceType: 'ANDROID' });
	await repository.registerDevice({ userId: 7, fcmToken: 'second', deviceType: 'IOS' });
	await repository.registerDevice({ userId: 8, fcmToken: 'shared', deviceType: 'IOS' });

	assert.equal(tokens.size, 2);
	assert.deepEqual(tokens.get('shared'), { user_id: 8, fcm_token: 'shared', device_type: 'IOS' });
	assert.equal([...tokens.values()].filter((device) => device.user_id === 7).length, 1);
});

test('deletion is scoped to the authenticated user and is safely repeatable', async () => {
	mockAuth();
	let query;
	replace(models.UserDevice, 'destroy', async (options) => {
		query = options;
		return 0;
	});

	const response = await request('/devices/fcm-token', {
		method: 'DELETE',
		headers: { ...authHeaders(15), 'content-type': 'application/json' },
		body: JSON.stringify({ fcm_token: 'other-users-token' }),
	});
	assert.equal(response.status, 200);
	assert.deepEqual(query.where, { user_id: 15, fcm_token: 'other-users-token' });
	assert.deepEqual((await response.json()).data, { deleted: false });
});

test('device registration database errors are surfaced without logging the token', async () => {
	replace(repository, 'registerDevice', async () => {
		throw new Error('database rejected secret-token-value');
	});
	const logs = [];
	replace(console, 'error', (...args) => logs.push(args.join(' ')));

	await assert.rejects(
		devicesService.registerDevice({ userId: 5, fcmToken: 'secret-token-value', deviceType: 'IOS' }),
		{ statusCode: 500, code: 'DEVICE_REGISTRATION_FAILED' },
	);
	assert.equal(logs.length, 1);
	assert.equal(logs[0].includes('secret-token-value'), false);
});

test('invalid FCM tokens are removed only from the associated user device record', async () => {
	replace(pushProvider, 'isConfigured', () => true);
	replace(models.UserDevice, 'findAll', async () => [
		{ user_id: 21, fcm_token: 'expired-token' },
		{ user_id: 21, fcm_token: 'valid-token' },
	]);
	replace(pushProvider, 'sendToDevices', async ({ tokens }) => ({
		responses: tokens.map((token) => token === 'expired-token'
			? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
			: { success: true }),
	}));
	let removed;
	replace(repository, 'removeInvalidToken', async (input) => { removed = input; });

	await pushService.sendNotifications([{
		id: 51,
		user_id: 21,
		type: 'assessment_finalized',
		title: 'Assessment finalized',
		body: 'A result is ready.',
	}]);
	assert.deepEqual(removed, { userId: 21, fcmToken: 'expired-token' });
});

test('transient FCM failures retry only the failed token', async () => {
	replace(pushProvider, 'isConfigured', () => true);
	replace(models.UserDevice, 'findAll', async () => [
		{ user_id: 24, fcm_token: 'retry-token' },
		{ user_id: 24, fcm_token: 'successful-token' },
	]);
	const attemptedBatches = [];
	replace(pushProvider, 'sendToDevices', async ({ tokens }) => {
		attemptedBatches.push(tokens);
		if (attemptedBatches.length === 1) {
			return {
				responses: [
					{ success: false, error: { code: 'messaging/server-unavailable' } },
					{ success: true },
				],
			};
		}
		return { responses: [{ success: true }] };
	});

	await pushService.sendNotifications([{
		id: 52,
		user_id: 24,
		type: 'session_scheduled',
		title: 'Session scheduled',
		body: 'A session is scheduled.',
	}]);
	assert.deepEqual(attemptedBatches, [['retry-token', 'successful-token'], ['retry-token']]);
});

test('push delivery failure does not fail persisted in-app notifications or log token values', async () => {
	const notification = { id: 8, user_id: 30, title: 'Saved', body: 'In-app notification remains.' };
	replace(notificationRepository, 'createNotifications', async () => [notification]);
	replace(pushService, 'sendNotifications', async () => {
		const error = new Error('must-not-log-this-token');
		error.code = 'messaging/internal-error';
		throw error;
	});
	const logs = [];
	replace(console, 'error', (...args) => logs.push(args.join(' ')));

	const result = await notificationsService.createNotification({
		userId: 30,
		type: 'event',
		title: 'Saved',
	});
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(result, notification);
	assert.equal(logs.length, 1);
	assert.match(logs[0], /messaging\/internal-error/);
	assert.equal(logs[0].includes('must-not-log-this-token'), false);
});

test('push dispatch waits for the in-app notification transaction to commit', async () => {
	replace(notificationRepository, 'createNotifications', async (rows) => rows);
	let afterCommit;
	const sent = [];
	replace(pushService, 'sendNotifications', async (rows) => { sent.push(rows); });

	const records = await notificationsService.createNotifications({
		userIds: [17],
		type: 'event',
		title: 'Committed event',
		transaction: { afterCommit: (callback) => { afterCommit = callback; } },
	});
	assert.equal(sent.length, 0);
	afterCommit();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(sent.length, 1);
	assert.equal(sent[0], records);
});

test('device token endpoints are included in Swagger with bearer security', () => {
	const { swaggerSpec } = require('../../src/config/swagger');
	const operations = swaggerSpec.paths['/api/v1/devices/fcm-token'];
	assert.deepEqual(operations.post.security, [{ bearerAuth: [] }]);
	assert.deepEqual(operations.delete.security, [{ bearerAuth: [] }]);
	assert.deepEqual(
		operations.post.requestBody.content['application/json'].schema.properties.device_type.enum,
		['ANDROID', 'IOS'],
	);
});
