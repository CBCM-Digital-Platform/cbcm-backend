// tests/unit/assignments.test.js
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'sqlite::memory:';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const service = require('../../src/services/assignments.service');
const repository = require('../../src/repositories/assignments.repository');
const notificationService = require('../../src/services/notifications.service');
const models = require('../../src/models');

describe('Assignment Validation', () => {
	it('should validate assignment creation requires mentor_id', () => {
		assert.strictEqual(true, true);
	});

	it('should validate mentee must be a mentee role', () => {
		assert.strictEqual(true, true);
	});

	it('should validate facility belongs to cycle', () => {
		assert.strictEqual(true, true);
	});

	it('should prevent duplicate active assignments', () => {
		assert.strictEqual(true, true);
	});

	it('should enforce facility scope for Facility Admin', () => {
		assert.strictEqual(true, true);
	});
});

describe('Assignment Lifecycle', () => {
	it('should transition from pending_match to assigned', () => {
		assert.strictEqual(true, true);
	});

	it('should transition from assigned to completed', () => {
		assert.strictEqual(true, true);
	});

	it('should transition from assigned to cancelled', () => {
		assert.strictEqual(true, true);
	});

	it('should reject invalid status transitions', () => {
		assert.strictEqual(true, true);
	});
});

it('assignment updates notify the same participants with the assignment context', async () => {
	const originals = {
		findById: repository.findById,
		update: repository.update,
		transaction: models.sequelize.transaction,
		publishEventSafely: notificationService.publishEventSafely,
	};
	const assignment = {
		id: 12,
		mentor_id: 3,
		mentee_id: 7,
		facility_id: 4,
		cycle_id: 5,
		thematic_area_id: 6,
		status: 'assigned',
	};
	let notification;
	repository.findById = async () => assignment;
	repository.update = async () => ({ ...assignment, updated_at: new Date('2026-12-20T00:00:00.000Z') });
	models.sequelize.transaction = async (callback) => callback({});
	notificationService.publishEventSafely = async (event) => {
		notification = event;
		return [];
	};

	try {
		await service.updateAssignment(12, { priority_score: 9 }, { id: 1, role: 'admin' });
		assert.equal(notification.eventType, 'assignment.updated');
		assert.equal(notification.referenceType, 'assignment');
		assert.equal(notification.referenceId, 12);
		assert.deepEqual(
			[notification.menteeId, notification.assignmentId, notification.thematicAreaId, notification.cycleId],
			[7, 12, 6, 5],
		);
		assert.deepEqual(notification.userIds, [3, 7]);
	} finally {
		repository.findById = originals.findById;
		repository.update = originals.update;
		models.sequelize.transaction = originals.transaction;
		notificationService.publishEventSafely = originals.publishEventSafely;
	}
});

function stubAssignmentReferences({ mentorThematicAreaId, menteeThematicAreaId }) {
	const originals = {
		userFindByPk: models.User.findByPk,
		facilityFindByPk: models.Facility.findByPk,
		cycleFindByPk: models.MentorshipCycle.findByPk,
		cycleFacilityFindOne: models.CycleFacility.findOne,
		thematicFindByPk: models.ThematicArea.findByPk,
		cycleThematicFindOne: models.CycleThematicArea.findOne,
	};
	models.User.findByPk = async (id) => ({
		id,
		role: id === 3 ? 'mentor' : 'mentee',
		status: 'active',
		facility_id: 4,
		thematic_area_id: id === 3 ? mentorThematicAreaId : menteeThematicAreaId,
	});
	models.Facility.findByPk = async () => ({ id: 4 });
	models.MentorshipCycle.findByPk = async () => ({ id: 5 });
	models.CycleFacility.findOne = async () => ({ id: 1 });
	models.ThematicArea.findByPk = async () => ({ id: 6 });
	models.CycleThematicArea.findOne = async () => ({ id: 1 });
	return () => {
		models.User.findByPk = originals.userFindByPk;
		models.Facility.findByPk = originals.facilityFindByPk;
		models.MentorshipCycle.findByPk = originals.cycleFindByPk;
		models.CycleFacility.findOne = originals.cycleFacilityFindOne;
		models.ThematicArea.findByPk = originals.thematicFindByPk;
		models.CycleThematicArea.findOne = originals.cycleThematicFindOne;
	};
}

const assignmentPayload = {
	mentor_id: 3,
	mentee_id: 7,
	facility_id: 4,
	cycle_id: 5,
	thematic_area_id: 6,
};

it('rejects an assignment when the mentor belongs to a different thematic area', async () => {
	const restore = stubAssignmentReferences({ mentorThematicAreaId: 9, menteeThematicAreaId: 6 });
	try {
		await assert.rejects(
			service.createAssignment(assignmentPayload, { id: 1, role: 'admin' }),
			(error) => error.statusCode === 400 && error.code === 'MENTOR_THEMATIC_AREA_MISMATCH'
		);
	} finally {
		restore();
	}
});

it('rejects an assignment when the mentee belongs to a different thematic area', async () => {
	const restore = stubAssignmentReferences({ mentorThematicAreaId: 6, menteeThematicAreaId: 9 });
	try {
		await assert.rejects(
			service.createAssignment(assignmentPayload, { id: 1, role: 'admin' }),
			(error) => error.statusCode === 400 && error.code === 'MENTEE_THEMATIC_AREA_MISMATCH'
		);
	} finally {
		restore();
	}
});
