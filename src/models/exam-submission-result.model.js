module.exports = (sequelize, DataTypes) => sequelize.define('ExamSubmissionResult', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	submission_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
	exam_id: { type: DataTypes.INTEGER, allowNull: false },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	mentee_id: { type: DataTypes.INTEGER, allowNull: false },
	stage: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['PRE_TEST', 'POST_TEST']] } },
	earned_marks: { type: DataTypes.FLOAT, allowNull: false, validate: { min: 0 } },
	total_marks: { type: DataTypes.FLOAT, allowNull: false, validate: { min: 0 } },
	percentage: { type: DataTypes.FLOAT, allowNull: false, validate: { min: 0, max: 100 } },
	passed: { type: DataTypes.BOOLEAN, allowNull: false },
	evaluated_at: { type: DataTypes.DATE, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, { tableName: 'exam_submission_results', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
	{ unique: true, fields: ['exam_id', 'mentee_id', 'stage'], name: 'uq_exam_submission_results_exam_mentee_stage' },
] });
