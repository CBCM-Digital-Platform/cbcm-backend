const { Op } = require('sequelize');
const { sequelize } = require('../models');
const models = require('../models');
const knowledgeRepository = require('../repositories/ai-knowledge.repository');
const ingestionService = require('./ai-ingestion.service');

// Syncs learning-management materials into the shared AI knowledge base.
// Each eligible Resource gets exactly one ai_documents row
// (source_type='learning_material', source_kind='resource', source_id=resource.id)
// whose chunks are produced by the same ingestion pipeline used for manual
// AI Knowledge uploads — no second upload is ever required.
//
// Publication rules mirror the learning platform:
//   - module-linked resources are retrievable only while their module is
//     published + authorized (status 'published');
//   - thematic-area materials (module_id NULL) are treated as published;
//   - EXAMINATION / ANSWER_KEY categories are never indexed for chat
//     retrieval — they are excluded outright;
//   - FACILITATOR_GUIDE materials are restricted to mentor+admin retrieval
//     via access_scope='mentors'.

const SOURCE_TYPE = 'learning_material';
const SOURCE_KIND_RESOURCE = 'resource';

// Categories that must never enter ordinary AI retrieval.
const EXCLUDED_CATEGORIES = new Set(['EXAMINATION', 'ANSWER_KEY']);

const isModulePublishedAndAuthorized = (module) => (
	Boolean(module?.is_published)
	&& Boolean(module?.is_authorized)
	&& String(module?.status || '').toLowerCase() === 'published'
);

function accessScopeForResource(resource) {
	return resource?.category === 'FACILITATOR_GUIDE' ? 'mentors' : 'all';
}

function categoryForResource(resource) {
	return resource?.category || 'learning_material';
}

async function findKnowledgeDocument(resourceId, { transaction } = {}) {
	return knowledgeRepository.findDocumentBySource({
		sourceType: SOURCE_TYPE,
		sourceKind: SOURCE_KIND_RESOURCE,
		sourceId: resourceId,
	}, { transaction });
}

async function archiveKnowledgeDocument(documentId) {
	if (!documentId) return null;
	return knowledgeRepository.updateDocument(documentId, {
		status: 'archived',
		processing_status: 'pending',
		processing_error: null,
		updated_at: new Date(),
	});
}

async function removeKnowledgeDocument(documentId) {
	if (!documentId) return;
	await sequelize.transaction(async (transaction) => {
		await knowledgeRepository.deleteChunksForDocument(documentId, transaction);
		await knowledgeRepository.updateDocument(documentId, {
			status: 'archived',
			processing_status: 'pending',
			processing_error: null,
			updated_at: new Date(),
		}, transaction);
	});
}

/**
 * Archives (or removes) the AI knowledge document for a resource that can no
 * longer be retrieved — unpublished module, excluded category, deleted file,
 * or deleted resource.
 */
async function retractResourceKnowledge(resourceId, { destroy = false } = {}) {
	const document = await findKnowledgeDocument(resourceId);
	if (!document) return { action: 'none' };
	if (destroy) {
		await removeKnowledgeDocument(document.id);
		return { action: 'removed', documentId: document.id };
	}
	await archiveKnowledgeDocument(document.id);
	return { action: 'archived', documentId: document.id };
}

async function upsertKnowledgeDocument(resource, module, { actor } = {}) {
	const existing = await findKnowledgeDocument(resource.id);
	const now = new Date();
	const fileChanged = existing && Number(existing.file_id) !== Number(resource.file_id);
	const data = {
		title: resource.title,
		category: categoryForResource(resource),
		thematic_area_id: resource.thematic_area_id ?? null,
		module_id: resource.module_id ?? null,
		access_scope: accessScopeForResource(resource),
		is_exam_content: false,
		source_type: SOURCE_TYPE,
		source_kind: SOURCE_KIND_RESOURCE,
		source_id: resource.id,
		file_id: resource.file_id ?? null,
		uploaded_by: existing?.uploaded_by ?? resource.created_by ?? actor?.id ?? null,
		updated_at: now,
	};

	if (!existing) {
		let created;
		try {
			created = await knowledgeRepository.createDocument({
				...data,
				status: 'approved',
				processing_status: 'pending',
				created_at: now,
			});
		} catch (error) {
			// A concurrent sync may have won the find-then-create race; the
			// uq_ai_documents_source index makes the loser re-resolve instead
			// of producing a duplicate document.
			if (error?.name !== 'SequelizeUniqueConstraintError') throw error;
			const winner = await findKnowledgeDocument(resource.id);
			if (!winner) throw error;
			return upsertKnowledgeDocument(resource, module, { actor });
		}
		await knowledgeRepository.createDocumentVersion({
			document_id: created.id,
			version_number: 1,
			file_id: resource.file_id ?? null,
			status: 'active',
			created_by: data.uploaded_by,
			created_at: now,
		});
		return { document: created, created: true, reingest: true };
	}

	// A replaced file invalidates prior chunks: reset processing so the new
	// content is extracted, chunked, and embedded again.
	const reingest = fileChanged
		|| existing.status !== 'approved'
		|| ['failed', 'pending', 'skipped'].includes(existing.processing_status)
		|| !existing.content_hash;
	const updated = await knowledgeRepository.updateDocument(existing.id, {
		...data,
		status: 'approved',
		...(fileChanged ? { content_hash: null, processing_status: 'pending', processing_error: null } : {}),
	});
	// Return the persisted instance — spreading a Sequelize model does not
	// copy attributes, so `{ ...existing }` would lose `id` and break the
	// subsequent ingestDocument(document.id) call on re-syncs.
	return { document: updated || existing, created: false, reingest };
}

/**
 * Synchronizes one resource with the AI knowledge base.
 * Returns a small action descriptor; never throws for expected states.
 */
async function syncResource(resourceId, { ingest = true, llm } = {}) {
	const resource = await models.Resource.findByPk(resourceId);
	if (!resource) {
		return retractResourceKnowledge(resourceId, { destroy: true });
	}

	if (EXCLUDED_CATEGORIES.has(String(resource.category || '').toUpperCase())) {
		return retractResourceKnowledge(resourceId);
	}

	let module = null;
	if (resource.module_id) {
		module = await models.LearningModule.findByPk(resource.module_id, {
			attributes: ['id', 'is_published', 'is_authorized', 'status'],
		});
		if (!module || !isModulePublishedAndAuthorized(module)) {
			return retractResourceKnowledge(resourceId);
		}
	}

	if (!resource.file_id) {
		// Link/text-only resources have no extractable file content.
		return retractResourceKnowledge(resourceId);
	}

	const { document, reingest } = await upsertKnowledgeDocument(resource, module);
	if (!ingest || !reingest) {
		return { action: 'synced', documentId: document.id, ingested: false };
	}
	const result = await ingestionService.ingestDocument(document.id, { llm });
	return {
		action: 'synced',
		documentId: document.id,
		ingested: true,
		chunksCreated: result?.chunksCreated ?? 0,
		skipped: Boolean(result?.skipped),
		unchanged: Boolean(result?.unchanged),
	};
}

// Fire-and-forget variant for request-path hooks: indexing must never block
// or fail the learning-material operation that triggered it.
function scheduleResourceSync(resourceId) {
	setImmediate(() => {
		syncResource(resourceId, { ingest: true })
			.catch((error) => {
				console.error(`AI knowledge sync failed for resource ${resourceId}:`, error?.message || error);
			});
	});
}

async function syncModuleResources(moduleId, { ingest = false } = {}) {
	const resources = await models.Resource.findAll({
		where: { module_id: moduleId },
		attributes: ['id'],
	});
	const summary = { total: resources.length, synced: 0, retracted: 0, failed: 0 };
	for (const resource of resources) {
		try {
			const result = await syncResource(resource.id, { ingest });
			if (result?.action === 'synced') summary.synced += 1;
			else summary.retracted += 1;
		} catch (error) {
			summary.failed += 1;
			console.error(`AI knowledge sync failed for resource ${resource.id}:`, error?.message || error);
		}
	}
	return summary;
}

function scheduleModuleSync(moduleId) {
	setImmediate(() => {
		syncModuleResources(moduleId)
			.catch((error) => {
				console.error(`AI knowledge sync failed for module ${moduleId}:`, error?.message || error);
			});
	});
}

/**
 * Backfills AI knowledge ingestion for existing published learning materials.
 * Processes resources with files in batches; idempotent via the per-resource
 * ai_documents row and the content-hash short-circuit in ingestion.
 */
async function backfill({ limit = 50, offset = 0, ingest = true, llm } = {}) {
	const batchSize = Math.min(Math.max(Number(limit) || 50, 1), 200);
	const resources = await models.Resource.findAll({
		where: { file_id: { [Op.ne]: null } },
		attributes: ['id'],
		order: [['id', 'ASC']],
		limit: batchSize,
		offset: Number(offset) || 0,
	});
	const summary = {
		processed: 0,
		synced: 0,
		retracted: 0,
		unchanged: 0,
		skipped: 0,
		failed: 0,
		errors: [],
		hasMore: resources.length === batchSize,
	};
	for (const resource of resources) {
		summary.processed += 1;
		try {
			const result = await syncResource(resource.id, { ingest, llm });
			if (result?.action === 'synced') summary.synced += 1;
			else summary.retracted += 1;
			if (result?.unchanged) summary.unchanged += 1;
			if (result?.skipped) summary.skipped += 1;
		} catch (error) {
			summary.failed += 1;
			if (summary.errors.length < 20) {
				summary.errors.push({ resourceId: resource.id, error: error?.message || 'sync failed' });
			}
		}
	}
	return summary;
}

module.exports = {
	SOURCE_TYPE,
	SOURCE_KIND_RESOURCE,
	EXCLUDED_CATEGORIES,
	findKnowledgeDocument,
	archiveKnowledgeDocument,
	removeKnowledgeDocument,
	retractResourceKnowledge,
	upsertKnowledgeDocument,
	syncResource,
	scheduleResourceSync,
	syncModuleResources,
	scheduleModuleSync,
	backfill,
};
