module.exports = (sequelize, DataTypes) => sequelize.define('Exam', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  title: { type: DataTypes.STRING, allowNull: false },
  description: { type: DataTypes.TEXT },
  thematic_area_id: { type: DataTypes.INTEGER, allowNull: false },
  cycle_id: { type: DataTypes.INTEGER, allowNull: false },
  canonical_exam_id: { type: DataTypes.INTEGER, allowNull: true },
  created_by: { type: DataTypes.INTEGER },
  updated_by: { type: DataTypes.INTEGER },
  created_at: { type: DataTypes.DATE },
  updated_at: { type: DataTypes.DATE },
}, { tableName: 'exams', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', indexes: [
  { unique: true, fields: ['thematic_area_id', 'cycle_id'], where: { canonical_exam_id: null }, name: 'uq_exams_canonical_scope' },
] });
