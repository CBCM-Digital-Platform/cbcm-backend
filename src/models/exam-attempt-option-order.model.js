module.exports = (sequelize, DataTypes) => sequelize.define('ExamAttemptOptionOrder', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	attempt_session_id: { type: DataTypes.INTEGER, allowNull: false },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	question_id: { type: DataTypes.INTEGER, allowNull: false },
	option_id: { type: DataTypes.INTEGER, allowNull: false },
	display_order: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, {
	tableName: 'exam_attempt_option_orders',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
	indexes: [
		{ unique: true, fields: ['attempt_session_id', 'question_id', 'option_id'], name: 'uq_exam_attempt_option_orders_option' },
		{ unique: true, fields: ['attempt_session_id', 'question_id', 'display_order'], name: 'uq_exam_attempt_option_orders_position' },
	],
});
