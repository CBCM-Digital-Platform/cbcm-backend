module.exports = (sequelize, DataTypes) => sequelize.define('ExamSubmission', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	exam_id: { type: DataTypes.INTEGER, allowNull: false },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	mentee_id: { type: DataTypes.INTEGER, allowNull: false },
	stage: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['PRE_TEST', 'POST_TEST']] } },
	submitted_at: { type: DataTypes.DATE, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, { tableName: 'exam_submissions', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
	{ unique: true, fields: ['exam_id', 'mentee_id', 'stage'], name: 'uq_exam_submissions_exam_mentee_stage' },
] });
