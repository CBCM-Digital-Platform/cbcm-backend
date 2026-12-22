const { getLlmProvider } = require('./llm.provider');
const knowledgeRepository = require('../repositories/ai-knowledge.repository');
const { geminiConfig } = require('../config/gemini.config');
const Role = require('../enums/role.enum');

const ROLE_ACCESS_SCOPE = Object.freeze({
	[Role.MENTOR]: 'mentors',
	[Role.MENTEE]: 'mentees',
	[Role.FACILITY_ADMIN]: 'facility_admins',
	[Role.ADMIN]: 'all',
});

function createRagRetriever({ llm, repository } = {}) {
	const provider = llm || getLlmProvider();
	const repo = repository || knowledgeRepository;

	async function retrieve({ query, limit, filters = {} } = {}) {
		const text = String(query || '').trim();
		if (!text && !filters.embedding) return [];
		let queryEmbedding = filters.embedding || null;
		if (!queryEmbedding) {
			const { embeddings } = await provider.embedContent({
				contents: [text],
				taskType: 'RETRIEVAL_QUERY',
			});
			queryEmbedding = embeddings[0];
		}
		const accessScope = filters.accessScope || 'all';
		const chunks = await repo.searchSimilarChunks({
			queryEmbedding,
			limit: limit || geminiConfig.maxRetrievedChunks,
			language: filters.language || null,
			thematicAreaId: filters.thematicAreaId || null,
			accessScope,
			documentId: filters.documentId || null,
			allowedThematicAreaIds: filters.allowedThematicAreaIds,
			excludeExamContent: filters.excludeExamContent !== false,
		});
		return chunks;
	}

	// Diagnostic retrieval for authorized administrators — same pipeline but
	// allows inspecting raw chunks without an access-scope downgrade.
	async function retrieveForDiagnostics({ query, limit, filters = {} } = {}) {
		return retrieve({ query, limit: limit || 10, filters: { ...filters, accessScope: filters.accessScope || 'all' } });
	}

	return {
		name: 'pgvector-gemini',
		retrieve,
		retrieveForDiagnostics,
	};
}

let sharedRetriever = null;

function getRagRetriever() {
	if (!sharedRetriever) {
		sharedRetriever = createRagRetriever();
	}
	return sharedRetriever;
}

module.exports = {
	createRagRetriever,
	getRagRetriever,
	ROLE_ACCESS_SCOPE,
};
