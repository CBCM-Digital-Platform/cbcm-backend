'use strict';

const initialContent = require('../../constants/landing-page-defaults');

module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable('landing_page_contents', {
			id: { type: Sequelize.INTEGER, primaryKey: true },
			content: { type: Sequelize.JSON, allowNull: false },
			updated_by: {
				type: Sequelize.INTEGER,
				allowNull: true,
				references: { model: 'users', key: 'id' },
				onUpdate: 'CASCADE',
				onDelete: 'SET NULL',
			},
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});
		await queryInterface.bulkInsert('landing_page_contents', [{
			id: 1,
			content: JSON.stringify(initialContent),
			updated_by: null,
			created_at: new Date(),
			updated_at: new Date(),
		}]);
	},

	async down(queryInterface) {
		await queryInterface.dropTable('landing_page_contents');
	},
};
