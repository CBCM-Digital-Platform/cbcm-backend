'use strict';

// Item-level practical ratings. Each row records one mentor rating for one
// checklist item within a per-module practical result, with the checklist
// version snapshot so historical evaluations stay traceable after a
// checklist is updated or a newer version is published.
//
// Also adds points/percentage columns to assessment_practical_results so
// each procedure scope retains its official calculated result.
module.exports = {
	async up(queryInterface, Sequelize) {
		const tables = await queryInterface.showAllTables();
		if (!tables.includes('assessment_practical_item_results')) {
			await queryInterface.createTable('assessment_practical_item_results', {
				id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
				practical_result_id: { type: Sequelize.INTEGER, allowNull: false },
				assessment_id: { type: Sequelize.INTEGER, allowNull: false },
				module_id: { type: Sequelize.INTEGER, allowNull: true },
				procedure: { type: Sequelize.STRING, allowNull: false },
				practical_checklist_id: { type: Sequelize.INTEGER, allowNull: true },
				practical_checklist_version: { type: Sequelize.INTEGER, allowNull: true },
				checklist_item_id: { type: Sequelize.INTEGER, allowNull: false },
				rating: { type: Sequelize.STRING, allowNull: true },
				score: { type: Sequelize.INTEGER, allowNull: true },
				status: { type: Sequelize.STRING, allowNull: false, defaultValue: 'draft' },
				evaluated_by: { type: Sequelize.INTEGER, allowNull: true },
				evaluated_at: { type: Sequelize.DATE, allowNull: true },
				created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
				updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			});
		}

		const itemIndexes = await queryInterface.showIndex('assessment_practical_item_results');
		if (!itemIndexes.some((index) => index.name === 'uq_assessment_practical_item_results_item')) {
			await queryInterface.addIndex('assessment_practical_item_results', ['practical_result_id', 'checklist_item_id'], {
				unique: true,
				name: 'uq_assessment_practical_item_results_item',
			});
		}
		if (!itemIndexes.some((index) => index.name === 'idx_assessment_practical_item_results_assessment')) {
			await queryInterface.addIndex('assessment_practical_item_results', ['assessment_id'], {
				name: 'idx_assessment_practical_item_results_assessment',
			});
		}

		const constraintDefinitions = [
			['practical_result_id', 'assessment_practical_results', 'id', 'fk_apir_practical_result', 'CASCADE'],
			['assessment_id', 'assessments', 'id', 'fk_apir_assessment', 'CASCADE'],
			['module_id', 'learning_modules', 'id', 'fk_apir_module', 'SET NULL'],
			['practical_checklist_id', 'practical_checklists', 'id', 'fk_apir_checklist', 'SET NULL'],
			['checklist_item_id', 'practical_checklist_items', 'id', 'fk_apir_checklist_item', 'CASCADE'],
			['evaluated_by', 'users', 'id', 'fk_apir_evaluated_by', 'SET NULL'],
		];
		for (const [field, table, refField, name, onDelete] of constraintDefinitions) {
			try {
				await queryInterface.addConstraint('assessment_practical_item_results', {
					fields: [field],
					type: 'foreign key',
					name,
					references: { table, field: refField },
					onDelete,
					onUpdate: 'CASCADE',
				});
			} catch (error) {
				if (!/already exists|duplicate/i.test(error.message || '')) throw error;
			}
		}

		const resultTable = await queryInterface.describeTable('assessment_practical_results');
		for (const [column, type] of [
			['total_earned_points', Sequelize.INTEGER],
			['maximum_possible_points', Sequelize.INTEGER],
			['practical_percentage', Sequelize.FLOAT],
		]) {
			if (!resultTable[column]) {
				await queryInterface.addColumn('assessment_practical_results', column, {
					type,
					allowNull: true,
				});
			}
		}
	},

	async down(queryInterface) {
		// The new columns are nullable additions; dropping them is safe.
		// Item results are removed entirely — they are derived data that can
		// be recreated by re-submitting evaluations, and no legacy rows are
		// backfilled (old evaluations stored only aggregate scores).
		const resultTable = await queryInterface.describeTable('assessment_practical_results');
		for (const column of ['practical_percentage', 'maximum_possible_points', 'total_earned_points']) {
			if (resultTable[column]) {
				await queryInterface.removeColumn('assessment_practical_results', column);
			}
		}
		await queryInterface.dropTable('assessment_practical_item_results');
	},
};
