'use strict';

// Extends the AI knowledge base so learning-management materials can be
// ingested into the same ai_documents/ai_document_chunks pipeline without a
// second upload, and adds exam_question_index for exam-question recognition.
//
// ai_documents gains provenance columns:
//   source_type   'manual' (existing AI Knowledge uploads) | 'learning_material'
//   source_kind   e.g. 'resource' for rows synced from learning Resources
//   source_id     primary key of the originating learning record
//   module_id     denormalized learning module for retrieval filtering
//   content_hash  sha256 of extracted text; unchanged content skips re-embedding
//   is_exam_content  true for examination/answer-key material — never returned
//                 by ordinary chat retrieval for any role.
//
// exam_question_index stores one embedding per exam question (question text
// only — never options or answer keys) so the assistant can recognize when a
// user is asking about a protected examination question.
//
// All changes are additive; `down` removes only what `up` created.
// NOTE: this migration is NOT executed automatically. Run it explicitly after
// review: npm run migrate

const VECTOR_TYPE = 'extensions.vector(768)';
const COSINE_OPCLASS = 'extensions.vector_cosine_ops';

async function tableExists(queryInterface, name) {
	const tables = await queryInterface.showAllTables();
	return tables.some((entry) => String(typeof entry === 'string' ? entry : entry.tableName || entry.table_name).toLowerCase() === name);
}

async function columnExists(queryInterface, table, column, transaction) {
	const description = await queryInterface.describeTable(table, { transaction });
	return Object.prototype.hasOwnProperty.call(description, column);
}

async function addColumnIfMissing(queryInterface, table, column, definition, transaction) {
	if (await columnExists(queryInterface, table, column, transaction)) return;
	await queryInterface.addColumn(table, column, definition, { transaction });
}

module.exports = {
	async up(queryInterface, Sequelize) {
		const sequelize = queryInterface.sequelize;
		await sequelize.transaction(async (transaction) => {
			await sequelize.query(
				'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions',
				{ transaction }
			);

			if (await tableExists(queryInterface, 'ai_documents')) {
				await addColumnIfMissing(queryInterface, 'ai_documents', 'source_type', {
					type: Sequelize.STRING,
					allowNull: false,
					defaultValue: 'manual',
				}, transaction);
				await addColumnIfMissing(queryInterface, 'ai_documents', 'source_kind', {
					type: Sequelize.STRING,
				}, transaction);
				await addColumnIfMissing(queryInterface, 'ai_documents', 'source_id', {
					type: Sequelize.INTEGER,
				}, transaction);
				await addColumnIfMissing(queryInterface, 'ai_documents', 'module_id', {
					type: Sequelize.INTEGER,
				}, transaction);
				await addColumnIfMissing(queryInterface, 'ai_documents', 'content_hash', {
					type: Sequelize.STRING(64),
				}, transaction);
				await addColumnIfMissing(queryInterface, 'ai_documents', 'is_exam_content', {
					type: Sequelize.BOOLEAN,
					allowNull: false,
					defaultValue: false,
				}, transaction);
				await queryInterface.addIndex('ai_documents', ['source_type', 'source_kind', 'source_id'], {
					name: 'idx_ai_documents_source',
					transaction,
				});
				await queryInterface.addIndex('ai_documents', ['module_id'], {
					name: 'idx_ai_documents_module_id',
					transaction,
				});
			}

			if (!(await tableExists(queryInterface, 'exam_question_index'))) {
				await queryInterface.createTable('exam_question_index', {
					id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
					question_id: {
						type: Sequelize.INTEGER,
						allowNull: false,
						unique: true,
						references: { model: 'exam_questions', key: 'id' },
					},
					question_set_id: {
						type: Sequelize.INTEGER,
						allowNull: false,
						references: { model: 'exam_question_sets', key: 'id' },
					},
					exam_id: {
						type: Sequelize.INTEGER,
						allowNull: false,
						references: { model: 'exams', key: 'id' },
					},
					stage: { type: Sequelize.STRING, allowNull: false },
					question_text: { type: Sequelize.TEXT, allowNull: false },
					created_at: { type: Sequelize.DATE },
					updated_at: { type: Sequelize.DATE },
				}, { transaction });
				await sequelize.query(
					`ALTER TABLE exam_question_index ADD COLUMN IF NOT EXISTS embedding ${VECTOR_TYPE}`,
					{ transaction }
				);
				await sequelize.query(
					`CREATE INDEX IF NOT EXISTS idx_exam_question_index_embedding ON exam_question_index USING hnsw (embedding ${COSINE_OPCLASS})`,
					{ transaction }
				);
				await queryInterface.addIndex('exam_question_index', ['question_set_id'], {
					name: 'idx_exam_question_index_set',
					transaction,
				});
				await queryInterface.addIndex('exam_question_index', ['exam_id'], {
					name: 'idx_exam_question_index_exam',
					transaction,
				});
			}
		});
	},

	async down(queryInterface) {
		const sequelize = queryInterface.sequelize;
		await sequelize.transaction(async (transaction) => {
			await queryInterface.dropTable('exam_question_index', { transaction }).catch(() => {});
			if (await tableExists(queryInterface, 'ai_documents')) {
				for (const indexName of ['idx_ai_documents_source', 'idx_ai_documents_module_id']) {
					await queryInterface.removeIndex('ai_documents', indexName, { transaction }).catch(() => {});
				}
				for (const column of ['source_type', 'source_kind', 'source_id', 'module_id', 'content_hash', 'is_exam_content']) {
					if (await columnExists(queryInterface, 'ai_documents', column, transaction)) {
						await queryInterface.removeColumn('ai_documents', column, { transaction });
					}
				}
			}
			// The shared `vector` extension is intentionally left installed.
		});
	},
};
