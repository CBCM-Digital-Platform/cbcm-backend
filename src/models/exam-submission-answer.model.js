module.exports = (sequelize, DataTypes) => sequelize.define('ExamSubmissionAnswer', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	submission_id: { type: DataTypes.INTEGER, allowNull: false },
	question_id: { type: DataTypes.INTEGER, allowNull: false },
	selected_option_id: { type: DataTypes.INTEGER, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, { tableName: 'exam_submission_answers', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
	{ unique: true, fields: ['submission_id', 'question_id'], name: 'uq_exam_submission_answers_submission_question' },
] });
