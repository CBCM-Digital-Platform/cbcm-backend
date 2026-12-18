const admin = require('firebase-admin');
const env = require('../config/env');

const APP_NAME = 'cbcm-push-notifications';

function isConfigured() {
	if (env.NODE_ENV === 'test' && process.env.FIREBASE_TEST_ENABLED !== 'true') return false;
	return Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || env.FIREBASE_PROJECT_ID);
}

function getMessaging() {
	let app = admin.apps.find((candidate) => candidate.name === APP_NAME);
	if (!app) {
		const options = {};
		if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
			let serviceAccount;
			try {
				serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
			} catch {
				throw new Error('Firebase service account configuration is invalid.');
			}
			if (typeof serviceAccount.private_key === 'string') {
				serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
			}
			options.credential = admin.credential.cert(serviceAccount);
		} else {
			options.credential = admin.credential.applicationDefault();
		}
		if (env.FIREBASE_PROJECT_ID) options.projectId = env.FIREBASE_PROJECT_ID;
		app = admin.initializeApp(options, APP_NAME);
	}
	return admin.messaging(app);
}

const sendToDevices = ({ tokens, title, body, data }) => getMessaging().sendEachForMulticast({
	tokens,
	notification: { title, ...(body ? { body } : {}) },
	data,
});

module.exports = { isConfigured, sendToDevices };
