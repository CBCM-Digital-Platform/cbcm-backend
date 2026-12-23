const cloudinary = require('cloudinary').v2;
const env = require('./env');
const AppError = require('../errors/app-error');

function isCloudinaryConfigured() {
	return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function cloudinaryMaxFileSizeBytes() {
	return env.CLOUDINARY_MAX_FILE_SIZE_MB * 1024 * 1024;
}

function getCloudinary() {
	if (!isCloudinaryConfigured()) {
		throw new AppError('Cloudinary storage is not configured.', 500, 'STORAGE_NOT_CONFIGURED');
	}
	cloudinary.config({
		cloud_name: env.CLOUDINARY_CLOUD_NAME,
		api_key: env.CLOUDINARY_API_KEY,
		api_secret: env.CLOUDINARY_API_SECRET,
		secure: env.CLOUDINARY_SECURE,
	});
	return cloudinary;
}

module.exports = {
	getCloudinary,
	isCloudinaryConfigured,
	cloudinaryMaxFileSizeBytes,
};
