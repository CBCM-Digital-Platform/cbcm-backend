// tests/unit/user-thematic-area.test.js
process.env.JWT_SECRET = 'user-thematic-test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const authService = require('../../src/services/auth.service');
const authRepository = require('../../src/repositories/auth.repository');
const models = require('../../src/models');

const repoKeys = Object.keys(authRepository);
const originals = Object.fromEntries(repoKeys.map((key) => [key, authRepository[key]]));
const originalUserCreate = models.User.create;
const originalUserFindByPk = models.User.findByPk;
const originalUserFindByEmail = models.User.findOne;
const originalFacilityFindByPk = models.Facility.findByPk;
const originalThematicFindByPk = models.ThematicArea.findByPk;

function restore() {
	for (const key of repoKeys) authRepository[key] = originals[key];
	models.User.create = originalUserCreate;
	models.User.findByPk = originalUserFindByPk;
	models.User.findOne = originalUserFindByEmail;
	models.Facility.findByPk = originalFacilityFindByPk;
	models.ThematicArea.findByPk = originalThematicFindByPk;
}

function fakeUser(overrides = {}) {
	const user = {
		id: 42,
		full_name: 'Test Mentor',
		email: 'mentor@example.com',
		role: 'mentor',
		facility_id: 2,
		thematic_area_id: null,
		status: 'active',
		must_change_password: false,
		update: async function (values) { Object.assign(this, values); },
		toJSON() { const { update, toJSON, ...rest } = this; return { ...rest }; },
		...overrides,
	};
	return user;
}

const validPayload = {
	full_name: 'Test Mentor',
	email: 'mentor@example.com',
	password: 'Password123!',
	role: 'mentor',
	facility_id: 2,
	created_by: 1,
};

test('admin registration persists thematic_area_id for a mentor and returns it', async (t) => {
	t.after(restore);
	let createdValues;
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async (id) => (id === 1
		? { id: 1, role: 'admin', facility_id: null }
		: fakeUser({
				id: 42,
				thematic_area_id: 5,
				thematicArea: { id: 5, code: 'MNH', name: 'Maternal Health' },
		  }));
	models.Facility.findByPk = async () => ({ id: 2 });
	models.ThematicArea.findByPk = async (id) => (id === 5 ? { id: 5, code: 'MNH', name: 'Maternal Health' } : null);
	models.User.create = async (values) => {
		createdValues = values;
		return fakeUser({ id: 42, ...values });
	};

	const result = await authService.createUserByAdmin({ ...validPayload, thematic_area_id: 5 });
	assert.equal(createdValues.thematic_area_id, 5);
	assert.equal(result.thematic_area_id, 5);
	assert.deepEqual(result.thematic_area, { id: 5, code: 'MNH', name: 'Maternal Health' });
});

test('admin registration without thematic_area_id still works', async (t) => {
	t.after(restore);
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async (id) => (id === 1
		? { id: 1, role: 'admin', facility_id: null }
		: fakeUser({ id: 42, thematic_area_id: null }));
	models.Facility.findByPk = async () => ({ id: 2 });
	models.ThematicArea.findByPk = async () => {
		throw new Error('thematic area lookup should not run');
	};
	models.User.create = async (values) => fakeUser({ id: 42, ...values });

	const result = await authService.createUserByAdmin(validPayload);
	assert.equal(result.thematic_area_id, null);
	assert.equal(result.thematic_area, undefined);
});

test('admin registration persists phone, qualification, and training status for a facility admin', async (t) => {
	t.after(restore);
	let createdValues;
	authRepository.findUserByEmail = async () => null;
	authRepository.findActiveFacilityAdmin = async () => null;
	authRepository.findUserById = async (id) => (id === 1
		? { id: 1, role: 'admin', facility_id: null }
		: fakeUser({ id: 42, role: 'facility_admin', facility_id: 2, ...createdValues }));
	models.Facility.findByPk = async () => ({ id: 2 });
	models.User.create = async (values) => {
		createdValues = values;
		return fakeUser({ id: 42, ...values });
	};

	const result = await authService.createUserByAdmin({
		...validPayload,
		role: 'facility_admin',
		phone: '+251911000000',
		highest_qualification: 'BSc Public Health',
		training_status: 'completed',
	});
	assert.equal(createdValues.phone, '+251911000000');
	assert.equal(createdValues.highest_qualification, 'BSc Public Health');
	assert.equal(createdValues.training_status, 'completed');
	assert.equal(result.phone, '+251911000000');
	assert.equal(result.highest_qualification, 'BSc Public Health');
	assert.equal(result.training_status, 'completed');
});

test('admin registration persists thematic_area_id for a mentee', async (t) => {
	t.after(restore);
	let createdValues;
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async (id) => (id === 1
		? { id: 1, role: 'admin', facility_id: null }
		: fakeUser({ id: 42, role: 'mentee', facility_id: 2, thematic_area_id: 5, ...createdValues }));
	models.Facility.findByPk = async () => ({ id: 2 });
	models.ThematicArea.findByPk = async (id) => (id === 5 ? { id: 5, code: 'MNH', name: 'Maternal Health' } : null);
	models.User.create = async (values) => {
		createdValues = values;
		return fakeUser({ id: 42, ...values });
	};

	const result = await authService.createUserByAdmin({ ...validPayload, role: 'mentee', thematic_area_id: 5 });
	assert.equal(createdValues.thematic_area_id, 5);
	assert.equal(result.thematic_area_id, 5);
});

test('admin registration rejects a second facility admin for the same facility', async (t) => {
	t.after(restore);
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async () => ({ id: 1, role: 'admin', facility_id: null });
	authRepository.findActiveFacilityAdmin = async () => ({ id: 9, full_name: 'Existing Admin' });
	models.Facility.findByPk = async () => ({ id: 2 });
	models.User.create = async () => {
		throw new Error('user creation should not be reached');
	};

	await assert.rejects(
		authService.createUserByAdmin({ ...validPayload, role: 'facility_admin' }),
		(error) => error.statusCode === 409 && error.code === 'FACILITY_ADMIN_EXISTS'
	);
});

test('admin registration requires facility_id for a facility admin', async (t) => {
	t.after(restore);
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async () => ({ id: 1, role: 'admin', facility_id: null });
	models.User.create = async () => {
		throw new Error('user creation should not be reached');
	};

	await assert.rejects(
		authService.createUserByAdmin({ ...validPayload, role: 'facility_admin', facility_id: null }),
		(error) => error.statusCode === 400 && error.code === 'VALIDATION_ERROR'
	);
});

test('admin registration rejects thematic_area_id for admin roles', async (t) => {
	t.after(restore);
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async () => ({ id: 1, role: 'admin', facility_id: null });
	models.Facility.findByPk = async () => ({ id: 2 });
	models.User.create = async () => {
		throw new Error('user creation should not be reached');
	};

	await assert.rejects(
		authService.createUserByAdmin({ ...validPayload, role: 'admin', thematic_area_id: 5 }),
		(error) => error.statusCode === 422 && error.code === 'THEMATIC_AREA_ROLE_RESTRICTED'
	);
});

test('admin registration rejects a nonexistent thematic_area_id', async (t) => {
	t.after(restore);
	authRepository.findUserByEmail = async () => null;
	authRepository.findUserById = async () => ({ id: 1, role: 'admin', facility_id: null });
	models.Facility.findByPk = async () => ({ id: 2 });
	models.ThematicArea.findByPk = async () => null;
	models.User.create = async () => {
		throw new Error('user creation should not be reached');
	};

	await assert.rejects(
		authService.createUserByAdmin({ ...validPayload, thematic_area_id: 999 }),
		(error) => error.statusCode === 404 && error.code === 'THEMATIC_AREA_NOT_FOUND'
	);
});

test('profile update without restricted fields preserves other data', async (t) => {
	t.after(restore);
	const mentor = fakeUser({
		id: 7,
		role: 'mentor',
		thematic_area_id: 3,
		full_name: 'Old Name',
		thematicArea: { id: 3, code: 'OLD', name: 'Old Area' },
	});
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentor : fakeUser({
			id: 7,
			role: 'mentor',
			full_name: 'New Name',
			phone: '+251911000000',
			thematic_area_id: 3,
			thematicArea: { id: 3, code: 'OLD', name: 'Old Area' },
		});
	};

	const result = await authService.updateUserProfile(7, { full_name: 'New Name', phone: '+251911000000' });
	assert.equal(mentor.thematic_area_id, 3);
	assert.equal(result.full_name, 'New Name');
	assert.equal(result.phone, '+251911000000');
});

test('profile update rejects admin-managed fields for any role', async (t) => {
	t.after(restore);
	for (const role of ['mentor', 'mentee', 'admin']) {
		const user = fakeUser({ id: 7, role });
		authRepository.findUserById = async () => user;
		for (const field of ['thematic_area_id', 'avatar_url', 'highest_qualification', 'training_status', 'email', 'role', 'facility_id']) {
			await assert.rejects(
				authService.updateUserProfile(7, { [field]: role === 'mentor' && field === 'thematic_area_id' ? 5 : 'x' }),
				(error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
				`expected ${field} to be rejected for ${role}`
			);
		}
	}
});

test('admin update persists profile fields and thematic_area_id for a mentor', async (t) => {
	t.after(restore);
	const mentor = fakeUser({ id: 7, role: 'mentor', thematic_area_id: 3 });
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentor : fakeUser({
			id: 7,
			role: 'mentor',
			full_name: 'New Name',
			phone: '+251911000000',
			thematic_area_id: 5,
		});
	};
	models.ThematicArea.findByPk = async (id) => (id === 5 ? { id: 5 } : null);

	const result = await authService.updateUserByAdmin(7, {
		full_name: 'New Name',
		phone: '+251911000000',
		thematic_area_id: 5,
	}, { id: 1, role: 'admin', facility_id: null });
	assert.equal(mentor.full_name, 'New Name');
	assert.equal(mentor.thematic_area_id, 5);
	assert.equal(result.thematic_area_id, 5);
});

test('facility admin cannot update a user outside their facility', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', facility_id: 9 });
	authRepository.findUserById = async () => mentee;

	await assert.rejects(
		authService.updateUserByAdmin(8, { full_name: 'Nope' }, { id: 2, role: 'facility_admin', facility_id: 2 }),
		(error) => error.statusCode === 403 && error.code === 'FORBIDDEN'
	);
});

test('facility admin cannot modify an administrator account', async (t) => {
	t.after(restore);
	const adminUser = fakeUser({ id: 3, role: 'admin', facility_id: 2 });
	authRepository.findUserById = async () => adminUser;

	await assert.rejects(
		authService.updateUserByAdmin(3, { full_name: 'Nope' }, { id: 2, role: 'facility_admin', facility_id: 2 }),
		(error) => error.statusCode === 403 && error.code === 'FORBIDDEN'
	);
});

test('admin update rejects thematic_area_id for an admin-role user', async (t) => {
	t.after(restore);
	const adminUser = fakeUser({ id: 3, role: 'admin', facility_id: null });
	authRepository.findUserById = async () => adminUser;

	await assert.rejects(
		authService.updateUserByAdmin(3, { thematic_area_id: 5 }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 422 && error.code === 'THEMATIC_AREA_ROLE_RESTRICTED'
	);
});

test('admin update persists thematic_area_id for a mentee', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', thematic_area_id: null });
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentee : fakeUser({ id: 8, role: 'mentee', thematic_area_id: 5 });
	};
	models.ThematicArea.findByPk = async (id) => (id === 5 ? { id: 5 } : null);

	const result = await authService.updateUserByAdmin(8, { thematic_area_id: 5 }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(mentee.thematic_area_id, 5);
	assert.equal(result.thematic_area_id, 5);
});

test('admin can change a user role but not their own', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', facility_id: 2 });
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentee : fakeUser({ id: 8, role: 'mentor', facility_id: 2 });
	};

	const result = await authService.updateUserByAdmin(8, { role: 'mentor' }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(result.role, 'mentor');

	const admin = fakeUser({ id: 1, role: 'admin', facility_id: null });
	authRepository.findUserById = async () => admin;
	await assert.rejects(
		authService.updateUserByAdmin(1, { role: 'mentee' }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 409 && error.code === 'SELF_ROLE_CHANGE_FORBIDDEN'
	);
});

test('facility admin cannot assign an admin-level role', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', facility_id: 2 });
	authRepository.findUserById = async () => mentee;

	await assert.rejects(
		authService.updateUserByAdmin(8, { role: 'admin' }, { id: 2, role: 'facility_admin', facility_id: 2 }),
		(error) => error.statusCode === 403 && error.code === 'FORBIDDEN'
	);
});

test('admin update rejects promoting a user to facility_admin when the facility already has one', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', facility_id: 2 });
	authRepository.findUserById = async () => mentee;
	authRepository.findActiveFacilityAdmin = async () => ({ id: 9, full_name: 'Existing Admin' });

	await assert.rejects(
		authService.updateUserByAdmin(8, { role: 'facility_admin' }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 409 && error.code === 'FACILITY_ADMIN_EXISTS'
	);
});

test('admin update allows promoting a user to facility_admin when the facility has none', async (t) => {
	t.after(restore);
	const mentee = fakeUser({ id: 8, role: 'mentee', facility_id: 2 });
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentee : fakeUser({ id: 8, role: 'facility_admin', facility_id: 2 });
	};
	authRepository.findActiveFacilityAdmin = async () => null;

	const result = await authService.updateUserByAdmin(8, { role: 'facility_admin' }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(result.role, 'facility_admin');
});

test('admin update rejects moving a facility_admin into a facility that already has one', async (t) => {
	t.after(restore);
	const adminUser = fakeUser({ id: 3, role: 'facility_admin', facility_id: 2 });
	authRepository.findUserById = async () => adminUser;
	authRepository.findActiveFacilityAdmin = async () => ({ id: 9, full_name: 'Existing Admin' });
	models.Facility.findByPk = async () => ({ id: 3 });

	await assert.rejects(
		authService.updateUserByAdmin(3, { facility_id: 3 }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 409 && error.code === 'FACILITY_ADMIN_EXISTS'
	);
});

test('admin update of a facility_admin profile field skips the uniqueness check', async (t) => {
	t.after(restore);
	const adminUser = fakeUser({ id: 3, role: 'facility_admin', facility_id: 2, full_name: 'Old Name' });
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? adminUser : fakeUser({ id: 3, role: 'facility_admin', facility_id: 2, full_name: 'New Name' });
	};
	authRepository.findActiveFacilityAdmin = async () => {
		throw new Error('uniqueness check should not run for unrelated field updates');
	};

	const result = await authService.updateUserByAdmin(3, { full_name: 'New Name' }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(result.full_name, 'New Name');
});

test('reactivating a facility_admin is rejected when the facility already has an active one', async (t) => {
	t.after(restore);
	const suspendedAdmin = fakeUser({ id: 3, role: 'facility_admin', facility_id: 2, status: 'suspended' });
	authRepository.findUserById = async (id) => (id === 3
		? suspendedAdmin
		: { id: 1, role: 'admin', facility_id: null });
	authRepository.findActiveFacilityAdmin = async () => ({ id: 9, full_name: 'Existing Admin' });

	await assert.rejects(
		authService.updateUserStatus(3, 'active', 1),
		(error) => error.statusCode === 409 && error.code === 'FACILITY_ADMIN_EXISTS'
	);
});

test('reactivating a facility_admin succeeds when the facility has no active admin', async (t) => {
	t.after(restore);
	const suspendedAdmin = fakeUser({ id: 3, role: 'facility_admin', facility_id: 2, status: 'suspended' });
	let lookupCount = 0;
	authRepository.findUserById = async (id) => {
		if (id === 1) return { id: 1, role: 'admin', facility_id: null };
		lookupCount += 1;
		return lookupCount === 1 ? suspendedAdmin : fakeUser({ id: 3, role: 'facility_admin', facility_id: 2, status: 'active' });
	};
	authRepository.findActiveFacilityAdmin = async () => null;

	const result = await authService.updateUserStatus(3, 'active', 1);
	assert.equal(result.status, 'active');
});

test('admin user list filters by thematic_area_id', async (t) => {
	t.after(restore);
	const originalFindAndCountAll = models.User.findAndCountAll;
	let capturedWhere;
	models.User.findAndCountAll = async (options) => {
		capturedWhere = options.where;
		return { count: 0, rows: [] };
	};
	try {
		await authService.listUsers({ role: 'mentee', thematicAreaId: 5 }, { id: 1, role: 'admin', facility_id: null });
		assert.equal(capturedWhere.role, 'mentee');
		assert.equal(capturedWhere.thematic_area_id, 5);
	} finally {
		models.User.findAndCountAll = originalFindAndCountAll;
	}
});

test('admin update rejects clearing facility_id on a facility_admin', async (t) => {
	t.after(restore);
	const adminUser = fakeUser({ id: 3, role: 'facility_admin', facility_id: 2 });
	authRepository.findUserById = async () => adminUser;
	authRepository.findActiveFacilityAdmin = async () => {
		throw new Error('uniqueness check should not run without a facility');
	};

	await assert.rejects(
		authService.updateUserByAdmin(3, { facility_id: null }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 400 && error.code === 'VALIDATION_ERROR'
	);
});

test('admin password reset forces a password change and revokes sessions', async (t) => {
	t.after(restore);
	const user = fakeUser({ id: 8, role: 'mentee' });
	let revoked = false;
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? user : fakeUser({ id: 8, role: 'mentee', must_change_password: true });
	};
	authRepository.revokeAllUserRefreshTokens = async () => { revoked = true; };

	const result = await authService.updateUserByAdmin(8, { password: 'NewTemp123!' }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(user.must_change_password, true);
	assert.ok(user.password_hash);
	assert.equal(result.must_change_password, true);
	assert.equal(revoked, true);
});

test('admin update rejects an email already in use', async (t) => {
	t.after(restore);
	const user = fakeUser({ id: 8, role: 'mentee', email: 'old@example.com' });
	authRepository.findUserById = async () => user;
	authRepository.findUserByEmail = async () => ({ id: 9, email: 'taken@example.com' });

	await assert.rejects(
		authService.updateUserByAdmin(8, { email: 'taken@example.com' }, { id: 1, role: 'admin', facility_id: null }),
		(error) => error.statusCode === 409 && error.code === 'USER_EXISTS'
	);
});

test('admin update can clear thematic_area_id with null', async (t) => {
	t.after(restore);
	const mentor = fakeUser({
		id: 7,
		role: 'mentor',
		thematic_area_id: 3,
	});
	let lookupCount = 0;
	authRepository.findUserById = async () => {
		lookupCount += 1;
		return lookupCount === 1 ? mentor : fakeUser({ id: 7, role: 'mentor', thematic_area_id: null });
	};
	models.ThematicArea.findByPk = async () => {
		throw new Error('thematic area lookup should not run for null');
	};

	const result = await authService.updateUserByAdmin(7, { thematic_area_id: null }, { id: 1, role: 'admin', facility_id: null });
	assert.equal(mentor.thematic_area_id, null);
	assert.equal(result.thematic_area_id, null);
});
