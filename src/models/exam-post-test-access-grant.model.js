module.exports = (sequelize, DataTypes) => sequelize.define('ExamPostTestAccessGrant', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	exam_id: { type: DataTypes.INTEGER, allowNull: false },
	mentee_id: { type: DataTypes.INTEGER, allowNull: false },
	mentor_id: { type: DataTypes.INTEGER, allowNull: false },
	facility_id: { type: DataTypes.INTEGER, allowNull: false },
	cycle_id: { type: DataTypes.INTEGER, allowNull: false },
	thematic_area_id: { type: DataTypes.INTEGER, allowNull: false },
	granted_at: { type: DataTypes.DATE, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, {
	tableName: 'exam_post_test_access_grants',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
	indexes: [
		{ unique: true, fields: ['exam_id', 'mentee_id'], name: 'uq_exam_post_test_access_grants_exam_mentee' },
	],
});
