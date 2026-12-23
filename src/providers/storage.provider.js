const env = require('../config/env');
const AppError = require('../errors/app-error');
const { createLocalStorageProvider } = require('./local-storage.provider');
const { createS3StorageProvider } = require('./s3-storage.provider');
const { createCloudinaryStorageProvider } = require('./cloudinary-storage.provider');

const PROVIDER_NAMES = Object.freeze(['local', 's3', 'cloudinary']);

function normalizeProviderName(value) {
	return String(value || '').trim().toLowerCase();
}

function getStorageProvider(options = {}) {
	const provider = normalizeProviderName(options.provider || env.STORAGE_PROVIDER || 'local');
	if (provider === 'local') {
		return createLocalStorageProvider(options);
	}
	if (provider === 's3') {
		return createS3StorageProvider(options);
	}
	if (provider === 'cloudinary') {
		return createCloudinaryStorageProvider(options);
	}
	throw new AppError(
		`Unsupported storage provider "${provider}". Use STORAGE_PROVIDER=local, STORAGE_PROVIDER=s3, or STORAGE_PROVIDER=cloudinary.`,
		500,
		'STORAGE_NOT_CONFIGURED'
	);
}

function providerNameForRecord(record) {
	const recorded = normalizeProviderName(record?.storage_provider ?? record?.storageProvider);
	if (recorded) return recorded;
	if (record?.cloudinary_public_id || record?.cloudinaryPublicId) return 'cloudinary';
	return normalizeProviderName(env.STORAGE_PROVIDER || 'local');
}

function getStorageProviderForRecord(record, options = {}) {
	// Delegate through the exported function so tests that stub
	// getStorageProvider keep intercepting every provider lookup.
	return module.exports.getStorageProvider({ ...options, provider: providerNameForRecord(record) });
}

module.exports = {
	PROVIDER_NAMES,
	getStorageProvider,
	providerNameForRecord,
	getStorageProviderForRecord,
};
