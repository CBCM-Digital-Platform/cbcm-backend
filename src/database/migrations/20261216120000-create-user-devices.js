'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		const tables = await queryInterface.showAllTables();
		if (!tables.includes('user_devices')) {
			await queryInterface.createTable('user_devices', {
				id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
				user_id: {
					type: Sequelize.INTEGER,
					allowNull: false,
					references: { model: 'users', key: 'id' },
					onUpdate: 'CASCADE',
					onDelete: 'CASCADE',
				},
				fcm_token: { type: Sequelize.TEXT, allowNull: false },
				device_type: { type: Sequelize.STRING, allowNull: false },
				created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
				updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			});
		}

		const indexes = await queryInterface.showIndex('user_devices');
		if (!indexes.some((index) => index.name === 'uq_user_devices_fcm_token')) {
			await queryInterface.addIndex('user_devices', ['fcm_token'], {
				name: 'uq_user_devices_fcm_token',
				unique: true,
			});
		}
		if (!indexes.some((index) => index.name === 'idx_user_devices_user_id')) {
			await queryInterface.addIndex('user_devices', ['user_id'], {
				name: 'idx_user_devices_user_id',
			});
		}
	},

	async down(queryInterface) {
		const tables = await queryInterface.showAllTables();
		if (tables.includes('user_devices')) await queryInterface.dropTable('user_devices');
	},
};
