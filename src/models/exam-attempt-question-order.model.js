module.exports = (sequelize, DataTypes) => sequelize.define('ExamAttemptQuestionOrder', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	attempt_session_id: { type: DataTypes.INTEGER, allowNull: false },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	question_id: { type: DataTypes.INTEGER, allowNull: false },
	display_order: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, {
	tableName: 'exam_attempt_question_orders',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
	indexes: [
		{ unique: true, fields: ['attempt_session_id', 'question_set_id', 'question_id'], name: 'uq_exam_attempt_question_orders_question' },
		{ unique: true, fields: ['attempt_session_id', 'display_order'], name: 'uq_exam_attempt_question_orders_position' },
	],
});
