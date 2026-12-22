// Embedding index for exam question recognition. Stores question TEXT ONLY —
// never options or answer keys — so the assistant can detect when a user is
// asking about a protected examination question. The `embedding` vector(768)
// column is managed by raw SQL in the pgvector migration and is intentionally
// not mapped here; vector I/O goes through parameterized queries.
module.exports = (sequelize, DataTypes) => sequelize.define('ExamQuestionIndex', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	question_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
	question_set_id: { type: DataTypes.INTEGER, allowNull: false },
	exam_id: { type: DataTypes.INTEGER, allowNull: false },
	stage: { type: DataTypes.STRING, allowNull: false },
	question_text: { type: DataTypes.TEXT, allowNull: false },
	created_at: { type: DataTypes.DATE },
	updated_at: { type: DataTypes.DATE },
}, {
	tableName: 'exam_question_index',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
});
