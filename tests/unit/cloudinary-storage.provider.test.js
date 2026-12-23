process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@127.0.0.1:5432/cbcm_test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Writable } = require('node:stream');
const {
	createCloudinaryStorageProvider,
	folderForContext,
} = require('../../src/providers/cloudinary-storage.provider');
const storage = require('../../src/providers/storage.provider');
const repository = require('../../src/repositories/uploads.repository');
const service = require('../../src/services/uploads.service');
const { parseByteRangeHeader } = require('../../src/utils/http-range.util');

const readStream = async (stream) => {
	const chunks = [];
	for await (const chunk of stream) chunks.push(chunk);
	return Buffer.concat(chunks);
};

function fakeCloudinaryClient({ uploadResult, destroyResult, uploadError, destroyError, urlImpl } = {}) {
	const calls = { upload: [], destroy: [], url: [] };
	return {
		calls,
		uploader: {
			upload_stream: (options, done) => {
				calls.upload.push({ options });
				let bytes = 0;
				return new Writable({
					write(chunk, encoding, callback) {
						bytes += chunk.length;
						callback();
					},
					final(callback) {
						if (uploadError) {
							done(uploadError);
							return callback();
						}
						done(null, {
							public_id: `${options.folder}/${options.public_id}`,
							asset_id: 'asset-123',
							resource_type: 'image',
							format: 'pdf',
							bytes,
							secure_url: 'https://res.cloudinary.com/demo/image/authenticated/s--sig--/v1/demo.pdf',
							...uploadResult,
						});
						callback();
					},
				});
			},
		destroy: async (publicId, options) => {
			calls.destroy.push({ publicId, options });
			if (destroyError) throw destroyError;
			return destroyResult || { result: 'ok' };
		},
	},
	url: (publicId, options) => {
		calls.url.push({ publicId, options });
		return urlImpl
			? urlImpl(publicId, options)
			: `https://res.cloudinary.com/demo/${options.resource_type}/upload/s--sig--/v1/${publicId}`;
	},
};
}

const okFetch = async () => ({
	ok: true,
	status: 200,
	headers: { get: (name) => (name === 'content-length' ? '4' : null) },
	body: new Response('data').body,
});

const providerWith = (client, extra = {}) => createCloudinaryStorageProvider({
	client,
	fetchImpl: extra.fetchImpl || okFetch,
	maxFileSizeBytes: extra.maxFileSizeBytes,
});

test('cloudinary provider stores a PDF as an authenticated raw asset in a mapped folder', async () => {
	const client = fakeCloudinaryClient({
		uploadResult: {
			asset_id: 'asset-123',
			resource_type: 'raw',
			format: 'pdf',
			secure_url: 'https://res.cloudinary.com/demo/raw/authenticated/s--sig--/v1/demo.pdf',
		},
	});
	const provider = providerWith(client);
	const body = Buffer.from('%PDF-1.4 fake');

	const stored = await provider.store({ body, mimeType: 'application/pdf', context: 'resource' });

	assert.equal(client.calls.upload.length, 1);
	const { options } = client.calls.upload[0];
	assert.equal(options.resource_type, 'raw');
	assert.equal(options.type, 'authenticated');
	assert.equal(options.folder, 'CBCM/resources');
	assert.match(options.public_id, /^[0-9a-f-]{36}$/);
	assert.equal(options.use_filename, false);
	assert.equal(options.unique_filename, false);
	assert.equal(options.overwrite, false);

	assert.equal(stored.provider, 'cloudinary');
	assert.equal(stored.storageKey, 'CBCM/resources/' + options.public_id);
	assert.equal(stored.publicId, stored.storageKey);
	assert.equal(stored.assetId, 'asset-123');
	assert.equal(stored.resourceType, 'raw');
	assert.equal(stored.format, 'pdf');
	assert.equal(stored.sizeBytes, body.length);
});

test('cloudinary provider picks resource_type from mime type', async () => {
	const cases = [
		['application/pdf', 'raw'],
		['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'raw'],
		['video/mp4', 'video'],
		['audio/mpeg', 'video'],
		['image/png', 'image'],
	];
	for (const [mimeType, expected] of cases) {
		const client = fakeCloudinaryClient();
		const provider = providerWith(client);
		await provider.store({ body: Buffer.from('x'), mimeType });
		assert.equal(client.calls.upload[0].options.resource_type, expected, mimeType);
	}
});

test('cloudinary provider maps contexts to controlled folders and rejects unsafe ones', async () => {
	assert.equal(folderForContext('resource'), 'CBCM/resources');
	assert.equal(folderForContext('ai-knowledge'), 'CBCM/ai-knowledge');
	assert.equal(folderForContext('certificates'), 'CBCM/certificates');
	assert.equal(folderForContext('assessment-evidence'), 'CBCM/assessments');
	assert.equal(folderForContext('custom-safe'), 'CBCM/custom-safe');
	assert.equal(folderForContext('bad context!'), 'CBCM/other');
	assert.equal(folderForContext(undefined), 'CBCM/other');
});

test('cloudinary provider enforces the configured maximum file size', async () => {
	const client = fakeCloudinaryClient();
	const provider = providerWith(client, { maxFileSizeBytes: 8 });
	await assert.rejects(
		provider.store({ body: Buffer.alloc(16), mimeType: 'application/pdf' }),
		{ statusCode: 400, code: 'FILE_TOO_LARGE' }
	);
	assert.equal(client.calls.upload.length, 0);
});

test('cloudinary provider validates store input and maps upload failures', async () => {
	const client = fakeCloudinaryClient();
	const provider = providerWith(client);
	await assert.rejects(provider.store({ body: null, mimeType: 'application/pdf' }), { code: 'VALIDATION_ERROR' });
	await assert.rejects(provider.store({ body: Buffer.alloc(0), mimeType: 'application/pdf' }), { code: 'VALIDATION_ERROR' });

	const failing = providerWith(fakeCloudinaryClient({ uploadError: new Error('cloud down') }));
	await assert.rejects(
		failing.store({ body: Buffer.from('x'), mimeType: 'application/pdf' }),
		{ statusCode: 500, code: 'STORAGE_ERROR' }
	);
});

test('cloudinary provider opens an authenticated asset through a signed URL and streams it', async () => {
	const client = fakeCloudinaryClient();
	const fetched = [];
	const provider = providerWith(client, {
		fetchImpl: async (url) => {
			fetched.push(url);
			return okFetch();
		},
	});

	const opened = await provider.open('CBCM/resources/abc-123', { resourceType: 'raw', format: 'pptx' });

	assert.equal(client.calls.url.length, 1);
	const urlOptions = client.calls.url[0].options;
	assert.equal(urlOptions.resource_type, 'raw');
	assert.equal(urlOptions.type, 'authenticated');
	assert.equal(urlOptions.sign_url, true);
	assert.equal(urlOptions.format, 'pptx');
	assert.equal(fetched.length, 1);
	assert.equal(opened.sizeBytes, 4);
	assert.deepEqual(await readStream(opened.stream), Buffer.from('data'));
});

test('cloudinary forwards a single range and validates the upstream partial response', async () => {
	const client = fakeCloudinaryClient();
	let fetchOptions;
	const provider = providerWith(client, {
		fetchImpl: async (_url, options) => {
			fetchOptions = options;
			return {
				ok: true,
				status: 206,
				headers: {
					get: (name) => ({
						'content-length': '3',
						'content-range': 'bytes 3-5/6',
					})[name] || null,
				},
				body: new Response('345').body,
			};
		},
	});

	const opened = await provider.open('CBCM/resources/video', {
		resourceType: 'video',
		range: parseByteRangeHeader('bytes=-3'),
	});

	assert.equal(fetchOptions.headers.Range, 'bytes=-3');
	assert.equal(opened.sizeBytes, 3);
	assert.equal(opened.totalSizeBytes, 6);
	assert.deepEqual(opened.range, { start: 3, end: 5, totalSize: 6, sizeBytes: 3 });
	assert.deepEqual(await readStream(opened.stream), Buffer.from('345'));
});

test('cloudinary does not serve a full response when the upstream ignores Range', async () => {
	const provider = providerWith(fakeCloudinaryClient(), {
		fetchImpl: async () => ({
			ok: true,
			status: 200,
			headers: { get: () => '6' },
			body: new Response('123456').body,
		}),
	});
	await assert.rejects(
		provider.open('CBCM/resources/video', {
			range: parseByteRangeHeader('bytes=0-2'),
		}),
		{ statusCode: 502, code: 'RANGE_NOT_SUPPORTED' }
	);
});

test('cloudinary maps upstream unsatisfiable ranges with the reported entity size', async () => {
	const provider = providerWith(fakeCloudinaryClient(), {
		fetchImpl: async () => ({
			ok: false,
			status: 416,
			headers: { get: () => 'bytes */6' },
			body: null,
		}),
	});
	await assert.rejects(
		provider.open('CBCM/resources/video', {
			range: parseByteRangeHeader('bytes=6-'),
		}),
		{ statusCode: 416, code: 'RANGE_NOT_SATISFIABLE', rangeSize: 6 }
	);
});

test('cloudinary provider open maps missing assets, remote failures, and invalid keys', async () => {
	const provider = providerWith(fakeCloudinaryClient(), {
		fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null }, body: null }),
	});
	await assert.rejects(provider.open('CBCM/resources/missing'), { statusCode: 404, code: 'FILE_NOT_FOUND' });

	const failing = providerWith(fakeCloudinaryClient(), {
		fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => null }, body: null }),
	});
	await assert.rejects(failing.open('CBCM/resources/x'), { statusCode: 500, code: 'STORAGE_ERROR' });

	const networkDown = providerWith(fakeCloudinaryClient(), {
		fetchImpl: async () => { throw new Error('socket hangup'); },
	});
	await assert.rejects(networkDown.open('CBCM/resources/x'), { statusCode: 500, code: 'STORAGE_ERROR' });

	await assert.rejects(provider.open('../escape'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
	await assert.rejects(provider.open('a//b'), { statusCode: 400, code: 'INVALID_STORAGE_KEY' });
});

test('cloudinary provider removes assets with authenticated resource type and maps results', async () => {
	const client = fakeCloudinaryClient();
	const provider = providerWith(client);
	const removed = await provider.remove('CBCM/resources/abc', { resourceType: 'video' });
	assert.equal(removed.deleted, true);
	assert.equal(client.calls.destroy[0].publicId, 'CBCM/resources/abc');
	assert.equal(client.calls.destroy[0].options.resource_type, 'video');
	assert.equal(client.calls.destroy[0].options.type, 'authenticated');

	const missing = providerWith(fakeCloudinaryClient({ destroyResult: { result: 'not found' } }));
	await assert.rejects(missing.remove('CBCM/resources/gone'), { statusCode: 404, code: 'FILE_NOT_FOUND' });

	const failed = providerWith(fakeCloudinaryClient({ destroyResult: { result: 'error' } }));
	await assert.rejects(failed.remove('CBCM/resources/x'), { statusCode: 500, code: 'STORAGE_ERROR' });

	const throwing = providerWith(fakeCloudinaryClient({ destroyError: new Error('api down') }));
	await assert.rejects(throwing.remove('CBCM/resources/x'), { statusCode: 500, code: 'STORAGE_ERROR' });
});

test('storage provider routing selects local, s3, and cloudinary by name', () => {
	assert.equal(storage.getStorageProvider({ provider: 'local' }).name, 'local');
	assert.equal(storage.getStorageProvider({ provider: 'cloudinary' }).name, 'cloudinary');
	assert.throws(() => storage.getStorageProvider({ provider: 'ftp' }), { code: 'STORAGE_NOT_CONFIGURED' });
});

test('per-record provider resolution prefers storage_provider, detects cloudinary ids, and falls back', () => {
	const env = require('../../src/config/env');
	const originalProvider = env.STORAGE_PROVIDER;
	env.STORAGE_PROVIDER = 'local';
	try {
		assert.equal(storage.providerNameForRecord({ storage_provider: 's3' }), 's3');
		assert.equal(storage.providerNameForRecord({ storageProvider: 'cloudinary' }), 'cloudinary');
		assert.equal(storage.providerNameForRecord({ cloudinary_public_id: 'CBCM/resources/x' }), 'cloudinary');
		assert.equal(storage.providerNameForRecord({ storage_key: 'plain-file.pdf' }), 'local');
		const s3Options = { bucket: 'b', region: 'r', accessKeyId: 'k', secretAccessKey: 's', client: {} };
		assert.equal(storage.getStorageProviderForRecord({ storage_provider: 's3' }, s3Options).name, 's3');
		assert.equal(storage.getStorageProviderForRecord({ storage_provider: 'cloudinary' }).name, 'cloudinary');
		assert.equal(storage.getStorageProviderForRecord({ storage_key: 'legacy.pdf' }).name, 'local');
		assert.throws(
			() => storage.getStorageProviderForRecord({ storage_provider: 'bogus' }),
			{ code: 'STORAGE_NOT_CONFIGURED' }
		);
	} finally {
		env.STORAGE_PROVIDER = originalProvider;
	}
});

test('upload service persists cloudinary metadata and compensates on database failure', async () => {
	const originals = {
		getStorageProvider: storage.getStorageProvider,
		create: repository.create,
	};
	const client = fakeCloudinaryClient({
		uploadResult: {
			public_id: 'CBCM/resources/uuid-1',
			asset_id: 'asset-9',
			resource_type: 'video',
			format: 'mp4',
			bytes: 12,
			secure_url: 'https://res.cloudinary.com/demo/video/authenticated/s--sig--/v1/x.mp4',
		},
	});
	const removed = [];
	const provider = providerWith(client);
	provider.remove = async (key, opts) => {
		removed.push({ key, opts });
		return { storageKey: key, deleted: true };
	};
	storage.getStorageProvider = () => provider;
	const createdRows = [];
	repository.create = async (data) => {
		createdRows.push(data);
		return { id: 77, ...data };
	};
	try {
		const created = await service.createUpload({
			actor: { id: 3, role: 'admin' },
			upload: { body: Buffer.from('video-bytes'), mimeType: 'video/mp4', originalName: 'clip.mp4' },
			context: 'resource',
		});
		assert.equal(created.id, 77);

		assert.equal(createdRows.length, 1);
		const row = createdRows[0];
		assert.equal(row.storage_provider, 'cloudinary');
		assert.equal(row.storage_key, 'CBCM/resources/uuid-1');
		assert.equal(row.cloudinary_public_id, 'CBCM/resources/uuid-1');
		assert.equal(row.cloudinary_asset_id, 'asset-9');
		assert.equal(row.cloudinary_resource_type, 'video');
		assert.equal(row.cloudinary_format, 'mp4');
		assert.equal(row.cloudinary_secure_url, 'https://res.cloudinary.com/demo/video/authenticated/s--sig--/v1/x.mp4');

		repository.create = async () => { throw new Error('db-down'); };
		await assert.rejects(
			service.createUpload({
				actor: { id: 3, role: 'admin' },
				upload: { body: Buffer.from('video-bytes'), mimeType: 'video/mp4' },
				context: 'resource',
			}),
			{ message: 'db-down' }
		);
		assert.equal(removed.length, 1);
		assert.equal(removed[0].key, 'CBCM/resources/uuid-1');
		assert.equal(removed[0].opts.resourceType, 'video');
	} finally {
		Object.assign(storage, { getStorageProvider: originals.getStorageProvider });
		Object.assign(repository, { create: originals.create });
	}
});
