'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.sequelize.transaction(async (transaction) => {
			await queryInterface.createTable('exam_post_test_access_grants', {
				id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
				exam_id: { type: Sequelize.INTEGER, allowNull: false },
				mentee_id: { type: Sequelize.INTEGER, allowNull: false },
				mentor_id: { type: Sequelize.INTEGER, allowNull: false },
				facility_id: { type: Sequelize.INTEGER, allowNull: false },
				cycle_id: { type: Sequelize.INTEGER, allowNull: false },
				thematic_area_id: { type: Sequelize.INTEGER, allowNull: false },
				granted_at: { type: Sequelize.DATE, allowNull: false },
				created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
				updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			}, { transaction });

			for (const [field, table, name] of [
				['exam_id', 'exams', 'fk_exam_post_test_access_grants_exam'],
				['mentee_id', 'users', 'fk_exam_post_test_access_grants_mentee'],
				['mentor_id', 'users', 'fk_exam_post_test_access_grants_mentor'],
				['facility_id', 'facilities', 'fk_exam_post_test_access_grants_facility'],
				['cycle_id', 'mentorship_cycles', 'fk_exam_post_test_access_grants_cycle'],
				['thematic_area_id', 'thematic_areas', 'fk_exam_post_test_access_grants_thematic_area'],
			]) {
				await queryInterface.addConstraint('exam_post_test_access_grants', {
					fields: [field],
					type: 'foreign key',
					name,
					references: { table, field: 'id' },
					onUpdate: 'CASCADE',
					onDelete: 'RESTRICT',
					transaction,
				});
			}

			await queryInterface.addIndex('exam_post_test_access_grants', ['exam_id', 'mentee_id'], {
				unique: true,
				name: 'uq_exam_post_test_access_grants_exam_mentee',
				transaction,
			});
			await queryInterface.addIndex('exam_post_test_access_grants', ['mentor_id', 'granted_at'], {
				name: 'idx_exam_post_test_access_grants_mentor_granted_at',
				transaction,
			});
		});
	},

	async down(queryInterface) {
		await queryInterface.sequelize.transaction(async (transaction) => {
			await queryInterface.dropTable('exam_post_test_access_grants', { transaction });
		});
	},
};
