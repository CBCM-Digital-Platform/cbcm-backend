'use strict';

const TABLE_NAME = 'assessments';
const LEGACY_COLUMNS = [
	'pre_test_quiz_id',
	'post_test_quiz_id',
	'pre_test_quiz_attempt_id',
	'post_test_quiz_attempt_id',
];

const ASSOCIATED_CONSTRAINTS_QUERY = `
	SELECT DISTINCT con.conname AS constraint_name, relation.relname AS table_name, con.contype AS constraint_type
	FROM pg_constraint AS con
	JOIN pg_class AS relation ON relation.oid = con.conrelid
	JOIN pg_namespace AS relation_schema ON relation_schema.oid = relation.relnamespace
	LEFT JOIN LATERAL unnest(con.conkey) AS local_key(attnum) ON TRUE
	LEFT JOIN pg_attribute AS local_attribute
		ON local_attribute.attrelid = relation.oid
		AND local_attribute.attnum = local_key.attnum
	LEFT JOIN pg_class AS referenced_relation ON referenced_relation.oid = con.confrelid
	LEFT JOIN pg_namespace AS referenced_schema ON referenced_schema.oid = referenced_relation.relnamespace
	LEFT JOIN LATERAL unnest(con.confkey) AS referenced_key(attnum) ON TRUE
	LEFT JOIN pg_attribute AS referenced_attribute
		ON referenced_attribute.attrelid = referenced_relation.oid
		AND referenced_attribute.attnum = referenced_key.attnum
	WHERE (relation_schema.nspname = current_schema()
			AND relation.relname = 'assessments'
			AND local_attribute.attname IN (:columns))
		OR (referenced_schema.nspname = current_schema()
			AND referenced_relation.relname = 'assessments'
			AND referenced_attribute.attname IN (:columns))
	ORDER BY relation.relname, con.conname
`;

const ASSOCIATED_INDEXES_QUERY = `
	SELECT indexname
	FROM pg_indexes
	WHERE schemaname = current_schema()
		AND tablename = 'assessments'
		AND (
			indexdef ILIKE '%pre_test_quiz_id%'
			OR indexdef ILIKE '%post_test_quiz_id%'
			OR indexdef ILIKE '%pre_test_quiz_attempt_id%'
			OR indexdef ILIKE '%post_test_quiz_attempt_id%'
		)
	ORDER BY indexname
`;

async function assertNoAssociatedConstraints(queryInterface, transaction) {
	const [constraints] = await queryInterface.sequelize.query(ASSOCIATED_CONSTRAINTS_QUERY, {
		replacements: { columns: LEGACY_COLUMNS },
		transaction,
	});
	if (constraints.length) {
		const names = constraints.map(({ constraint_name }) => constraint_name).join(', ');
		throw new Error(`Cannot remove legacy assessment Quiz columns; associated constraints found: ${names}.`);
	}
}

async function assertNoAssociatedIndexes(queryInterface, transaction) {
	const [indexes] = await queryInterface.sequelize.query(ASSOCIATED_INDEXES_QUERY, { transaction });
	if (indexes.length) {
		const names = indexes.map(({ indexname }) => indexname).join(', ');
		throw new Error(`Cannot remove legacy assessment Quiz columns; associated indexes found: ${names}.`);
	}
}

module.exports = {
	async up(queryInterface) {
		await queryInterface.sequelize.transaction(async (transaction) => {
			await queryInterface.sequelize.query(
				'LOCK TABLE "assessments" IN ACCESS EXCLUSIVE MODE',
				{ transaction },
			);
			const table = await queryInterface.describeTable(TABLE_NAME, { transaction });
			const missingColumns = LEGACY_COLUMNS.filter((column) => !table[column]);
			if (missingColumns.length) {
				throw new Error(`Cannot remove legacy assessment Quiz columns; expected columns are missing: ${missingColumns.join(', ')}.`);
			}

			const [countRows] = await queryInterface.sequelize.query(`
				SELECT COUNT(*)::text AS non_null_rows
				FROM assessments
				WHERE pre_test_quiz_id IS NOT NULL
					OR post_test_quiz_id IS NOT NULL
					OR pre_test_quiz_attempt_id IS NOT NULL
					OR post_test_quiz_attempt_id IS NOT NULL
			`, { transaction });
			if (!countRows.length || !/^\d+$/.test(String(countRows[0].non_null_rows))) {
				throw new Error('Cannot verify legacy assessment Quiz column values; migration aborted.');
			}
			if (BigInt(countRows[0].non_null_rows) !== 0n) {
				throw new Error(`Cannot remove legacy assessment Quiz columns; ${countRows[0].non_null_rows} assessment rows contain legacy values.`);
			}

			await assertNoAssociatedConstraints(queryInterface, transaction);
			await assertNoAssociatedIndexes(queryInterface, transaction);

			for (const column of LEGACY_COLUMNS) {
				await queryInterface.removeColumn(TABLE_NAME, column, { transaction });
			}
		});
	},

	async down(queryInterface, Sequelize) {
		await queryInterface.sequelize.transaction(async (transaction) => {
			const table = await queryInterface.describeTable(TABLE_NAME, { transaction });
			for (const column of LEGACY_COLUMNS) {
				if (!table[column]) {
					await queryInterface.addColumn(TABLE_NAME, column, {
						type: Sequelize.INTEGER,
						allowNull: true,
					}, { transaction });
				}
			}
		});
	},
};
