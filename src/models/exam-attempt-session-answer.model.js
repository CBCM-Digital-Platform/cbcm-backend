module.exports = (sequelize, DataTypes) => sequelize.define('ExamAttemptSessionAnswer', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	attempt_session_id: { type: DataTypes.INTEGER, allowNull: false },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	question_id: { type: DataTypes.INTEGER, allowNull: false },
	selected_option_id: { type: DataTypes.INTEGER, allowNull: false },
	revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } },
	saved_at: { type: DataTypes.DATE, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, {
	tableName: 'exam_attempt_session_answers',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
	indexes: [
		{ unique: true, fields: ['attempt_session_id', 'question_id'], name: 'uq_exam_attempt_session_answers_question' },
	],
});
