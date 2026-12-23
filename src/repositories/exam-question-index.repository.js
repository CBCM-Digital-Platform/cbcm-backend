const { sequelize } = require('../models');
const models = require('../models');
const AppError = require('../errors/app-error');

// Vector literal builder — numeric values only, same contract as
// ai-knowledge.repository so embeddings stay parameterized.
function buildVectorLiteral(embedding) {
	if (!Array.isArray(embedding) || embedding.length === 0) {
		throw new AppError('A query embedding vector is required.', 400, 'VALIDATION_ERROR');
	}
	return `[${embedding.map((value) => Number(value)).join(',')}]`;
}

async function upsertIndexEntry({ questionId, questionSetId, examId, stage, questionText }, { transaction } = {}) {
	const [row] = await models.ExamQuestionIndex.findOrCreate({
		where: { question_id: questionId },
		defaults: {
			question_set_id: questionSetId,
			exam_id: examId,
			stage,
			question_text: questionText,
		},
		transaction,
	});
	if (row.question_set_id !== questionSetId || row.stage !== stage || row.question_text !== questionText) {
		await row.update({
			question_set_id: questionSetId,
			exam_id: examId,
			stage,
			question_text: questionText,
		}, { transaction });
	}
	return row;
}

async function setIndexEmbedding(indexId, embedding, { transaction } = {}) {
	const literal = buildVectorLiteral(embedding);
	await sequelize.query(
		'UPDATE exam_question_index SET embedding = CAST($1 AS extensions.vector) WHERE id = $2',
		{ bind: [literal, indexId], transaction }
	);
}

async function deleteIndexForQuestionSet(questionSetId, { transaction } = {}) {
	return models.ExamQuestionIndex.destroy({ where: { question_set_id: questionSetId }, transaction });
}

async function listQuestionSetsWithQuestions({ transaction } = {}) {
	return models.ExamQuestionSet.findAll({
		include: [{
			model: models.ExamQuestion,
			as: 'questions',
			attributes: ['id', 'question_text', 'order_number'],
			required: false,
		}],
		order: [['id', 'ASC']],
		transaction,
	});
}

// Cosine-distance search over indexed exam questions. Returns the closest
// matches with live question-set publication flags so callers can report
// exam context without exposing options or answer keys.
async function searchSimilarQuestions({ queryEmbedding, limit = 3, sequelizeInstance } = {}) {
	const vectorLiteral = buildVectorLiteral(queryEmbedding);
	const db = sequelizeInstance || sequelize;
	const [rows] = await db.query(
		`SELECT
			i.id AS index_id,
			i.question_id,
			i.question_set_id,
			i.exam_id,
			i.stage,
			i.question_text,
			s.is_published,
			s.is_authorized,
			(i.embedding OPERATOR(extensions.<=>) CAST(:vector AS extensions.vector)) AS distance
		FROM exam_question_index i
		JOIN exam_question_sets s ON s.id = i.question_set_id
		WHERE i.embedding IS NOT NULL
		ORDER BY i.embedding OPERATOR(extensions.<=>) CAST(:vector AS extensions.vector)
		LIMIT :limit`,
		{
			replacements: {
				vector: vectorLiteral,
				limit: Math.min(Math.max(Number(limit) || 3, 1), 10),
			},
		}
	);
	return rows.map((row) => ({
		...row,
		score: row.distance != null ? 1 - Number(row.distance) : null,
	}));
}

module.exports = {
	buildVectorLiteral,
	upsertIndexEntry,
	setIndexEmbedding,
	deleteIndexForQuestionSet,
	listQuestionSetsWithQuestions,
	searchSimilarQuestions,
};
