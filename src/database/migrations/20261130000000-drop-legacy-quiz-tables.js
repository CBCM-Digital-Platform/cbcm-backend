'use strict';

const LEGACY_QUIZ_TABLES_IN_DROP_ORDER = [
	'quiz_attempt_answer_options',
	'quiz_attempt_answers',
	'quiz_answer_key_applications',
	'quiz_attempts',
	'quiz_question_options',
	'quiz_questions',
	'quiz_import_drafts',
	'quizzes',
];

module.exports = {
	async up(queryInterface) {
		await queryInterface.sequelize.transaction(async (transaction) => {
			const existingTables = await queryInterface.showAllTables({ transaction });
			const names = new Set(existingTables.map((entry) => String(
				typeof entry === 'string' ? entry : entry.tableName || entry.table_name,
			).toLowerCase()));

			for (const tableName of LEGACY_QUIZ_TABLES_IN_DROP_ORDER) {
				if (names.has(tableName)) await queryInterface.dropTable(tableName, { transaction });
			}
		});
	},

	async down() {
		throw new Error(
			'Irreversible: this migration removes legacy Quiz tables and their historical data. '
			+ 'Restore from a verified database backup to recover it.',
		);
	},
};
