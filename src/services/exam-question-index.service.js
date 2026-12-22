const env = require('../config/env');
const { getLlmProvider } = require('../providers/llm.provider');
const repository = require('../repositories/exam-question-index.repository');

const EMBEDDING_BATCH_SIZE = 32;

/**
 * Indexes exam question TEXT (never options or answer keys) so the assistant
 * can recognize when a user's question is exam-related. Matching is semantic:
 * a question is "protected exam related" when its embedding is close enough to
 * an indexed exam question — paraphrases and exact copies both match.
 */

async function embedTexts(provider, texts, taskType) {
	const embeddings = [];
	for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
		const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
		const result = await provider.embedContent({
			contents: batch.map((text) => ({ title: 'exam-question', text })),
			taskType,
		});
		embeddings.push(...result.embeddings);
	}
	return embeddings;
}

async function indexQuestionSet(questionSet, { llm } = {}) {
	const provider = llm || getLlmProvider();
	const questions = (questionSet.questions || [])
		.map((q) => (q.toJSON ? q.toJSON() : q))
		.filter((q) => q.question_text);
	if (!questions.length) return { indexed: 0 };

	const texts = questions.map((q) => String(q.question_text));
	const embeddings = await embedTexts(provider, texts, 'RETRIEVAL_DOCUMENT');

	let indexed = 0;
	for (let i = 0; i < questions.length; i += 1) {
		const question = questions[i];
		const row = await repository.upsertIndexEntry({
			questionId: question.id,
			questionSetId: questionSet.id,
			examId: questionSet.exam_id,
			stage: questionSet.stage,
			questionText: String(question.question_text),
		});
		await repository.setIndexEmbedding(row.id, embeddings[i]);
		indexed += 1;
	}
	return { indexed };
}

// Rebuilds the whole index from current exam question sets. Resumable and
// idempotent: upserts by question_id, so re-running only refreshes text and
// embeddings — it never duplicates rows.
async function rebuildAll({ llm, onProgress } = {}) {
	const provider = llm || getLlmProvider();
	const questionSets = await repository.listQuestionSetsWithQuestions();
	const summary = { questionSets: questionSets.length, questionsIndexed: 0, processed: 0, failed: [] };
	for (const questionSet of questionSets) {
		try {
			const result = await indexQuestionSet(questionSet, { llm: provider });
			summary.questionsIndexed += result.indexed;
		} catch (error) {
			summary.failed.push({ questionSetId: questionSet.id, error: error?.message || 'indexing failed' });
		}
		summary.processed += 1;
		if (typeof onProgress === 'function') {
			await onProgress({ processed: summary.processed, total: summary.questionSets, summary });
		}
	}
	return summary;
}

async function loadQuestionSetById(questionSetId) {
	const models = require('../models');
	return models.ExamQuestionSet.findByPk(questionSetId, {
		include: [{
			model: models.ExamQuestion,
			as: 'questions',
			attributes: ['id', 'question_text', 'order_number'],
			required: false,
		}],
	});
}

async function indexQuestionSetById(questionSetId, { llm } = {}) {
	const questionSet = await loadQuestionSetById(questionSetId);
	if (!questionSet) return { indexed: 0, missing: true };
	return indexQuestionSet(questionSet, { llm });
}

/**
 * Matches a user question against indexed exam questions.
 * Returns { matched:false } or a protected-match descriptor. The matched
 * question's options and answer key are never loaded — only its text is
 * stored in the index, and it is never sent to the generation model.
 */
async function matchExamQuestion({ query, llm, threshold } = {}) {
	const text = String(query || '').trim();
	if (!text) return { matched: false };
	const provider = llm || getLlmProvider();
	const { embeddings } = await provider.embedContent({
		contents: [text],
		taskType: 'RETRIEVAL_QUERY',
	});
	const queryEmbedding = embeddings?.[0];
	if (!queryEmbedding) return { matched: false };

	const matches = await repository.searchSimilarQuestions({ queryEmbedding, limit: 3 });
	const top = matches[0];
	if (!top || top.score == null) return { matched: false };

	const minScore = Number.isFinite(Number(threshold))
		? Number(threshold)
		: env.AI_EXAM_QUESTION_MATCH_THRESHOLD;
	if (top.score < minScore) return { matched: false, score: top.score };

	return {
		matched: true,
		score: top.score,
		threshold: minScore,
		questionId: top.question_id,
		questionSetId: top.question_set_id,
		examId: top.exam_id,
		stage: top.stage,
		questionSetPublished: Boolean(top.is_published),
		questionSetAuthorized: Boolean(top.is_authorized),
	};
}

module.exports = {
	indexQuestionSet,
	indexQuestionSetById,
	rebuildAll,
	matchExamQuestion,
};
