'use strict';

// Enforces the business rule that a facility may have at most one active
// facility administrator. The application layer rejects duplicates with a
// friendly 409 before this index is reached; the partial unique index is the
// database-level guarantee against races.
//
// NOTE: this index only counts ACTIVE facility admins, matching the
// application check in auth.service.js. Suspended/inactive facility admins do
// not block a replacement. Facilities that already contain multiple ACTIVE
// facility admins must be cleaned up before this migration can be applied.
module.exports = {
	async up(queryInterface) {
		await queryInterface.sequelize.query(`
			CREATE UNIQUE INDEX IF NOT EXISTS users_one_active_facility_admin_per_facility
			ON users (facility_id)
			WHERE role = 'facility_admin'
			  AND status = 'active'
			  AND facility_id IS NOT NULL
		`);
	},

	async down(queryInterface) {
		await queryInterface.sequelize.query(
			'DROP INDEX IF EXISTS users_one_active_facility_admin_per_facility'
		);
	},
};
