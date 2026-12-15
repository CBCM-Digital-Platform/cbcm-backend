module.exports = (sequelize, DataTypes) => sequelize.define('ExamQuestionSet', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	exam_id: { type: DataTypes.INTEGER, allowNull: false },
	stage: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['PRE_TEST', 'POST_TEST']] } },
	version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, validate: { min: 1 } },
	total_questions: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
	total_marks: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
	pass_percentage: { type: DataTypes.FLOAT, allowNull: true, validate: { min: 0, max: 100 } },
	duration_minutes: { type: DataTypes.INTEGER, allowNull: true, validate: { min: 1, max: 180 } },
	is_published: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
	is_authorized: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
	created_by: { type: DataTypes.INTEGER },
	updated_by: { type: DataTypes.INTEGER },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, { tableName: 'exam_question_sets', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
	{ unique: true, fields: ['exam_id', 'stage', 'version'], name: 'uq_exam_question_sets_exam_stage_version' },
] });
