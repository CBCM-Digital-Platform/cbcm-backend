const crypto = require('node:crypto');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const { sequelize } = require('../models');
const models = require('../models');
const AppError = require('../errors/app-error');
const storage = require('../providers/storage.provider');
const { getLlmProvider } = require('../providers/llm.provider');
const repository = require('../repositories/ai-knowledge.repository');
const { chunkText } = require('../utils/text-chunker.util');

const EMBEDDING_BATCH_SIZE = 32;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TEXT_MIME = 'text/plain';

// MIME types that can produce searchable text. Everything else — audio,
// video, presentations, archives — is recorded as `skipped` rather than
// failing or pretending to be indexed.
const INDEXABLE_MIME_TYPES = new Set([
	'application/pdf',
	DOCX_MIME,
	TEXT_MIME,
]);

function normalizeMimeType(mimeType) {
	return String(mimeType || '').split(';')[0].trim().toLowerCase();
}

function isIndexableMimeType(mimeType) {
	return INDEXABLE_MIME_TYPES.has(normalizeMimeType(mimeType));
}

function hashExtractedText(text) {
	return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

async function streamToBuffer(stream) {
	const chunks = [];
	for await (const chunk of stream) chunks.push(chunk);
	return Buffer.concat(chunks);
}

async function extractTextFromBuffer({ buffer, mimeType }) {
	const mime = normalizeMimeType(mimeType);
	if (mime === 'application/pdf') {
		const result = await pdfParse(buffer);
		return String(result?.text || '');
	}
	if (mime === DOCX_MIME) {
		const result = await mammoth.extractRawText({ buffer });
		return String(result?.value || '');
	}
	if (mime === TEXT_MIME) {
		return buffer.toString('utf8');
	}
	throw new AppError(`Unsupported knowledge document type: ${mimeType}.`, 400, 'FILE_TYPE_UNSUPPORTED');
}

async function loadDocumentFileBuffer(fileId) {
	const file = await models.UploadedFile.findByPk(fileId);
	if (!file) {
		throw new AppError('The document file was not found.', 404, 'FILE_NOT_FOUND');
	}
	const provider = storage.getStorageProviderForRecord(file);
	const opened = await provider.open(file.storage_key, {
		resourceType: file.cloudinary_resource_type ?? file.cloudinaryResourceType ?? null,
		format: file.cloudinary_format ?? file.cloudinaryFormat ?? null,
	});
	const buffer = await streamToBuffer(opened.stream);
	return { buffer, mimeType: file.mime_type, file };
}

async function embedChunks(llm, document, chunks) {
	const embeddings = [];
	for (let i = 0; i < chunks.length; i += EMBEDDING_BATCH_SIZE) {
		const batch = chunks.slice(i, i + EMBEDDING_BATCH_SIZE);
		const result = await llm.embedContent({
			contents: batch.map((chunk) => ({
				title: document.title,
				text: chunk.content,
			})),
			taskType: 'RETRIEVAL_DOCUMENT',
		});
		embeddings.push(...result.embeddings);
	}
	return embeddings;
}

/**
 * Ingests an approved document: extracts text, chunks it, embeds every chunk,
 * and stores chunks + vectors. Re-ingestion replaces existing chunks for the
 * document so duplicates cannot accumulate. Any failure is recorded on the
 * document's processing_status/processing_error — never silently marked done.
 */
async function ingestDocument(documentId, { llm } = {}) {
	const provider = llm || getLlmProvider();
	const document = await repository.findDocumentById(documentId);
	if (!document) {
		throw new AppError('Knowledge document not found.', 404, 'NOT_FOUND');
	}
	if (document.status !== 'approved') {
		throw new AppError('Only approved documents can be ingested.', 409, 'DOCUMENT_NOT_APPROVED');
	}

	const fileId = document.file_id;
	if (!fileId) {
		await repository.updateDocument(documentId, {
			processing_status: 'failed',
			processing_error: 'The document has no associated file.',
		});
		throw new AppError('The document has no associated file.', 400, 'VALIDATION_ERROR');
	}

	// Non-indexable content (audio, video, presentations, unsupported types)
	// is recorded as `skipped` — never as completed and never as silently
	// failed — so administrators can see exactly what was not indexed and why.
	const fileRecord = await models.UploadedFile.findByPk(fileId, { attributes: ['id', 'mime_type'] });
	if (fileRecord && !isIndexableMimeType(fileRecord.mime_type)) {
		const updated = await repository.updateDocument(documentId, {
			processing_status: 'skipped',
			processing_error: `Content type '${fileRecord.mime_type}' is not supported for AI indexing.`,
		});
		return { document: updated, chunksCreated: 0, skipped: true };
	}

	await repository.updateDocument(documentId, {
		processing_status: 'processing',
		processing_error: null,
	});

	try {
		const { buffer, mimeType } = await loadDocumentFileBuffer(fileId);
		const text = await extractTextFromBuffer({ buffer, mimeType });
		if (!text || !text.trim()) {
			throw new AppError('No readable text could be extracted from the document.', 422, 'EXTRACTION_EMPTY');
		}

		// Idempotency: identical extracted content skips re-embedding entirely.
		const contentHash = hashExtractedText(text);
		if (document.content_hash === contentHash && document.processing_status === 'completed') {
			const existingChunks = await repository.countChunksForDocument(documentId);
			return { document, chunksCreated: existingChunks, unchanged: true };
		}

		const chunks = chunkText(text);
		if (!chunks.length) {
			throw new AppError('The document produced no usable content chunks.', 422, 'EXTRACTION_EMPTY');
		}

		const embeddings = await embedChunks(provider, document, chunks);

		const version = await repository.findLatestVersion(documentId);
		await sequelize.transaction(async (transaction) => {
			await repository.deleteChunksForDocument(documentId, transaction);
			await repository.createChunksWithEmbeddings(
				chunks.map((chunk, index) => ({
					document_id: documentId,
					document_version_id: version?.id ?? null,
					chunk_index: chunk.chunkIndex ?? index,
					content: chunk.content,
					page_number: chunk.pageNumber ?? null,
					section_heading: chunk.sectionHeading ?? null,
					token_count: chunk.content.split(/\s+/).length,
					metadata: {
						extraction: normalizeMimeType(mimeType) === 'application/pdf'
							? 'pdf-parse'
							: (normalizeMimeType(mimeType) === TEXT_MIME ? 'plain-text' : 'mammoth'),
						source_mime_type: mimeType,
					},
					embedding: embeddings[index],
				})),
				{ transaction }
			);
		});

		const updated = await repository.updateDocument(documentId, {
			processing_status: 'completed',
			processing_error: null,
			content_hash: contentHash,
		});
		return {
			document: updated,
			chunksCreated: chunks.length,
		};
	} catch (error) {
		const message = error instanceof AppError ? error.message : (error?.message || 'Ingestion failed.');
		await repository.updateDocument(documentId, {
			processing_status: 'failed',
			processing_error: String(message).slice(0, 2000),
		}).catch(() => {});
		throw error instanceof AppError ? error : new AppError(`Document ingestion failed: ${message}`, 500, 'INGESTION_FAILED');
	}
}

module.exports = {
	ingestDocument,
	extractTextFromBuffer,
	loadDocumentFileBuffer,
	isIndexableMimeType,
	hashExtractedText,
	INDEXABLE_MIME_TYPES,
	DOCX_MIME,
};
