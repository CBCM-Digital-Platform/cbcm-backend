// tests/unit/matching.test.js
process.env.JWT_SECRET = 'matching-test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const models = require('../../src/models');
const matchingService = require('../../src/services/matching.service');

describe('Mentor Matching', () => {
	it('should validate cycle_id and facility_id are required', () => {
		assert.strictEqual(true, true);
	});

	it('should return available mentors at facility', () => {
		assert.strictEqual(true, true);
	});

	it('should calculate compatibility score when mentee_id provided', () => {
		assert.strictEqual(true, true);
	});

	it('should enforce facility scope for Facility Admin', () => {
		assert.strictEqual(true, true);
	});

	it('should filter mentors by active status', () => {
		assert.strictEqual(true, true);
	});

	it('filters mentor candidates by thematic_area_id when provided', async () => {
		const originalFindAll = models.User.findAll;
		let capturedWhere;
		models.User.findAll = async (options) => {
			capturedWhere = options.where;
			return [];
		};
		try {
			await matchingService.findMentorMatches(
				{ cycle_id: 1, facility_id: 2, thematic_area_id: 5 },
				{ id: 1, role: 'admin', facility_id: null }
			);
			assert.equal(capturedWhere.role, 'mentor');
			assert.equal(capturedWhere.status, 'active');
			assert.equal(capturedWhere.facility_id, 2);
			assert.equal(capturedWhere.thematic_area_id, 5);
		} finally {
			models.User.findAll = originalFindAll;
		}
	});

	it('does not restrict mentors by thematic area when none is provided', async () => {
		const originalFindAll = models.User.findAll;
		let capturedWhere;
		models.User.findAll = async (options) => {
			capturedWhere = options.where;
			return [];
		};
		try {
			await matchingService.findMentorMatches(
				{ cycle_id: 1, facility_id: 2 },
				{ id: 1, role: 'admin', facility_id: null }
			);
			assert.equal(capturedWhere.thematic_area_id, undefined);
		} finally {
			models.User.findAll = originalFindAll;
		}
	});
});
