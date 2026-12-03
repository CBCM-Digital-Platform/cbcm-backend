process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const migration = require('../../src/database/migrations/20261206000000-drop-legacy-assessment-quiz-columns');

const legacyColumns = [
	'pre_test_quiz_id',
	'post_test_quiz_id',
	'pre_test_quiz_attempt_id',
	'post_test_quiz_attempt_id',
];

function setup({ columns = legacyColumns, nonNullRows = 0, constraints = [], indexes = [] } = {}) {
	const transaction = { id: 'readonly-test-transaction' };
	const state = {
		started: 0,
		committed: 0,
		rolledBack: 0,
		queries: [],
		removedColumns: [],
		addedColumns: [],
	};
	const queryInterface = {
		sequelize: {
			transaction: async (callback) => {
				state.started++;
				try {
					const result = await callback(transaction);
					state.committed++;
					return result;
				} catch (error) {
					state.rolledBack++;
					throw error;
				}
			},
			query: async (sql, options = {}) => {
				assert.equal(options.transaction, transaction);
				state.queries.push({ sql, options });
				if (sql.includes('LOCK TABLE')) return [[], {}];
				if (sql.includes('COUNT(*)::text')) return [[{ non_null_rows: String(nonNullRows) }], {}];
				if (sql.includes('FROM pg_constraint')) return [constraints, {}];
				if (sql.includes('FROM pg_indexes')) return [indexes, {}];
				throw new Error(`Unexpected migration query: ${sql}`);
			},
		},
		describeTable: async (tableName, options) => {
			assert.equal(tableName, 'assessments');
			assert.equal(options.transaction, transaction);
			return Object.fromEntries(columns.map((column) => [column, { type: 'INTEGER' }]));
		},
		removeColumn: async (tableName, column, options) => {
			assert.equal(tableName, 'assessments');
			assert.equal(options.transaction, transaction);
			state.removedColumns.push(column);
		},
		addColumn: async (tableName, column, definition, options) => {
			assert.equal(tableName, 'assessments');
			assert.equal(options.transaction, transaction);
			state.addedColumns.push({ column, definition });
		},
	};
	return { queryInterface, state };
}

test('drops all four columns only after transactional preflight succeeds', async () => {
	const { queryInterface, state } = setup();
	await migration.up(queryInterface);

	assert.equal(state.started, 1);
	assert.equal(state.committed, 1);
	assert.equal(state.rolledBack, 0);
	assert.deepEqual(state.removedColumns, legacyColumns);
	assert.deepEqual(state.queries.map(({ sql }) => {
		if (sql.includes('LOCK TABLE')) return 'lock';
		if (sql.includes('COUNT(*)::text')) return 'data';
		if (sql.includes('FROM pg_constraint')) return 'constraints';
		return 'indexes';
	}), ['lock', 'data', 'constraints', 'indexes']);
	assert.ok(state.queries.every(({ options }) => options.transaction));
});

test('aborts transaction when any expected column is missing', async () => {
	const { queryInterface, state } = setup({ columns: legacyColumns.slice(1) });
	await assert.rejects(() => migration.up(queryInterface), /expected columns are missing: pre_test_quiz_id/);

	assert.equal(state.rolledBack, 1);
	assert.equal(state.queries.length, 1);
	assert.deepEqual(state.removedColumns, []);
});

test('aborts transaction when any legacy value is non-null', async () => {
	const { queryInterface, state } = setup({ nonNullRows: 2 });
	await assert.rejects(() => migration.up(queryInterface), /2 assessment rows contain legacy values/);

	assert.equal(state.rolledBack, 1);
	assert.equal(state.queries.length, 2);
	assert.deepEqual(state.removedColumns, []);
});

test('aborts transaction when an associated constraint exists', async () => {
	const { queryInterface, state } = setup({
		constraints: [{ constraint_name: 'legacy_quiz_fk', constraint_type: 'FOREIGN KEY' }],
	});
	await assert.rejects(() => migration.up(queryInterface), /associated constraints found: legacy_quiz_fk/);

	assert.equal(state.rolledBack, 1);
	assert.deepEqual(state.removedColumns, []);
});

test('aborts transaction when an associated index exists', async () => {
	const { queryInterface, state } = setup({
		indexes: [{ indexname: 'legacy_quiz_assessment_idx' }],
	});
	await assert.rejects(() => migration.up(queryInterface), /associated indexes found: legacy_quiz_assessment_idx/);

	assert.equal(state.rolledBack, 1);
	assert.deepEqual(state.removedColumns, []);
});

test('down transaction restores missing columns as nullable integers', async () => {
	const { queryInterface, state } = setup({ columns: [] });
	await migration.down(queryInterface, { INTEGER: 'INTEGER' });

	assert.equal(state.committed, 1);
	assert.deepEqual(state.addedColumns, legacyColumns.map((column) => ({
		column,
		definition: { type: 'INTEGER', allowNull: true },
	})));
});
