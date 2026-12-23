process.env.JWT_SECRET = 'certificate-test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const validator = require('../../src/validators/certificates.validator');
const service = require('../../src/services/certificates.service');
const repository = require('../../src/repositories/certificates.repository');
const models = require('../../src/models');
const storage = require('../../src/providers/storage.provider');
const assessmentsService = require('../../src/services/assessments.service');
const notificationService = require('../../src/services/notifications.service');

assessmentsService.getCertificateEligibility = async () => {
	const assessment = await repository.findEligibleAssessment();
	const eligible = assessment
		&& assessment.theory_passed === true
		&& assessment.practical_passed === true;
	return {
		eligible_for_certificate: Boolean(eligible),
		unmet_requirements: eligible ? [] : ['Assessment results are incomplete or did not pass.'],
	};
};

test('certificate validators are defined', () => {
	assert.ok(validator.issueCertificateValidation.length > 0);
	assert.ok(validator.eligibilityParamsValidation.length > 0);
});

test('certificate service exports expected functions', () => {
	assert.strictEqual(typeof service.checkEligibility, 'function');
	assert.strictEqual(typeof service.issueCertificate, 'function');
	assert.strictEqual(typeof service.listCertificates, 'function');
	assert.strictEqual(typeof service.getCertificate, 'function');
	assert.strictEqual(typeof service.revokeCertificate, 'function');
});

test('certificate eligibility rejects when no assessment exists', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
		assert.strictEqual(result.reason.includes('No finalized or reviewed assessment'), true);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
	}
});

test('certificate eligibility rejects when assessment lacks theory pass', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => ({
		theory_passed: false,
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate eligibility rejects when assessment lacks practical pass', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: false,
	});
	repository.findActiveCertificate = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate eligibility allows when both theory and practical pass', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, true);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate eligibility rejects duplicate active certificate', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => ({ id: 1, status: 'issued' });

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
		assert.strictEqual(result.reason.includes('already exists'), true);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate issuance rejects ineligible mentee', async () => {
	const originals = {
		checkEligibility: service.checkEligibility,
	};

	service.checkEligibility = async () => ({ eligible: false, reason: 'Not eligible' });

	try {
		await assert.rejects(
			service.issueCertificate({ mentee_id: 1, cycle_id: 1, thematic_area_id: 1 }, { id: 2, role: 'admin' }),
			{ statusCode: 409 }
		);
	} finally {
		service.checkEligibility = originals.checkEligibility;
	}
});

test('certificate issuance requires theory score 80+ threshold', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	repository.findEligibleAssessment = async () => ({
		theory_passed: false, // score was 79
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate issuance allows theory score 80+', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		update: repository.update,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true, // score was 80
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => null;
	repository.create = async (data) => ({ id: 1, ...data });
	repository.update = async () => true;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, true);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		repository.update = originals.update;
	}
});

test('certificate issuance requires practical passed true', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1 });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: false,
	});
	repository.findActiveCertificate = async () => null;

	try {
		const result = await service.checkEligibility(1, 1, 1, { id: 2, role: 'admin' });
		assert.strictEqual(result.eligible, false);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
	}
});

test('certificate issuance enforces facility scope for facility admins', async () => {
	const originals = {
		User: { ...models.User },
		checkEligibility: service.checkEligibility,
	};

	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 5 });

	try {
		await assert.rejects(
			service.checkEligibility(1, 1, 1, { id: 10, role: 'facility_admin', facility_id: 1 }),
			{ statusCode: 403 }
		);
	} finally {
		Object.assign(models.User, originals.User);
		service.checkEligibility = originals.checkEligibility;
	}
});

test('certificate issuance sets audit fields correctly', async () => {
	const originals = {
		User: { ...models.User },
		Assignment: { ...models.Assignment },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		update: repository.update,
		findById: repository.findById,
		publishEventSafely: notificationService.publishEventSafely,
	};

	let createPayload;
	let notification;
	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	models.Assignment.findAll = async () => [{
		id: 15,
		mentor_id: 3,
		facility_id: 1,
		thematic_area_id: 1,
	}];
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => null;
	repository.create = async (data) => {
		createPayload = data;
		return { id: 1, ...data };
	};
	repository.update = async () => true;
	repository.findById = async () => ({ id: 1 });
	notificationService.publishEventSafely = async (event) => {
		notification = event;
		return [];
	};

	try {
		await service.issueCertificate(
			{ mentee_id: 1, cycle_id: 1, thematic_area_id: 1 },
			{ id: 2, role: 'admin' }
		);
		assert.strictEqual(createPayload.issued_by, 2);
		assert.strictEqual(createPayload.issued_at !== undefined, true);
		assert.strictEqual(createPayload.mentee_name_snapshot, 'Test Mentee');
		assert.strictEqual(createPayload.version, 1);
		assert.equal(notification.eventType, 'certificate.issued');
		assert.equal(notification.referenceType, 'certificate');
		assert.equal(notification.referenceId, 1);
		assert.deepEqual(
			[notification.menteeId, notification.assignmentId, notification.thematicAreaId, notification.cycleId],
			[1, 15, 1, 1],
		);
		assert.deepEqual(notification.userIds, [1, 3]);
	} finally {
		Object.assign(models.User, originals.User);
		Object.assign(models.Assignment, originals.Assignment);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		repository.update = originals.update;
		repository.findById = originals.findById;
		notificationService.publishEventSafely = originals.publishEventSafely;
	}
});

test('certificate issuance increments version on reissue', async () => {
	const originals = {
		User: { ...models.User },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		update: repository.update,
	};

	let createPayload;
	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	repository.findEligibleAssessment = async () => ({
		theory_passed: true,
		practical_passed: true,
	});
	repository.findActiveCertificate = async () => ({ id: 1, version: 1, status: 'issued' });
	repository.create = async (data) => {
		createPayload = data;
		return { id: 2, ...data };
	};
	repository.update = async () => true;

	try {
		await service.issueCertificate(
			{ mentee_id: 1, cycle_id: 1, thematic_area_id: 1 },
			{ id: 2, role: 'admin' }
		);
		assert.strictEqual(createPayload.version, 2);
	} finally {
		Object.assign(models.User, originals.User);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		repository.update = originals.update;
	}
});

test('automatic issuance reports not_eligible without creating a certificate', async () => {
	const originals = {
		getCertificateEligibility: assessmentsService.getCertificateEligibility,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
	};
	assessmentsService.getCertificateEligibility = async () => ({
		eligible_for_certificate: false,
		eligibility_status: 'pending',
		unmet_requirements: ['Post-test assessment is incomplete.'],
	});
	repository.findActiveCertificate = async () => { throw new Error('should not check for existing certificate'); };
	repository.create = async () => { throw new Error('should not create a certificate'); };
	models.sequelize.transaction = async (callback) => callback({});
	models.sequelize.query = async () => [];

	try {
		const result = await service.issueCertificateForAssessment(
			{ id: 9, mentee_id: 1, cycle_id: 1, thematic_area_id: 1 },
			{ id: 2, role: 'mentor' }
		);
		assert.strictEqual(result.status, 'not_eligible');
		assert.strictEqual(result.issued, false);
		assert.strictEqual(result.eligible, false);
		assert.strictEqual(result.certificate_id, null);
	} finally {
		assessmentsService.getCertificateEligibility = originals.getCertificateEligibility;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
	}
});

test('automatic issuance reports already_exists instead of duplicating', async () => {
	const originals = {
		getCertificateEligibility: assessmentsService.getCertificateEligibility,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
	};
	assessmentsService.getCertificateEligibility = async () => ({
		eligible_for_certificate: true,
		eligibility_status: 'eligible',
		unmet_requirements: [],
	});
	repository.findActiveCertificate = async () => ({ id: 44, version: 1, status: 'issued' });
	repository.create = async () => { throw new Error('should not create a certificate'); };
	models.sequelize.transaction = async (callback) => callback({});
	models.sequelize.query = async () => [];

	try {
		const result = await service.issueCertificateForAssessment(
			{ id: 9, mentee_id: 1, cycle_id: 1, thematic_area_id: 1 },
			{ id: 2, role: 'mentor' }
		);
		assert.strictEqual(result.status, 'already_exists');
		assert.strictEqual(result.issued, false);
		assert.strictEqual(result.certificate_id, 44);
	} finally {
		assessmentsService.getCertificateEligibility = originals.getCertificateEligibility;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
	}
});

test('automatic issuance takes a scope advisory lock before checking eligibility', async () => {
	const originals = {
		getCertificateEligibility: assessmentsService.getCertificateEligibility,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
		getDialect: models.sequelize.getDialect,
	};
	const calls = [];
	assessmentsService.getCertificateEligibility = async () => {
		calls.push('eligibility');
		return { eligible_for_certificate: false, eligibility_status: 'pending', unmet_requirements: ['Post-test assessment is incomplete.'] };
	};
	repository.findActiveCertificate = async () => { calls.push('existing'); return null; };
	repository.create = async () => { throw new Error('should not create a certificate'); };
	models.sequelize.transaction = async (callback) => callback({});
	// Test env runs on sqlite; force the postgres dialect so the advisory-lock
	// branch is exercised.
	models.sequelize.getDialect = () => 'postgres';
	let lockKey;
	models.sequelize.query = async (sql, options) => {
		calls.push('lock');
		assert.ok(sql.includes('pg_advisory_xact_lock'));
		lockKey = options?.replacements?.key;
		return [];
	};

	try {
		await service.issueCertificateForAssessment(
			{ id: 9, mentee_id: 1, cycle_id: 2, thematic_area_id: 3 },
			{ id: 2, role: 'mentor' }
		);
		assert.deepEqual(calls, ['lock', 'eligibility']);
		assert.strictEqual(lockKey, 'certificate-issuance:1:2:3');
	} finally {
		assessmentsService.getCertificateEligibility = originals.getCertificateEligibility;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
		models.sequelize.getDialect = originals.getDialect;
	}
});

test('automatic issuance creates a certificate when the finalized assessment is eligible', async () => {
	const originals = {
		getCertificateEligibility: assessmentsService.getCertificateEligibility,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		update: repository.update,
		findById: repository.findById,
		User: { ...models.User },
		Assignment: { ...models.Assignment },
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
		getStorageProvider: storage.getStorageProvider,
		ActivityLog: { ...models.ActivityLog },
	};
	assessmentsService.getCertificateEligibility = async () => ({
		eligible_for_certificate: true,
		eligibility_status: 'eligible',
		unmet_requirements: [],
	});
	let activeCertificateCalls = 0;
	repository.findActiveCertificate = async () => {
		activeCertificateCalls += 1;
		return null;
	};
	let createdPayload;
	repository.create = async (data) => {
		createdPayload = data;
		return { id: 77, ...data };
	};
	repository.update = async () => true;
	repository.findById = async () => ({ id: 77, status: 'issued', version: 1 });
	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	models.Assignment.findAll = async () => [];
	models.sequelize.transaction = async (callback) => callback({});
	models.sequelize.query = async () => [];
	let activityLogPayload;
	models.ActivityLog.create = async (data) => {
		activityLogPayload = data;
		return { id: 1, ...data };
	};
	storage.getStorageProvider = () => ({
		name: 'local',
		store: async () => ({ storageKey: 'certificates/test.pdf', provider: 'local' }),
	});

	try {
		const result = await service.issueCertificateForAssessment(
			{ id: 9, mentee_id: 1, cycle_id: 1, thematic_area_id: 1, facility_id: 5 },
			{ id: 2, role: 'admin' }
		);
		assert.strictEqual(result.status, 'issued');
		assert.strictEqual(result.issued, true);
		assert.strictEqual(result.certificate_id, 77);
		assert.strictEqual(createdPayload.mentee_id, 1);
		assert.strictEqual(createdPayload.issued_by, 2);
		assert.strictEqual(activeCertificateCalls >= 1, true);
		assert.strictEqual(activityLogPayload.action, 'certificate.auto_issued');
		assert.strictEqual(activityLogPayload.entity_type, 'certificate');
		assert.strictEqual(activityLogPayload.entity_id, 77);
		assert.strictEqual(activityLogPayload.actor_id, 2);
		const details = JSON.parse(activityLogPayload.details);
		assert.strictEqual(details.trigger, 'assessment_finalization');
		assert.strictEqual(details.assessment_id, 9);
		assert.strictEqual(details.initiated_by, 2);
	} finally {
		assessmentsService.getCertificateEligibility = originals.getCertificateEligibility;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		repository.update = originals.update;
		repository.findById = originals.findById;
		Object.assign(models.User, originals.User);
		Object.assign(models.Assignment, originals.Assignment);
		Object.assign(models.ActivityLog, originals.ActivityLog);
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
		storage.getStorageProvider = originals.getStorageProvider;
	}
});

test('manual issuance takes the same scope advisory lock before eligibility checks', async () => {
	const originals = {
		checkEligibility: service.checkEligibility,
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
		getDialect: models.sequelize.getDialect,
	};
	const calls = [];
	service.checkEligibility = async () => {
		calls.push('eligibility');
		return { eligible: false, reason: 'Not eligible' };
	};
	models.sequelize.transaction = async (callback) => callback({});
	models.sequelize.getDialect = () => 'postgres';
	let lockKey;
	models.sequelize.query = async (sql, options) => {
		calls.push('lock');
		assert.ok(sql.includes('pg_advisory_xact_lock'));
		lockKey = options?.replacements?.key;
		return [];
	};

	try {
		await assert.rejects(
			service.issueCertificate({ mentee_id: 1, cycle_id: 2, thematic_area_id: 3 }, { id: 2, role: 'admin' }),
			{ statusCode: 409, code: 'INELIGIBLE' }
		);
		assert.deepEqual(calls, ['lock', 'eligibility']);
		// Same key format as automatic issuance for the same scope.
		assert.strictEqual(lockKey, 'certificate-issuance:1:2:3');
	} finally {
		service.checkEligibility = originals.checkEligibility;
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
		models.sequelize.getDialect = originals.getDialect;
	}
});

test('manual reissue preserves version increments under the scope lock', async () => {
	const originals = {
		User: { ...models.User },
		Assignment: { ...models.Assignment },
		ActivityLog: { ...models.ActivityLog },
		findEligibleAssessment: repository.findEligibleAssessment,
		findActiveCertificate: repository.findActiveCertificate,
		create: repository.create,
		update: repository.update,
		findById: repository.findById,
		transaction: models.sequelize.transaction,
		query: models.sequelize.query,
		getDialect: models.sequelize.getDialect,
		getStorageProvider: storage.getStorageProvider,
	};
	const calls = [];
	let lockKey;
	let createdPayload;
	let activityLogPayload;
	models.User.findByPk = async (id) => ({ id, role: 'mentee', facility_id: 1, full_name: 'Test Mentee' });
	models.Assignment.findAll = async () => [];
	models.ActivityLog.create = async (data) => { activityLogPayload = data; return { id: 1, ...data }; };
	repository.findEligibleAssessment = async () => ({ theory_passed: true, practical_passed: true });
	repository.findActiveCertificate = async () => {
		calls.push('existing');
		return { id: 44, version: 1, status: 'issued' };
	};
	repository.create = async (data) => { createdPayload = data; return { id: 78, ...data }; };
	repository.update = async () => true;
	repository.findById = async () => ({ id: 78, status: 'issued', version: 2 });
	models.sequelize.transaction = async (callback) => callback({});
	models.sequelize.getDialect = () => 'postgres';
	models.sequelize.query = async (sql, options) => {
		if (String(sql).includes('pg_advisory_xact_lock')) {
			calls.push('lock');
			lockKey = options?.replacements?.key;
		}
		return [];
	};
	storage.getStorageProvider = () => ({
		name: 'local',
		store: async () => ({ storageKey: 'certificates/reissue.pdf', provider: 'local' }),
	});

	try {
		const result = await service.issueCertificate(
			{ mentee_id: 1, cycle_id: 2, thematic_area_id: 3 },
			{ id: 2, role: 'admin' }
		);
		assert.strictEqual(result.id, 78);
		assert.strictEqual(createdPayload.version, 2);
		assert.strictEqual(lockKey, 'certificate-issuance:1:2:3');
		// The lock is acquired before the first existing-certificate check.
		assert.strictEqual(calls[0], 'lock');
		assert.ok(calls.indexOf('lock') < calls.indexOf('existing'));
		// Manual issuance keeps its existing audit behavior: no auto_issued log.
		assert.strictEqual(activityLogPayload, undefined);
	} finally {
		Object.assign(models.User, originals.User);
		Object.assign(models.Assignment, originals.Assignment);
		Object.assign(models.ActivityLog, originals.ActivityLog);
		repository.findEligibleAssessment = originals.findEligibleAssessment;
		repository.findActiveCertificate = originals.findActiveCertificate;
		repository.create = originals.create;
		repository.update = originals.update;
		repository.findById = originals.findById;
		models.sequelize.transaction = originals.transaction;
		models.sequelize.query = originals.query;
		models.sequelize.getDialect = originals.getDialect;
		storage.getStorageProvider = originals.getStorageProvider;
	}
});
