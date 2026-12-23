// Live dev-DB verification of learning-material -> AI knowledge sync lifecycle.
// Creates dedicated __AI_SYNC_TEST__ records only; cleans up afterwards.
require('dotenv').config();
const models = require('../src/models');
const material = require('../src/services/ai-material-ingestion.service');
const { AIDocument, AIDocumentChunk, AIDocumentVersion, LearningModule, Resource } = models;

const FILE_ID = 50; // existing Cloudinary PDF (read-only reference)
const log = (step, data) => console.log(`[${step}]`, JSON.stringify(data));

(async () => {
	let moduleRecord = null;
	let resource = null;
	let documentId = null;
	try {
		moduleRecord = await LearningModule.create({
			title: '__AI_SYNC_TEST__ module',
			status: 'published',
			is_published: true,
			is_authorized: true,
		});
		resource = await Resource.create({
			title: '__AI_SYNC_TEST__ material',
			type: 'pdf',
			module_id: moduleRecord.id,
			file_id: FILE_ID,
			category: 'PARTICIPANT_MANUAL',
			is_required: false,
		});
		log('setup', { moduleId: moduleRecord.id, resourceId: resource.id });

		// 1. Publish -> automatic sync + ingestion
		const sync1 = await material.syncResource(resource.id, { ingest: true });
		let doc = await material.findKnowledgeDocument(resource.id);
		documentId = doc?.id;
		const chunks1 = documentId ? await AIDocumentChunk.count({ where: { document_id: documentId } }) : 0;
		log('publish-sync', { ...sync1, docStatus: doc?.status, processing: doc?.processing_status, chunks: chunks1, hash: Boolean(doc?.content_hash), scope: doc?.access_scope, source: [doc?.source_type, doc?.source_kind, doc?.source_id], moduleId: doc?.module_id });

		// 2. Unpublish module -> retract (archive, chunks excluded from retrieval)
		await moduleRecord.update({ is_published: false });
		const unpub = await material.syncModuleResources(moduleRecord.id);
		doc = await material.findKnowledgeDocument(resource.id);
		const chunks2 = documentId ? await AIDocumentChunk.count({ where: { document_id: documentId } }) : 0;
		log('unpublish-sync', { summary: unpub, docStatus: doc?.status, processing: doc?.processing_status, chunks: chunks2 });

		// 3. Republish -> re-ingest
		await moduleRecord.update({ is_published: true });
		const repub = await material.syncModuleResources(moduleRecord.id, { ingest: true });
		doc = await AIDocument.findByPk(documentId);
		const chunks3 = await AIDocumentChunk.count({ where: { document_id: documentId } });
		log('republish-sync', { summary: repub, docStatus: doc?.status, processing: doc?.processing_status, chunks: chunks3, hash: Boolean(doc?.content_hash) });

		// 4. Resource update (title) -> metadata propagates
		await resource.update({ title: '__AI_SYNC_TEST__ material v2' });
		await material.syncResource(resource.id, { ingest: false });
		doc = await AIDocument.findByPk(documentId);
		log('update-sync', { docTitle: doc?.title, status: doc?.status, processing: doc?.processing_status });

		// 5. Resource deletion -> knowledge removed
		await resource.destroy();
		const del = await material.syncResource(resource.id, { ingest: false });
		doc = await AIDocument.findByPk(documentId);
		const chunks5 = await AIDocumentChunk.count({ where: { document_id: documentId } });
		log('delete-sync', { result: del, docStatus: doc?.status, processing: doc?.processing_status, chunks: chunks5 });
	} finally {
		// Cleanup dedicated test rows only.
		if (documentId) {
			await AIDocumentChunk.destroy({ where: { document_id: documentId } }).catch(() => {});
			await AIDocumentVersion.destroy({ where: { document_id: documentId } }).catch(() => {});
			await AIDocument.destroy({ where: { id: documentId } }).catch(() => {});
		}
		if (resource) await Resource.destroy({ where: { id: resource.id } }).catch(() => {});
		if (moduleRecord) await LearningModule.destroy({ where: { id: moduleRecord.id } }).catch(() => {});
		log('cleanup', { done: true });
		await models.sequelize.close();
	}
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
