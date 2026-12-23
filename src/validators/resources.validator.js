const AppError = require('../errors/app-error');
const LearningMaterialCategory = require('../enums/learning-material-category.enum');

const ALLOWED_TYPES = Object.freeze(['pdf', 'audio', 'video', 'presentation']);
const ALLOWED_CATEGORIES = Object.freeze(Object.values(LearningMaterialCategory));
const THEMATIC_AREA_CATEGORIES = Object.freeze([
	LearningMaterialCategory.PARTICIPANT_MANUAL,
	LearningMaterialCategory.FACILITATOR_GUIDE,
]);
const invalid = (message) => new AppError(message, 400, 'VALIDATION_ERROR');
const parseUrl = (value) => {
	if (typeof value !== 'string' || !value.trim()) return null;
	let parsed;
	try {
		parsed = new URL(value.trim());
	} catch {
		throw invalid('url must be a valid HTTP or HTTPS URL.');
	}
	if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
		throw invalid('url must be a valid HTTP or HTTPS URL.');
	}
	return value.trim();
};
const parseId = (value, field = 'id') => {
	const id = Number(value);
	if (!Number.isSafeInteger(id) || id <= 0) throw invalid(`${field} must be a positive integer.`);
	return id;
};
const parseType = (value, field = 'type') => {
	if (!value || typeof value !== 'string' || !ALLOWED_TYPES.includes(value.trim().toLowerCase())) throw invalid(`${field} must be one of: ${ALLOWED_TYPES.join(', ')}.`);
	return value.trim().toLowerCase();
};
const parseCategory = (value, field = 'category') => {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'string' || !ALLOWED_CATEGORIES.includes(value)) throw invalid(`${field} must be one of: ${ALLOWED_CATEGORIES.join(', ')}.`);
	return value;
};
const parseTitle = (value, field = 'title') => {
	if (typeof value !== 'string' || !value.trim() || value.trim().length > 255) throw invalid(`${field} is required and must not exceed 255 characters.`);
	return value.trim();
};
const parseRequired = (value) => {
	if (typeof value !== 'boolean') throw invalid('is_required must be a boolean.');
	return value;
};

function validateMaterialClassification({ category, isRequired, moduleId }) {
	if (THEMATIC_AREA_CATEGORIES.includes(category) && moduleId != null) {
		throw invalid(`${category} must be associated directly with a thematic area, not a learning module.`);
	}
	if (!THEMATIC_AREA_CATEGORIES.includes(category) && moduleId == null) {
		throw invalid('module_id is required for module-specific learning resources.');
	}
	if (category === LearningMaterialCategory.FACILITATOR_GUIDE && isRequired) throw invalid('FACILITATOR_GUIDE cannot be required for mentees.');
}

function validateCreate(body = {}) {
	if (!body || typeof body !== 'object') throw invalid('Request payload is required.');
	const allowed = ['title', 'type', 'thematic_area_id', 'thematicAreaId', 'module_id', 'moduleId', 'file_id', 'fileId', 'url', 'category', 'is_required', 'isRequired'];
	const unsupported = Object.keys(body).filter((field) => !allowed.includes(field));
	if (unsupported.length) throw invalid(`Unsupported fields: ${unsupported.join(', ')}.`);
	const title = parseTitle(body.title);
	const type = parseType(body.type);
	const rawAreaId = body.thematic_area_id !== undefined ? body.thematic_area_id : body.thematicAreaId;
	if (rawAreaId == null || rawAreaId === '') throw invalid('thematic_area_id is required.');
	const thematic_area_id = parseId(rawAreaId, 'thematic_area_id');
	const category = parseCategory(body.category);
	if (!category) throw invalid('category is required.');
	const rawModuleId = body.module_id !== undefined ? body.module_id : body.moduleId;
	const module_id = rawModuleId == null || rawModuleId === '' ? null : parseId(rawModuleId, 'module_id');
	const rawFileId = body.file_id !== undefined ? body.file_id : body.fileId;
	const file_id = rawFileId == null || rawFileId === '' ? null : parseId(rawFileId, 'file_id');
	const url = parseUrl(body.url);
	if (type === 'video' && !url && !file_id) {
		throw invalid('VIDEO resources require either a valid url or file_id.');
	}
	if (type !== 'video' && !file_id) throw invalid('file_id is required.');
	const rawRequired = body.is_required !== undefined ? body.is_required : body.isRequired;
	const is_required = rawRequired === undefined ? category !== LearningMaterialCategory.FACILITATOR_GUIDE : parseRequired(rawRequired);
	validateMaterialClassification({ category, isRequired: is_required, moduleId: module_id });
	return { title, type, thematic_area_id, module_id, file_id, url, category, is_required };
}

function validateUpdate(body = {}, current = {}) {
	if (!body || typeof body !== 'object' || !Object.keys(body).length) throw invalid('At least one field must be provided for update.');
	const allowed = ['title', 'type', 'thematic_area_id', 'thematicAreaId', 'module_id', 'moduleId', 'file_id', 'fileId', 'url', 'category', 'is_required', 'isRequired'];
	const unsupported = Object.keys(body).filter((field) => !allowed.includes(field));
	if (unsupported.length) throw invalid(`Unsupported fields: ${unsupported.join(', ')}.`);
	const result = {};
	if (body.title !== undefined) result.title = parseTitle(body.title);
	if (body.type !== undefined) result.type = parseType(body.type);
	const area = body.thematic_area_id !== undefined ? body.thematic_area_id : body.thematicAreaId;
	if (area !== undefined) result.thematic_area_id = area === null ? null : parseId(area, 'thematic_area_id');
	const moduleId = body.module_id !== undefined ? body.module_id : body.moduleId;
	if (moduleId !== undefined) result.module_id = moduleId === null ? null : parseId(moduleId, 'module_id');
	const fileId = body.file_id !== undefined ? body.file_id : body.fileId;
	if (fileId !== undefined) result.file_id = fileId === null ? null : parseId(fileId, 'file_id');
	if (body.url !== undefined) result.url = parseUrl(body.url);
	if (body.category !== undefined) result.category = parseCategory(body.category);
	const required = body.is_required !== undefined ? body.is_required : body.isRequired;
	if (required !== undefined) result.is_required = parseRequired(required);
	const category = result.category !== undefined ? result.category : current.category ?? null;
	const effectiveRequired = result.is_required !== undefined ? result.is_required : current.is_required;
	const effectiveType = result.type !== undefined ? result.type : current.type;
	const effectiveFileId = result.file_id !== undefined ? result.file_id : current.file_id;
	const effectiveUrl = result.url !== undefined ? result.url : current.url;
	if (effectiveType === 'video' && !effectiveUrl && !effectiveFileId) {
		throw invalid('VIDEO resources require either a valid url or file_id.');
	}
	validateMaterialClassification({ category, isRequired: effectiveRequired, moduleId: result.module_id !== undefined ? result.module_id : current.module_id });
	return result;
}

function validateList(query = {}) {
	const page = query.page !== undefined ? parseId(query.page, 'page') : 1;
	const limit = query.limit !== undefined ? Math.min(parseId(query.limit, 'limit'), 100) : 20;
	const rawArea = query.thematic_area_id ?? query.thematicAreaId;
	const thematic_area_id = rawArea !== undefined && rawArea !== '' ? parseId(rawArea, 'thematic_area_id') : undefined;
	const rawModule = query.module_id ?? query.moduleId;
	const module_id = rawModule !== undefined && rawModule !== '' ? parseId(rawModule, 'module_id') : undefined;
	const type = query.type !== undefined && query.type !== '' ? parseType(query.type) : undefined;
	const category = query.category !== undefined && query.category !== '' ? parseCategory(query.category) : undefined;
	return { page, limit, thematic_area_id, module_id, type, category };
}

function parseResourceAssignment(body = {}) {
	if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Request payload is required.');
	const mentee_id = parseId(body.mentee_id ?? body.menteeId, 'mentee_id');
	const cycle_id = body.cycle_id == null && body.cycleId == null ? undefined : parseId(body.cycle_id ?? body.cycleId, 'cycle_id');
	return { mentee_id, ...(cycle_id === undefined ? {} : { cycle_id }) };
}

function parseResourceAssignments(body = {}) {
	if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.mentee_ids) || !body.mentee_ids.length) {
		throw invalid('mentee_ids must be a non-empty array.');
	}
	const mentee_ids = body.mentee_ids.map((id) => parseId(id, 'mentee_ids item'));
	if (new Set(mentee_ids).size !== mentee_ids.length) throw invalid('mentee_ids must not contain duplicates.');
	return { mentee_ids };
}

module.exports = { parseId, parseResourceAssignment, parseResourceAssignments, validateCreate, validateUpdate, validateList, validateMaterialClassification };
