'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.addColumn('exam_question_sets', 'duration_minutes', {
			type: Sequelize.INTEGER,
			allowNull: true,
		});
		await queryInterface.addConstraint('exam_question_sets', {
			fields: ['duration_minutes'],
			type: 'check',
			where: {
				duration_minutes: { [Sequelize.Op.between]: [1, 180] },
			},
			name: 'ck_exam_question_sets_duration_minutes',
		});

		await queryInterface.createTable('exam_attempt_sessions', {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
			exam_id: { type: Sequelize.INTEGER, allowNull: false },
			question_set_id: { type: Sequelize.INTEGER, allowNull: false },
			mentee_id: { type: Sequelize.INTEGER, allowNull: false },
			stage: { type: Sequelize.STRING(32), allowNull: false },
			question_set_version: { type: Sequelize.INTEGER, allowNull: false },
			duration_minutes: { type: Sequelize.INTEGER, allowNull: false },
			started_at: { type: Sequelize.DATE, allowNull: false },
			deadline_at: { type: Sequelize.DATE, allowNull: false },
			submitted_at: { type: Sequelize.DATE },
			finalized_at: { type: Sequelize.DATE },
			status: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'IN_PROGRESS' },
			time_spent_seconds: { type: Sequelize.INTEGER },
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});

		await queryInterface.addConstraint('exam_attempt_sessions', {
			fields: ['stage'],
			type: 'check',
			where: { stage: { [Sequelize.Op.in]: ['PRE_TEST', 'POST_TEST'] } },
			name: 'ck_exam_attempt_sessions_stage',
		});
		await queryInterface.addConstraint('exam_attempt_sessions', {
			fields: ['question_set_version'],
			type: 'check',
			where: { question_set_version: { [Sequelize.Op.gt]: 0 } },
			name: 'ck_exam_attempt_sessions_version',
		});
		await queryInterface.addConstraint('exam_attempt_sessions', {
			fields: ['duration_minutes'],
			type: 'check',
			where: { duration_minutes: { [Sequelize.Op.between]: [1, 180] } },
			name: 'ck_exam_attempt_sessions_duration_minutes',
		});
		await queryInterface.addConstraint('exam_attempt_sessions', {
			fields: ['status'],
			type: 'check',
			where: { status: { [Sequelize.Op.in]: ['IN_PROGRESS', 'SUBMITTED', 'EXPIRED'] } },
			name: 'ck_exam_attempt_sessions_status',
		});
		await queryInterface.addConstraint('exam_attempt_sessions', {
			fields: ['time_spent_seconds'],
			type: 'check',
			where: { time_spent_seconds: { [Sequelize.Op.gte]: 0 } },
			name: 'ck_exam_attempt_sessions_time_spent',
		});
		await queryInterface.sequelize.query(
			'ALTER TABLE exam_attempt_sessions ADD CONSTRAINT ck_exam_attempt_sessions_deadline CHECK (deadline_at > started_at)',
		);
		await queryInterface.sequelize.query(
			`ALTER TABLE exam_attempt_sessions
			 ADD CONSTRAINT ck_exam_attempt_sessions_terminal_times
			 CHECK (
			   (status = 'IN_PROGRESS' AND submitted_at IS NULL AND finalized_at IS NULL)
			   OR (status IN ('SUBMITTED', 'EXPIRED') AND submitted_at IS NOT NULL AND finalized_at IS NOT NULL)
			 )`,
		);

		await queryInterface.createTable('exam_attempt_question_orders', {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
			attempt_session_id: { type: Sequelize.INTEGER, allowNull: false },
			question_set_id: { type: Sequelize.INTEGER, allowNull: false },
			question_id: { type: Sequelize.INTEGER, allowNull: false },
			display_order: { type: Sequelize.INTEGER, allowNull: false },
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});
		await queryInterface.createTable('exam_attempt_option_orders', {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
			attempt_session_id: { type: Sequelize.INTEGER, allowNull: false },
			question_set_id: { type: Sequelize.INTEGER, allowNull: false },
			question_id: { type: Sequelize.INTEGER, allowNull: false },
			option_id: { type: Sequelize.INTEGER, allowNull: false },
			display_order: { type: Sequelize.INTEGER, allowNull: false },
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});
		await queryInterface.createTable('exam_attempt_session_answers', {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
			attempt_session_id: { type: Sequelize.INTEGER, allowNull: false },
			question_set_id: { type: Sequelize.INTEGER, allowNull: false },
			question_id: { type: Sequelize.INTEGER, allowNull: false },
			selected_option_id: { type: Sequelize.INTEGER, allowNull: false },
			revision: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
			saved_at: { type: Sequelize.DATE, allowNull: false },
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});

		const addCompositeForeignKey = async (table, name, fields, targetTable, targetFields) => {
			await queryInterface.sequelize.query(
				`ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${fields.join(', ')}) REFERENCES ${targetTable} (${targetFields.join(', ')}) ON UPDATE CASCADE ON DELETE RESTRICT`,
			);
		};

		for (const [table, fields, name, target] of [
			['exam_attempt_sessions', ['exam_id'], 'fk_exam_attempt_sessions_exam', 'exams'],
			['exam_attempt_sessions', ['question_set_id'], 'fk_exam_attempt_sessions_set', 'exam_question_sets'],
			['exam_attempt_sessions', ['mentee_id'], 'fk_exam_attempt_sessions_mentee', 'users'],
			['exam_attempt_question_orders', ['attempt_session_id'], 'fk_exam_attempt_question_orders_attempt', 'exam_attempt_sessions'],
			['exam_attempt_option_orders', ['attempt_session_id'], 'fk_exam_attempt_option_orders_attempt', 'exam_attempt_sessions'],
			['exam_attempt_session_answers', ['attempt_session_id'], 'fk_exam_attempt_session_answers_attempt', 'exam_attempt_sessions'],
		]) {
			await queryInterface.addConstraint(table, {
				fields,
				type: 'foreign key',
				name,
				references: { table: target, field: 'id' },
				onUpdate: 'CASCADE',
				onDelete: 'RESTRICT',
			});
		}

		await queryInterface.addIndex('exam_attempt_sessions', ['id', 'question_set_id'], {
			unique: true,
			name: 'uq_exam_attempt_sessions_id_set',
		});
		await queryInterface.addIndex('exam_attempt_sessions', ['exam_id', 'mentee_id', 'stage'], {
			unique: true,
			where: { status: 'IN_PROGRESS' },
			name: 'uq_exam_attempt_sessions_active_scope',
		});
		await queryInterface.addIndex('exam_attempt_sessions', ['deadline_at', 'id'], {
			where: { status: 'IN_PROGRESS' },
			name: 'idx_exam_attempt_sessions_expiry',
		});
		await queryInterface.addIndex('exam_attempt_sessions', ['mentee_id', 'exam_id', 'stage', 'started_at'], {
			name: 'idx_exam_attempt_sessions_owner',
		});
		await queryInterface.addIndex('exam_attempt_question_orders', ['attempt_session_id', 'question_set_id', 'question_id'], {
			unique: true,
			name: 'uq_exam_attempt_question_orders_question',
		});
		await queryInterface.addIndex('exam_attempt_question_orders', ['attempt_session_id', 'display_order'], {
			unique: true,
			name: 'uq_exam_attempt_question_orders_position',
		});
		await queryInterface.addIndex('exam_attempt_option_orders', ['attempt_session_id', 'question_id', 'option_id'], {
			unique: true,
			name: 'uq_exam_attempt_option_orders_option',
		});
		await queryInterface.addIndex('exam_attempt_option_orders', ['attempt_session_id', 'question_id', 'display_order'], {
			unique: true,
			name: 'uq_exam_attempt_option_orders_position',
		});
		await queryInterface.addIndex('exam_attempt_session_answers', ['attempt_session_id', 'question_id'], {
			unique: true,
			name: 'uq_exam_attempt_session_answers_question',
		});

		await addCompositeForeignKey(
			'exam_attempt_sessions',
			'fk_exam_attempt_sessions_set_exam_stage',
			['question_set_id', 'exam_id', 'stage'],
			'exam_question_sets',
			['id', 'exam_id', 'stage'],
		);
		await addCompositeForeignKey(
			'exam_attempt_question_orders',
			'fk_exam_attempt_question_orders_attempt_set',
			['attempt_session_id', 'question_set_id'],
			'exam_attempt_sessions',
			['id', 'question_set_id'],
		);
		await addCompositeForeignKey(
			'exam_attempt_question_orders',
			'fk_exam_attempt_question_orders_set_question',
			['question_set_id', 'question_id'],
			'exam_questions',
			['question_set_id', 'id'],
		);
		await addCompositeForeignKey(
			'exam_attempt_option_orders',
			'fk_exam_attempt_option_orders_question',
			['attempt_session_id', 'question_set_id', 'question_id'],
			'exam_attempt_question_orders',
			['attempt_session_id', 'question_set_id', 'question_id'],
		);
		await addCompositeForeignKey(
			'exam_attempt_option_orders',
			'fk_exam_attempt_option_orders_option',
			['question_id', 'option_id'],
			'exam_options',
			['question_id', 'id'],
		);
		await addCompositeForeignKey(
			'exam_attempt_session_answers',
			'fk_exam_attempt_session_answers_question',
			['attempt_session_id', 'question_set_id', 'question_id'],
			'exam_attempt_question_orders',
			['attempt_session_id', 'question_set_id', 'question_id'],
		);
		await addCompositeForeignKey(
			'exam_attempt_session_answers',
			'fk_exam_attempt_session_answers_option',
			['attempt_session_id', 'question_id', 'selected_option_id'],
			'exam_attempt_option_orders',
			['attempt_session_id', 'question_id', 'option_id'],
		);

		await queryInterface.addColumn('exam_submissions', 'attempt_session_id', {
			type: Sequelize.INTEGER,
			allowNull: true,
		});
		await queryInterface.addConstraint('exam_submissions', {
			fields: ['attempt_session_id'],
			type: 'foreign key',
			name: 'fk_exam_submissions_attempt_session',
			references: { table: 'exam_attempt_sessions', field: 'id' },
			onUpdate: 'CASCADE',
			onDelete: 'RESTRICT',
		});
		await queryInterface.addIndex('exam_submissions', ['attempt_session_id'], {
			unique: true,
			where: { attempt_session_id: { [Sequelize.Op.ne]: null } },
			name: 'uq_exam_submissions_attempt_session',
		});
	},

	async down(queryInterface) {
		const [rows] = await queryInterface.sequelize.query(
			`SELECT
				(SELECT COUNT(*) FROM exam_attempt_sessions) AS attempts,
				(SELECT COUNT(*) FROM exam_question_sets WHERE duration_minutes IS NOT NULL) AS configured_sets`,
		);
		if (Number(rows[0].attempts) > 0 || Number(rows[0].configured_sets) > 0) {
			throw new Error('Timed Exam attempts or duration settings exist; rollback requires a reviewed forward migration.');
		}

		await queryInterface.removeIndex('exam_submissions', 'uq_exam_submissions_attempt_session');
		await queryInterface.removeConstraint('exam_submissions', 'fk_exam_submissions_attempt_session');
		await queryInterface.removeColumn('exam_submissions', 'attempt_session_id');
		await queryInterface.sequelize.query('ALTER TABLE exam_attempt_sessions DROP CONSTRAINT ck_exam_attempt_sessions_terminal_times');
		await queryInterface.sequelize.query('ALTER TABLE exam_attempt_sessions DROP CONSTRAINT ck_exam_attempt_sessions_deadline');
		await queryInterface.dropTable('exam_attempt_session_answers');
		await queryInterface.dropTable('exam_attempt_option_orders');
		await queryInterface.dropTable('exam_attempt_question_orders');
		await queryInterface.dropTable('exam_attempt_sessions');
		await queryInterface.removeConstraint('exam_question_sets', 'ck_exam_question_sets_duration_minutes');
		await queryInterface.removeColumn('exam_question_sets', 'duration_minutes');
	},
};
