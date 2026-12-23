process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Op } = require('sequelize');
const models = require('../../src/models');
const repository = require('../../src/repositories/resources.repository');
const service = require('../../src/services/resources.service');

const mentor = { id: 6, role: 'mentor' };
const moduleRecord = { id: 20, thematic_area_id: 2, status: 'published', is_published: true, is_authorized: true };

test('mentor cannot retrieve examination or answer-key resource files by ID', async () => {
	const originalFindById = repository.findById;
	for (const category of ['EXAMINATION', 'ANSWER_KEY']) {
		repository.findById = async () => ({ id: 10, category, module_id: 20, thematic_area_id: 2 });
		try {
			await assert.rejects(() => service.openResourceFile(10, mentor), { code: 'FORBIDDEN', statusCode: 403 });
		} finally {
			repository.findById = originalFindById;
		}
	}
});

test('mentor resource listing excludes examination and answer-key categories', async () => {
	const originals = {
		listActiveMentorThematicAreaIds: repository.listActiveMentorThematicAreaIds,
		findAndCountAll: repository.findAndCountAll,
	};
	let captured;
	repository.listActiveMentorThematicAreaIds = async () => [2];
	repository.findAndCountAll = async (query) => {
		captured = query;
		return {
			rows: [
				{ id: 1, category: 'PARTICIPANT_MANUAL', thematic_area_id: 2, module: moduleRecord },
				{ id: 2, category: 'EXAMINATION', thematic_area_id: 2, module: moduleRecord },
				{ id: 3, category: 'ANSWER_KEY', thematic_area_id: 2, module: moduleRecord },
			],
			count: 3,
		};
	};
	try {
		const result = await service.listResources({}, mentor);
		assert.deepEqual(result.items.map((resource) => resource.id), [1]);
		assert.deepEqual(captured.where[Op.and][0][Op.or][1].category[Op.notIn], ['EXAMINATION', 'ANSWER_KEY']);
		await assert.rejects(() => service.listResources({ category: 'ANSWER_KEY' }, mentor), { code: 'VALIDATION_ERROR', statusCode: 400 });
	} finally {
		repository.listActiveMentorThematicAreaIds = originals.listActiveMentorThematicAreaIds;
		repository.findAndCountAll = originals.findAndCountAll;
	}
});

test('mentee cannot retrieve answer-key resource even with a ResourceAssignment', async () => {
	const originalFindById = repository.findById;
	const originalAssignmentFindOne = models.ResourceAssignment.findOne;
	repository.findById = async () => ({ id: 10, category: 'ANSWER_KEY', module_id: 20, thematic_area_id: 2 });
	models.ResourceAssignment.findOne = async () => ({ id: 30, assignment_status: 'active' });
	try {
		await assert.rejects(() => service.getResource(10, { id: 7, role: 'mentee' }), { code: 'FORBIDDEN', statusCode: 403 });
	} finally {
		repository.findById = originalFindById;
		models.ResourceAssignment.findOne = originalAssignmentFindOne;
	}
});
