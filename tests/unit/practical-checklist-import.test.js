process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const models = require('../../src/models');
const repository = require('../../src/repositories/practical-checklists.repository');
const service = require('../../src/services/practical-checklists.service');
const { parsePracticalChecklistCsv } = require('../../src/services/practical-checklist-csv-parser.service');
const { inspectPracticalChecklistCsvUpload } = require('../../src/config/multer');

const admin = { id: 1, role: 'admin' };
const metadata = {
	thematic_area_id: 1,
	module_id: 7,
	procedure: 'Neonatal Resuscitation',
	title: 'Neonatal Resuscitation Checklist',
	description: null,
};
const validCsv = [
	'item_number,assessment_criteria,is_required,is_critical,max_score',
	'1,"Checks newborn responsiveness",true,true,4',
	'2,"Positions the airway",yes,false,0',
].join('\n');

function stub(object, overrides) {
	const originals = {};
	for (const [key, value] of Object.entries(overrides)) {
		originals[key] = object[key];
		object[key] = value;
	}
	return () => {
		for (const [key, value] of Object.entries(originals)) object[key] = value;
	};
}

test('parses valid CSV rows and preserves item ordering', () => {
	const items = parsePracticalChecklistCsv(Buffer.from(validCsv));
	assert.deepEqual(items.map((item) => item.item_text), [
		'Checks newborn responsiveness',
		'Positions the airway',
	]);
	assert.deepEqual(items.map((item) => item.sort_order), [1, 2]);
	assert.deepEqual(items.map((item) => item.is_required), [true, true]);
});

test('rejects missing and unsupported CSV headers', () => {
	assert.throws(
		() => parsePracticalChecklistCsv(Buffer.from('item_number,assessment_criteria\n1,Checks airway')),
		(error) => error.code === 'CHECKLIST_IMPORT_VALIDATION_ERROR'
			&& error.details.some((detail) => detail.field === 'is_required')
			&& error.details.some((detail) => detail.field === 'is_critical'),
	);
	assert.throws(
		() => parsePracticalChecklistCsv(Buffer.from(validCsv.replace('max_score', 'unexpected'))),
		(error) => error.code === 'CHECKLIST_IMPORT_VALIDATION_ERROR'
			&& error.details.some((detail) => detail.field === 'unexpected'),
	);
});

test('rejects empty criteria, invalid booleans, invalid score values, and duplicate numbers', () => {
	const csv = [
		'item_number,assessment_criteria,is_required,is_critical,max_score',
		'1,,maybe,true,5',
		'1,Duplicate,false,false,4',
	].join('\n');
	assert.throws(
		() => parsePracticalChecklistCsv(Buffer.from(csv)),
		(error) => error.code === 'CHECKLIST_IMPORT_VALIDATION_ERROR'
			&& error.details.some((detail) => detail.field === 'assessment_criteria')
			&& error.details.some((detail) => detail.field === 'is_required')
			&& error.details.some((detail) => detail.field === 'max_score')
			&& error.details.some((detail) => detail.field === 'item_number'),
	);
});

test('rejects empty CSV and CSV with no item rows', () => {
	for (const csv of ['', 'item_number,assessment_criteria,is_required,is_critical']) {
		assert.throws(
			() => parsePracticalChecklistCsv(Buffer.from(csv)),
			{ code: 'CHECKLIST_IMPORT_VALIDATION_ERROR' },
		);
	}
});

test('accepts CSV only and rejects Excel, PDF, and other file formats', () => {
	const supported = inspectPracticalChecklistCsvUpload({
		originalname: 'checklist.csv',
		mimetype: 'text/csv',
		buffer: Buffer.from(validCsv),
	});
	assert.equal(supported.mimeType, 'text/csv');

	for (const filename of ['checklist.xlsx', 'checklist.xls', 'checklist.pdf', 'checklist.txt']) {
		assert.throws(
			() => inspectPracticalChecklistCsvUpload({
				originalname: filename,
				mimetype: 'text/csv',
				buffer: Buffer.from(validCsv),
			}),
			{ code: 'FILE_TYPE_UNSUPPORTED' },
		);
	}
	assert.throws(
		() => inspectPracticalChecklistCsvUpload({
			originalname: 'checklist.csv',
			mimetype: 'application/pdf',
			buffer: Buffer.from('%PDF-1.7'),
		}),
		{ code: 'FILE_TYPE_UNSUPPORTED' },
	);
	assert.throws(
		() => inspectPracticalChecklistCsvUpload({
			originalname: 'renamed.csv',
			mimetype: 'text/csv',
			buffer: Buffer.from('504b0304', 'hex'),
		}),
		{ code: 'FILE_TYPE_MISMATCH' },
	);
});

test('imports valid CSV into a published checklist within one transaction', async () => {
	const createdItems = [];
	const checklist = {
		id: 5,
		thematic_area_id: 1,
		module_id: 7,
		procedure: metadata.procedure,
		title: metadata.title,
		version: 1,
		status: 'published',
		items: [
			{ id: 11, item_text: 'Checks newborn responsiveness', sort_order: 1, is_required: true, is_critical: true },
			{ id: 12, item_text: 'Positions the airway', sort_order: 2, is_required: true, is_critical: false },
		],
	};
	let transactionCalls = 0;
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 7, thematic_area_id: 1 }) }),
		stub(models.PracticalChecklist, { update: async () => [0] }),
		stub(repository, {
			nextVersion: async () => 1,
			create: async () => ({ id: 5 }),
			replaceItems: async (_id, items) => { createdItems.push(...items); },
			update: async () => checklist,
			findById: async () => checklist,
		}),
		stub(models.sequelize, {
			transaction: async (callback) => {
				transactionCalls += 1;
				return callback({ id: 'transaction' });
			},
		}),
	];
	try {
		const result = await service.importChecklistFromCsv({
			actor: admin,
			metadata,
			upload: { body: Buffer.from(validCsv) },
		});
		assert.equal(transactionCalls, 1);
		assert.equal(result.status, 'published');
		assert.deepEqual(createdItems.map((item) => item.item_text), checklist.items.map((item) => item.item_text));
	} finally {
		restore.forEach((restoreStub) => restoreStub());
	}
});

test('invalid thematic area prevents checklist creation', async () => {
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => null }),
		stub(repository, { create: async () => { throw new Error('must not create'); } }),
	];
	try {
		await assert.rejects(
			service.importChecklistFromCsv({ actor: admin, metadata, upload: { body: Buffer.from(validCsv) } }),
			{ statusCode: 404, code: 'THEMATIC_AREA_NOT_FOUND' },
		);
	} finally {
		restore.forEach((restoreStub) => restoreStub());
	}
});

test('module from a different thematic area prevents checklist creation', async () => {
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 7, thematic_area_id: 2 }) }),
		stub(repository, { create: async () => { throw new Error('must not create'); } }),
	];
	try {
		await assert.rejects(
			service.importChecklistFromCsv({ actor: admin, metadata, upload: { body: Buffer.from(validCsv) } }),
			{ statusCode: 400, code: 'MODULE_SCOPE_MISMATCH' },
		);
	} finally {
		restore.forEach((restoreStub) => restoreStub());
	}
});

test('rejects mentor imports and rolls back on checklist-item database failure', async () => {
	await assert.rejects(
		service.importChecklistFromCsv({
			actor: { id: 10, role: 'mentor' },
			metadata,
			upload: { body: Buffer.from(validCsv) },
		}),
		{ statusCode: 403, code: 'FORBIDDEN' },
	);

	let rolledBack = false;
	const restore = [
		stub(models.ThematicArea, { findByPk: async () => ({ id: 1 }) }),
		stub(models.LearningModule, { findByPk: async () => ({ id: 7, thematic_area_id: 1 }) }),
		stub(repository, {
			nextVersion: async () => 1,
			create: async () => ({ id: 5 }),
			replaceItems: async () => { throw new Error('database write failed'); },
		}),
		stub(models.sequelize, {
			transaction: async (callback) => {
				try {
					return await callback({ id: 'transaction' });
				} catch (error) {
					rolledBack = true;
					throw error;
				}
			},
		}),
	];
	try {
		await assert.rejects(
			service.importChecklistFromCsv({
				actor: admin,
				metadata,
				upload: { body: Buffer.from(validCsv) },
			}),
			(error) => error.message === 'database write failed',
		);
		assert.equal(rolledBack, true);
	} finally {
		restore.forEach((restoreStub) => restoreStub());
	}
});
