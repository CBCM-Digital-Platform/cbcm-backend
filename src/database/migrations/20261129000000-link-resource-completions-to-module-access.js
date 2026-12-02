'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		const progressColumns = await queryInterface.describeTable('learning_module_progress');
		if (!progressColumns.access_revoked_at) {
			await queryInterface.addColumn('learning_module_progress', 'access_revoked_at', {
				type: Sequelize.DATE,
				allowNull: true,
			});
		}
		if (!progressColumns.access_revoked_by) {
			await queryInterface.addColumn('learning_module_progress', 'access_revoked_by', {
				type: Sequelize.INTEGER,
				allowNull: true,
				references: { model: 'users', key: 'id' },
				onUpdate: 'CASCADE',
				onDelete: 'SET NULL',
			});
		}
		const columns = await queryInterface.describeTable('resource_assignments');
		if (!columns.module_access_progress_id) {
			await queryInterface.addColumn('resource_assignments', 'module_access_progress_id', {
				type: Sequelize.INTEGER,
				allowNull: true,
				references: { model: 'learning_module_progress', key: 'id' },
				onUpdate: 'CASCADE',
				onDelete: 'RESTRICT',
			});
		}
		const indexes = await queryInterface.showIndex('resource_assignments');
		if (!indexes.some((index) => index.name === 'idx_resource_assignments_module_access_progress')) {
			await queryInterface.addIndex('resource_assignments', ['module_access_progress_id'], {
				name: 'idx_resource_assignments_module_access_progress',
			});
		}
	},

	async down() {
		throw new Error('This migration is intentionally irreversible to preserve module access completion history.');
	},
};
