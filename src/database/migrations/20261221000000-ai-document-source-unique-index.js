'use strict';

// Prevents duplicate ai_documents rows for the same learning-material source.
// syncResource resolves the document with find-then-create; concurrent syncs
// (e.g. rapid resource updates firing overlapping setImmediate jobs) could
// otherwise create two documents — and two sets of chunks — for one resource.
//
// The index is partial: only rows that actually carry a source reference are
// constrained. Manual AI Knowledge uploads keep source_id NULL and are
// unaffected (Postgres treats NULLs as distinct regardless).
//
// Additive and reversible; `down` removes only the index.
// NOTE: run explicitly after review: npm run migrate

const INDEX_NAME = 'uq_ai_documents_source';

async function indexExists(queryInterface, name, transaction) {
	const indexes = await queryInterface.showIndex('ai_documents', { transaction });
	return indexes.some((entry) => entry.name === name);
}

module.exports = {
	async up(queryInterface) {
		const sequelize = queryInterface.sequelize;
		await sequelize.transaction(async (transaction) => {
			if (!(await indexExists(queryInterface, INDEX_NAME, transaction))) {
				await sequelize.query(
					`CREATE UNIQUE INDEX ${INDEX_NAME}
					ON ai_documents (source_type, source_kind, source_id)
					WHERE source_id IS NOT NULL`,
					{ transaction }
				);
			}
		});
	},

	async down(queryInterface) {
		const sequelize = queryInterface.sequelize;
		await sequelize.transaction(async (transaction) => {
			if (await indexExists(queryInterface, INDEX_NAME, transaction)) {
				await queryInterface.removeIndex('ai_documents', INDEX_NAME, { transaction });
			}
		});
	},
};
