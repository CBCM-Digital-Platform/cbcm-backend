const { Readable } = require('node:stream');
const AppError = require('../errors/app-error');
const env = require('../config/env');
const { getCloudinary, cloudinaryMaxFileSizeBytes } = require('../config/cloudinary');
const { createStorageKey } = require('./local-storage.provider');

const CONTEXT_FOLDERS = Object.freeze({
	resource: 'resources',
	resources: 'resources',
	'ai-knowledge': 'ai-knowledge',
	'ai-document': 'ai-knowledge',
	'assessment': 'assessments',
	'assessment-evidence': 'assessments',
	'practical-checklist': 'practical-checklists',
	'practical-checklists': 'practical-checklists',
	guide: 'guides',
	'guides': 'guides',
	'user-guide': 'guides',
	message: 'messages',
	'messages': 'messages',
	'ai-message': 'messages',
	certificate: 'certificates',
	certificates: 'certificates',
});

const SAFE_FOLDER_SEGMENT = /^[a-z0-9][a-z0-9-]{0,49}$/;

function storageFailure(error, fallbackMessage) {
	if (error instanceof AppError) return error;
	return new AppError(fallbackMessage, 500, 'STORAGE_ERROR');
}

function folderForContext(context) {
	const key = String(context || '').trim().toLowerCase();
	if (CONTEXT_FOLDERS[key]) return `CBCM/${CONTEXT_FOLDERS[key]}`;
	if (SAFE_FOLDER_SEGMENT.test(key)) return `CBCM/${key}`;
	return 'CBCM/other';
}

function assertPublicId(publicId) {
	if (typeof publicId !== 'string' || !publicId.trim()) {
		throw new AppError('A valid storage key is required.', 400, 'VALIDATION_ERROR');
	}
	const id = publicId.trim();
	if (
		id.includes('\0')
		|| id.includes('..')
		|| id.includes('\\')
		|| id.startsWith('/')
		|| id.endsWith('/')
		|| id.includes('//')
	) {
		throw new AppError('The storage key is invalid.', 400, 'INVALID_STORAGE_KEY');
	}
	return id;
}

function resourceTypeForMime(mimeType) {
	const mime = String(mimeType || '').toLowerCase();
	if (mime.startsWith('video/') || mime.startsWith('audio/')) return 'video';
	if (mime.startsWith('image/')) return 'image';
	// Documents (PDF, PPT/PPTX, DOCX, ...) must be stored as raw assets:
	// Cloudinary classifies PDFs as "image", but authenticated image delivery
	// only serves derived formats (png/jpg) — never the original bytes.
	return 'raw';
}

function deliveryOptions({ resourceType, format, secure }) {
	const options = {
		resource_type: resourceType || 'image',
		type: 'authenticated',
		sign_url: true,
		secure,
	};
	if (format) options.format = format;
	return options;
}

function createCloudinaryStorageProvider(options = {}) {
	const client = options.client || null;
	const secure = options.secure ?? env.CLOUDINARY_SECURE;
	const maxBytes = options.maxFileSizeBytes ?? cloudinaryMaxFileSizeBytes();
	const fetchImpl = options.fetchImpl || globalThis.fetch;

	function sdk() {
		if (client) return client;
		return getCloudinary();
	}

	async function store({ body, mimeType, context } = {}) {
		if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) {
			throw new AppError('File contents are required.', 400, 'VALIDATION_ERROR');
		}
		const buffer = Buffer.from(body);
		if (!buffer.length) {
			throw new AppError('File contents are required.', 400, 'VALIDATION_ERROR');
		}
		const uploadMaxBytes = Math.min(Number(env.UPLOAD_MAX_BYTES) || maxBytes, maxBytes);
		if (buffer.length > uploadMaxBytes) {
			throw new AppError('The uploaded file exceeds the maximum allowed size.', 400, 'FILE_TOO_LARGE');
		}

		const sdkClient = sdk();
		const generatedKey = createStorageKey(mimeType);
		const publicId = generatedKey.replace(/\.[^.]+$/, '');
		const folder = folderForContext(context);

		let result;
		try {
			result = await new Promise((resolve, reject) => {
				const uploadStream = sdkClient.uploader.upload_stream({
					resource_type: resourceTypeForMime(mimeType),
					type: 'authenticated',
					folder,
					public_id: publicId,
					use_filename: false,
					unique_filename: false,
					overwrite: false,
				}, (error, uploadResult) => (error ? reject(error) : resolve(uploadResult)));
				Readable.from(buffer).pipe(uploadStream);
			});
		} catch (error) {
			throw storageFailure(error, 'Unable to store the uploaded file.');
		}

		return {
			storageKey: result?.public_id || `${folder}/${publicId}`,
			publicId: result?.public_id || `${folder}/${publicId}`,
			sizeBytes: Number(result?.bytes ?? buffer.length),
			mimeType: mimeType || null,
			provider: 'cloudinary',
			assetId: result?.asset_id || null,
			resourceType: result?.resource_type || null,
			secureUrl: result?.secure_url || null,
			format: result?.format || null,
		};
	}

	async function open(storageKey, { resourceType, format } = {}) {
		const publicId = assertPublicId(storageKey);
		const sdkClient = sdk();

		let url;
		try {
			url = sdkClient.url(publicId, deliveryOptions({ resourceType, format, secure }));
		} catch (error) {
			throw storageFailure(error, 'Unable to read the stored file.');
		}

		let response;
		try {
			response = await fetchImpl(url);
		} catch (error) {
			throw storageFailure(error, 'Unable to read the stored file.');
		}
		if (response?.status === 404) {
			throw new AppError('The requested file was not found.', 404, 'FILE_NOT_FOUND');
		}
		if (!response || !response.ok || !response.body) {
			throw new AppError('Unable to read the stored file.', 500, 'STORAGE_ERROR');
		}
		return {
			storageKey: publicId,
			sizeBytes: Number(response.headers?.get?.('content-length') || 0),
			stream: Readable.fromWeb(response.body),
		};
	}

	async function remove(storageKey, { resourceType } = {}) {
		const publicId = assertPublicId(storageKey);
		const sdkClient = sdk();
		let result;
		try {
			result = await sdkClient.uploader.destroy(publicId, {
				resource_type: resourceType || 'image',
				type: 'authenticated',
				invalidate: true,
			});
		} catch (error) {
			throw storageFailure(error, 'Unable to delete the stored file.');
		}
		if (result?.result === 'not found') {
			throw new AppError('The requested file was not found.', 404, 'FILE_NOT_FOUND');
		}
		if (result?.result !== 'ok') {
			throw new AppError('Unable to delete the stored file.', 500, 'STORAGE_ERROR');
		}
		return { storageKey: publicId, deleted: true };
	}

	return {
		name: 'cloudinary',
		store,
		open,
		remove,
	};
}

module.exports = {
	createCloudinaryStorageProvider,
	folderForContext,
};
