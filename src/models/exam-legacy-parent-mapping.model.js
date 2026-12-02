module.exports = (sequelize, DataTypes) => sequelize.define('ExamLegacyParentMapping', {
	legacy_exam_id: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
	canonical_exam_id: { type: DataTypes.INTEGER, allowNull: false },
	stage: { type: DataTypes.STRING, allowNull: false, validate: { isIn: [['PRE_TEST', 'POST_TEST']] } },
	version: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
	question_set_id: { type: DataTypes.INTEGER, allowNull: true },
	created_at: { type: DataTypes.DATE },
}, { tableName: 'exam_legacy_parent_mappings', timestamps: false, indexes: [
	{ unique: true, fields: ['canonical_exam_id', 'stage', 'version'], name: 'uq_exam_legacy_parent_mapping_scope' },
	{ fields: ['canonical_exam_id'], name: 'idx_exam_legacy_parent_mappings_canonical' },
] });
