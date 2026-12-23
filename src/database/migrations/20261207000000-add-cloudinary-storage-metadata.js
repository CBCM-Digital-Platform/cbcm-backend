'use strict';

// Cloudinary storage metadata: adds per-record provider identification and
// Cloudinary asset identifiers to uploaded_files so files stored under
// different providers (local, s3, cloudinary) can coexist. Also adds the
// minimum provider metadata needed to route certificate PDF lookups, since
// certificates.pdf_url stores an opaque storage key rather than a URL.
module.exports = {
	async up(queryInterface, Sequelize) {
		const uploadedFileColumns = await queryInterface.describeTable('uploaded_files');
		const newColumns = {
			storage_provider: { type: Sequelize.STRING(20), allowNull: true },
			cloudinary_public_id: { type: Sequelize.STRING(255), allowNull: true },
			cloudinary_asset_id: { type: Sequelize.STRING(255), allowNull: true },
			cloudinary_resource_type: { type: Sequelize.STRING(20), allowNull: true },
			cloudinary_secure_url: { type: Sequelize.TEXT, allowNull: true },
			cloudinary_format: { type: Sequelize.STRING(20), allowNull: true },
		};
		for (const [name, definition] of Object.entries(newColumns)) {
			if (!uploadedFileColumns[name]) {
				await queryInterface.addColumn('uploaded_files', name, definition);
			}
		}

		const certificateColumns = await queryInterface.describeTable('certificates');
		if (!certificateColumns.pdf_storage_provider) {
			await queryInterface.addColumn('certificates', 'pdf_storage_provider', {
				type: Sequelize.STRING(20),
				allowNull: true,
			});
		}
		if (!certificateColumns.pdf_resource_type) {
			await queryInterface.addColumn('certificates', 'pdf_resource_type', {
				type: Sequelize.STRING(20),
				allowNull: true,
			});
		}

		// Backfill legacy uploaded_files rows. Before this migration a single
		// global STORAGE_PROVIDER selected the backend for every record, so
		// existing rows were written by whichever provider was configured at
		// the time. Map the currently configured provider; 'cloudinary' (or an
		// unset value) cannot describe pre-Cloudinary rows, so fall back to
		// 'local', the development default. If a deployment contains S3-era
		// rows, run this migration while STORAGE_PROVIDER=s3 or update the
		// rows manually afterwards.
		const configured = String(process.env.STORAGE_PROVIDER || '').trim().toLowerCase();
		const legacyProvider = configured === 's3' ? 's3' : 'local';
		await queryInterface.sequelize.query(
			'UPDATE uploaded_files SET storage_provider = :provider WHERE storage_provider IS NULL',
			{ replacements: { provider: legacyProvider } }
		);
	},

	async down(queryInterface) {
		const uploadedFileColumns = await queryInterface.describeTable('uploaded_files');
		for (const name of [
			'cloudinary_format',
			'cloudinary_secure_url',
			'cloudinary_resource_type',
			'cloudinary_asset_id',
			'cloudinary_public_id',
			'storage_provider',
		]) {
			if (uploadedFileColumns[name]) {
				await queryInterface.removeColumn('uploaded_files', name);
			}
		}

		const certificateColumns = await queryInterface.describeTable('certificates');
		for (const name of ['pdf_resource_type', 'pdf_storage_provider']) {
			if (certificateColumns[name]) {
				await queryInterface.removeColumn('certificates', name);
			}
		}
	}
};
