'use strict';

// Independent per-module practical evaluation results. Each row records the
// outcome of one practical checklist evaluation for an assessment, scoped by
// learning module and procedure so evaluations for different modules (or
// different procedures) never overwrite each other.
//
// Uniqueness is (assessment_id, COALESCE(module_id, 0), procedure):
// re-evaluating the same checklist scope updates the same row, while legacy
// module-less results stay in their own NULL bucket without inventing a module.
module.exports = {
	async up(queryInterface, Sequelize) {
		const tables = await queryInterface.showAllTables();
		if (!tables.includes('assessment_practical_results')) {
			await queryInterface.createTable('assessment_practical_results', {
				id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
				assessment_id: { type: Sequelize.INTEGER, allowNull: false },
				module_id: { type: Sequelize.INTEGER, allowNull: true },
				procedure: { type: Sequelize.STRING, allowNull: false },
				practical_checklist_id: { type: Sequelize.INTEGER, allowNull: true },
				practical_checklist_version: { type: Sequelize.INTEGER, allowNull: true },
				practical_score: { type: Sequelize.INTEGER, allowNull: true },
				practical_passed: { type: Sequelize.BOOLEAN, allowNull: true },
				status: { type: Sequelize.STRING, allowNull: false, defaultValue: 'draft' },
				evaluated_by: { type: Sequelize.INTEGER, allowNull: true },
				evaluated_at: { type: Sequelize.DATE, allowNull: true },
				submitted_at: { type: Sequelize.DATE, allowNull: true },
				created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
				updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			});
		}

		const indexes = await queryInterface.showIndex('assessment_practical_results');
		if (!indexes.some((index) => index.name === 'uq_assessment_practical_results_scope')) {
			await queryInterface.sequelize.query(`
				CREATE UNIQUE INDEX IF NOT EXISTS uq_assessment_practical_results_scope
				ON assessment_practical_results (assessment_id, COALESCE(module_id, 0), procedure)
			`);
		}

		const constraintDefinitions = [
			['assessment_id', 'assessments', 'id', 'fk_assessment_practical_results_assessment_id', 'CASCADE'],
			['module_id', 'learning_modules', 'id', 'fk_assessment_practical_results_module_id', 'SET NULL'],
			['practical_checklist_id', 'practical_checklists', 'id', 'fk_assessment_practical_results_checklist_id', 'SET NULL'],
			['evaluated_by', 'users', 'id', 'fk_assessment_practical_results_evaluated_by', 'SET NULL'],
		];
		for (const [field, table, refField, name, onDelete] of constraintDefinitions) {
			try {
				await queryInterface.addConstraint('assessment_practical_results', {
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

		// Backfill existing practical evaluations into per-module results.
		// module_id is derived through the checklist; legacy module-less
		// checklists keep module_id NULL. Existing assessment columns are
		// left untouched as the compatibility mirror.
		await queryInterface.sequelize.query(`
			INSERT INTO assessment_practical_results (
				assessment_id, module_id, procedure,
				practical_checklist_id, practical_checklist_version,
				practical_score, practical_passed, status,
				evaluated_by, evaluated_at, submitted_at,
				created_at, updated_at
			)
			SELECT
				a.id,
				pc.module_id,
				pc.procedure,
				a.practical_checklist_id,
				a.practical_checklist_version,
				a.practical_score,
				a.practical_passed,
				'submitted',
				a.practical_assessed_by,
				a.practical_assessed_at,
				a.practical_assessed_at,
				CURRENT_TIMESTAMP,
				CURRENT_TIMESTAMP
			FROM assessments a
			JOIN practical_checklists pc ON pc.id = a.practical_checklist_id
			WHERE a.practical_checklist_id IS NOT NULL
			  AND NOT EXISTS (
				SELECT 1 FROM assessment_practical_results r
				WHERE r.assessment_id = a.id
				  AND COALESCE(r.module_id, 0) = COALESCE(pc.module_id, 0)
				  AND r.procedure = pc.procedure
			  )
		`);
	},

	async down(queryInterface) {
		// Dropping the table removes per-module results and the backfilled
		// copies. The legacy assessment.practical_* columns still hold the
		// most recent evaluation, so no historical data is lost entirely.
		await queryInterface.dropTable('assessment_practical_results');
	},
};
