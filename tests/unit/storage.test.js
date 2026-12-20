process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const {
	PutObjectCommand,
	GetObjectCommand,
	HeadObjectCommand,
	DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { createLocalStorageProvider } = require('../../src/providers/local-storage.provider');
const { createS3StorageProvider } = require('../../src/providers/s3-storage.provider');
const { getStorageProvider } = require('../../src/providers/storage.provider');
const {
	parseByteRangeHeader,
	resolveByteRange,
} = require('../../src/utils/http-range.util');

const readStream = async (stream) => {
	const chunks = [];
	for await (const chunk of stream) chunks.push(chunk);
	return Buffer.concat(chunks);
};

test('local storage stores, opens, and deletes files without exposing filesystem paths', async () => {
	const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'cbcm-storage-'));
	const provider = createLocalStorageProvider({ rootDirectory });
	const body = Buffer.from('resource-bytes');
	try {
		const stored = await provider.store({ body, mimeType: 'application/pdf' });
		assert.equal(provider.name, 'local');
		assert.match(stored.storageKey, /^[0-9a-f-]{36}\.pdf$/i);
		assert.equal(stored.sizeBytes, body.length);
		assert.equal(stored.storageKey.includes(path.sep), false);
		assert.equal(Object.prototype.hasOwnProperty.call(stored, 'path'), false);

		const opened = await provider.open(stored.storageKey);
		assert.equal(opened.sizeBytes, body.length);
		assert.deepEqual(await readStream(opened.stream), body);

		const removed = await provider.remove(stored.storageKey);
		assert.equal(removed.deleted, true);
		await assert.rejects(provider.open(stored.storageKey), { statusCode: 404, code: 'FILE_NOT_FOUND' });
	} finally {
		await fs.rm(rootDirectory, { recursive: true, force: true });
	}
});

test('local storage generates unique keys and refuses path traversal', async () => {
	const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'cbcm-storage-'));
	const provider = createLocalStorageProvider({ rootDirectory });
	try {
		const first = await provider.store({ body: Buffer.from('one'), mimeType: 'video/mp4' });
		const second = await provider.store({ body: Buffer.from('two'), mimeType: 'video/mp4' });
		assert.notEqual(first.storageKey, second.storageKey);

		await assert.rejects(provider.open('../secret.txt'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
		await assert.rejects(provider.remove('..\\windows'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
		await assert.rejects(provider.open(path.join(rootDirectory, first.storageKey)), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
	} finally {
		await fs.rm(rootDirectory, { recursive: true, force: true });
	}
});

test('byte range parsing rejects malformed and multipart ranges and resolves supported forms', () => {
	assert.deepEqual(resolveByteRange(parseByteRangeHeader('bytes=0-4'), 10), {
		start: 0,
		end: 4,
		totalSize: 10,
		sizeBytes: 5,
	});
	assert.deepEqual(resolveByteRange(parseByteRangeHeader('bytes=5-'), 10), {
		start: 5,
		end: 9,
		totalSize: 10,
		sizeBytes: 5,
	});
	assert.deepEqual(resolveByteRange(parseByteRangeHeader('bytes=-3'), 10), {
		start: 7,
		end: 9,
		totalSize: 10,
		sizeBytes: 3,
	});
	assert.deepEqual(resolveByteRange(parseByteRangeHeader('bytes=0-99'), 10), {
		start: 0,
		end: 9,
		totalSize: 10,
		sizeBytes: 10,
	});
	assert.equal(parseByteRangeHeader(undefined), null);
	assert.throws(() => parseByteRangeHeader('bytes=1-2,4-5'), {
		statusCode: 400,
		code: 'MULTIPLE_RANGES_UNSUPPORTED',
	});
	assert.throws(() => parseByteRangeHeader('bytes=abc'), {
		statusCode: 400,
		code: 'RANGE_INVALID',
	});
	assert.throws(() => resolveByteRange(parseByteRangeHeader('bytes=10-'), 10), {
		statusCode: 416,
		code: 'RANGE_NOT_SATISFIABLE',
		rangeSize: 10,
	});
});

test('local storage streams byte ranges and reports empty, missing, and unsatisfiable files', async () => {
	const rootDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'cbcm-storage-range-'));
	const provider = createLocalStorageProvider({ rootDirectory });
	try {
		const stored = await provider.store({ body: Buffer.from('0123456789'), mimeType: 'video/mp4' });
		const ranged = await provider.open(stored.storageKey, {
			range: parseByteRangeHeader('bytes=3-6'),
		});
		assert.equal(ranged.sizeBytes, 4);
		assert.equal(ranged.totalSizeBytes, 10);
		assert.deepEqual(await readStream(ranged.stream), Buffer.from('3456'));
		const openEnded = await provider.open(stored.storageKey, {
			range: parseByteRangeHeader('bytes=7-'),
		});
		assert.deepEqual(await readStream(openEnded.stream), Buffer.from('789'));
		const suffix = await provider.open(stored.storageKey, {
			range: parseByteRangeHeader('bytes=-3'),
		});
		assert.deepEqual(await readStream(suffix.stream), Buffer.from('789'));

		await fs.writeFile(path.join(rootDirectory, 'empty.bin'), Buffer.alloc(0));
		const empty = await provider.open('empty.bin');
		assert.equal(empty.sizeBytes, 0);
		assert.deepEqual(await readStream(empty.stream), Buffer.alloc(0));
		await assert.rejects(
			provider.open('empty.bin', { range: parseByteRangeHeader('bytes=0-') }),
			{ statusCode: 416, code: 'RANGE_NOT_SATISFIABLE', rangeSize: 0 }
		);
		await assert.rejects(provider.open('missing.bin'), {
			statusCode: 404,
			code: 'FILE_NOT_FOUND',
		});
	} finally {
		await fs.rm(rootDirectory, { recursive: true, force: true });
	}
});

test('storage factory uses local provider and fails closed for unsupported providers', () => {
	const provider = getStorageProvider({ provider: 'local', rootDirectory: os.tmpdir() });
	assert.equal(provider.name, 'local');
	assert.equal(typeof provider.store, 'function');
	assert.equal(typeof provider.open, 'function');
	assert.equal(typeof provider.remove, 'function');
	assert.throws(() => getStorageProvider({ provider: 's3', bucket: '' }), { code: 'STORAGE_NOT_CONFIGURED' });
	assert.throws(() => getStorageProvider({ provider: 'ftp' }), { code: 'STORAGE_NOT_CONFIGURED' });
});

const s3Config = {
	bucket: 'cbcm-test-bucket',
	region: 'us-east-1',
	accessKeyId: 'test-access-key',
	secretAccessKey: 'test-secret-key',
};

const createMockS3Client = () => {
	const objects = new Map();
	const getCalls = [];
	return {
		objects,
		getCalls,
		send: async (command) => {
			if (command instanceof PutObjectCommand) {
				const key = command.input.Key;
				if (objects.has(key) && command.input.IfNoneMatch === '*') {
					const error = new Error('PreconditionFailed');
					error.name = 'PreconditionFailed';
					error.$metadata = { httpStatusCode: 412 };
					throw error;
				}
				const body = Buffer.from(command.input.Body);
				objects.set(key, { body, contentType: command.input.ContentType, size: body.length });
				return {};
			}
			if (command instanceof HeadObjectCommand) {
				const stored = objects.get(command.input.Key);
				if (!stored) {
					const error = new Error('NoSuchKey');
					error.name = 'NoSuchKey';
					error.$metadata = { httpStatusCode: 404 };
					throw error;
				}
				return { ContentLength: stored.size };
			}
			if (command instanceof GetObjectCommand) {
				getCalls.push(command.input);
				const stored = objects.get(command.input.Key);
				if (!stored) {
					const error = new Error('NoSuchKey');
					error.name = 'NoSuchKey';
					error.$metadata = { httpStatusCode: 404 };
					throw error;
				}
				if (command.input.Range) {
					const match = /^bytes=(\d+)-(\d+)$/.exec(command.input.Range);
					if (!match) throw new Error('Invalid mocked S3 Range');
					const start = Number(match[1]);
					const end = Number(match[2]);
					if (start >= stored.size) {
						const error = new Error('InvalidRange');
						error.name = 'InvalidRange';
						error.$metadata = { httpStatusCode: 416 };
						throw error;
					}
					const body = stored.body.subarray(start, end + 1);
					return {
						Body: Readable.from(body),
						ContentLength: body.length,
						ContentRange: `bytes ${start}-${start + body.length - 1}/${stored.size}`,
						$metadata: { httpStatusCode: 206 },
					};
				}
				return { Body: Readable.from(stored.body), ContentLength: stored.size };
			}
			if (command instanceof DeleteObjectCommand) {
				objects.delete(command.input.Key);
				return {};
			}
			throw new Error('Unsupported command');
		},
	};
};

test('s3 storage stores, opens, and deletes objects through the shared provider contract', async () => {
	const client = createMockS3Client();
	const provider = createS3StorageProvider({ ...s3Config, client });
	const body = Buffer.from('s3-resource-bytes');
	const stored = await provider.store({ body, mimeType: 'application/pdf' });
	assert.equal(provider.name, 's3');
	assert.match(stored.storageKey, /^[0-9a-f-]{36}\.pdf$/i);
	assert.equal(stored.sizeBytes, body.length);
	assert.equal(Object.prototype.hasOwnProperty.call(stored, 'url'), false);

	const opened = await provider.open(stored.storageKey);
	assert.equal(opened.sizeBytes, body.length);
	assert.deepEqual(await readStream(opened.stream), body);

	const removed = await provider.remove(stored.storageKey);
	assert.equal(removed.deleted, true);
	await assert.rejects(provider.open(stored.storageKey), { statusCode: 404, code: 'FILE_NOT_FOUND' });
});

test('s3 storage uses HeadObject and verifies the returned partial response', async () => {
	const client = createMockS3Client();
	const provider = createS3StorageProvider({ ...s3Config, client });
	const stored = await provider.store({ body: Buffer.from('0123456789'), mimeType: 'video/mp4' });
	const opened = await provider.open(stored.storageKey, {
		range: parseByteRangeHeader('bytes=2-5'),
	});

	assert.equal(client.getCalls.at(-1).Range, 'bytes=2-5');
	assert.equal(opened.sizeBytes, 4);
	assert.equal(opened.totalSizeBytes, 10);
	assert.deepEqual(opened.range, {
		start: 2,
		end: 5,
		totalSize: 10,
		sizeBytes: 4,
	});
	assert.deepEqual(await readStream(opened.stream), Buffer.from('2345'));
});

test('s3 storage generates unique keys, rejects traversal, and requires configuration', async () => {
	const client = createMockS3Client();
	const provider = createS3StorageProvider({ ...s3Config, client, keyPrefix: 'cbcm/' });
	const first = await provider.store({ body: Buffer.from('one'), mimeType: 'audio/mpeg' });
	const second = await provider.store({ body: Buffer.from('two'), mimeType: 'audio/mpeg' });
	assert.notEqual(first.storageKey, second.storageKey);
	assert.equal([...client.objects.keys()].every((key) => key.startsWith('cbcm/')), true);

	await assert.rejects(provider.open('../secret.txt'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
	await assert.rejects(provider.remove('/absolute/key'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
	await assert.rejects(provider.open('missing-object-key'), { statusCode: 404, code: 'FILE_NOT_FOUND' });
	assert.throws(() => createS3StorageProvider({ bucket: '', region: 'us-east-1', accessKeyId: 'x', secretAccessKey: 'y' }), {
		code: 'STORAGE_NOT_CONFIGURED',
	});
});
