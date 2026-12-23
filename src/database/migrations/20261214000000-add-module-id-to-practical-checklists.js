'use strict';

// Practical checklists are scoped to a learning module in addition to the
// thematic area. Existing rows keep module_id = NULL and remain valid
// thematic-area-scoped templates.
module.exports = {
	async up(queryInterface, Sequelize) {
		const table = await queryInterface.describeTable('practical_checklists');
		if (!table.module_id) {
			await queryInterface.addColumn('practical_checklists', 'module_id', {
				type: Sequelize.INTEGER,
				allowNull: true,
			});
		}

		const indexes = await queryInterface.showIndex('practical_checklists');
		if (!indexes.some((index) => index.name === 'idx_practical_checklists_module_id')) {
			await queryInterface.addIndex('practical_checklists', ['module_id'], {
				name: 'idx_practical_checklists_module_id',
			});
		}

		try {
			await queryInterface.addConstraint('practical_checklists', {
				fields: ['module_id'],
				type: 'foreign key',
				name: 'fk_practical_checklists_module_id_learning_modules',
				references: { table: 'learning_modules', field: 'id' },
				onDelete: 'SET NULL',
				onUpdate: 'CASCADE',
			});
		} catch (error) {
			if (!/already exists|duplicate/i.test(error.message || '')) throw error;
		}

		// Version uniqueness is scoped per module. COALESCE keeps legacy
		// module-less rows grouped together so the previous guarantee still
		// holds for them (Postgres treats NULLs as distinct in unique indexes).
		const scopedIndex = indexes.find((index) => index.name === 'uq_practical_checklists_scope_version');
		if (scopedIndex) {
			await queryInterface.removeIndex('practical_checklists', 'uq_practical_checklists_scope_version');
		}
		await queryInterface.sequelize.query(`
			CREATE UNIQUE INDEX IF NOT EXISTS uq_practical_checklists_scope_version
			ON practical_checklists (thematic_area_id, COALESCE(module_id, 0), procedure, version)
		`);
	},

	async down(queryInterface) {
		// Restoring the original 3-column unique index is only possible when
		// no module-scoped rows share a (thematic_area_id, procedure, version)
		// combination. Once per-module checklists exist with duplicate
		// procedure/version pairs, that rollback is impossible without
		// deleting data, so we skip the index restore instead of failing.
		const [conflicts] = await queryInterface.sequelize.query(`
			SELECT COUNT(*) AS count FROM (
				SELECT thematic_area_id, procedure, version
				FROM practical_checklists
				WHERE module_id IS NOT NULL
				GROUP BY thematic_area_id, procedure, version
				HAVING COUNT(*) > 1
			) dup
		`);
		const hasConflicts = Number(conflicts[0]?.count || 0) > 0;
		if (hasConflicts) {
			console.warn(
				'Rollback of 20261214000000-add-module-id-to-practical-checklists: ' +
				'skipping restore of uq_practical_checklists_scope_version because ' +
				'module-scoped duplicate procedure/version rows exist. Remove ' +
				'module_id data manually before retrying this migration.'
			);
		} else {
			await queryInterface.sequelize.query(
				'DROP INDEX IF EXISTS uq_practical_checklists_scope_version'
			);
			await queryInterface.addIndex('practical_checklists', ['thematic_area_id', 'procedure', 'version'], {
				unique: true,
				name: 'uq_practical_checklists_scope_version',
			});
		}
		try {
			await queryInterface.removeConstraint('practical_checklists', 'fk_practical_checklists_module_id_learning_modules');
		} catch (error) {
			// Ignore dialects that cannot drop named constraints.
		}
		try {
			await queryInterface.removeIndex('practical_checklists', 'idx_practical_checklists_module_id');
		} catch (error) {
			// Ignore if the index was already removed.
		}
		const table = await queryInterface.describeTable('practical_checklists');
		if (table.module_id) {
			await queryInterface.removeColumn('practical_checklists', 'module_id');
		}
	},
};
