module.exports = (sequelize, DataTypes) => sequelize.define('ExamAnswerKey', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	question_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
	correct_option_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
	created_by: { type: DataTypes.INTEGER },
	updated_by: { type: DataTypes.INTEGER },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, { tableName: 'exam_answer_keys', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
	{ unique: true, fields: ['question_set_id', 'question_id'], name: 'uq_exam_answer_keys_set_question' },
] });
