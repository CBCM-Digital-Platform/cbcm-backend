const AppError = require('../errors/app-error');
const LearningPermission = require('../enums/learning-permission.enum');

const invalid = (message) => new AppError(message, 400, 'VALIDATION_ERROR');

const parseId = (value, field = 'id') => {
	const id = Number(value);
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw invalid(`${field} must be a positive integer.`);
	}
	return id;
};

const parseBoolean = (value, fallback, field) => {
	if (value === undefined || value === null) return fallback;
	if (value === true || value === 1 || value === '1' || value === 'true') return true;
	if (value === false || value === 0 || value === '0' || value === 'false') return false;
	throw invalid(`${field} must be a boolean.`);
};

const parseModule = (body = {}) => {
	const title = typeof body.title === 'string' ? body.title.trim() : '';
	if (!title) throw invalid('title is required.');
	const estimatedDurationMinutes = body.estimatedDurationMinutes ?? body.estimated_duration_minutes ?? 0;
	const orderNumber = Number(body.orderNumber ?? body.order_number ?? 0);
	if (!Number.isSafeInteger(Number(estimatedDurationMinutes)) || Number(estimatedDurationMinutes) < 0) {
		throw invalid('estimatedDurationMinutes must be a non-negative integer.');
	}
	if (!Number.isSafeInteger(orderNumber) || orderNumber < 0) throw invalid('orderNumber must be a non-negative integer.');
	const thematicAreaId = body.thematicAreaId ?? body.thematic_area_id;
	return {
		title,
		description: typeof body.description === 'string' ? body.description.trim() : null,
		thematicAreaId: thematicAreaId == null ? null : parseId(thematicAreaId, 'thematicAreaId'),
		protocolSummary: typeof body.protocolSummary === 'string' ? body.protocolSummary.trim() : null,
		status: body.status || 'draft',
		orderNumber,
		isPublished: parseBoolean(body.isPublished ?? body.is_published, false, 'isPublished'),
		isAuthorized: parseBoolean(body.isAuthorized ?? body.is_authorized, false, 'isAuthorized'),
		estimatedDurationMinutes: Number(estimatedDurationMinutes),
	};
};

const parsePartial = (parser, body, aliases) => {
	const parsed = parser({ ...body, title: body.title ?? '__partial_payload__' });
	for (const [field, acceptedNames] of Object.entries(aliases)) {
		if (!acceptedNames.some((name) => Object.hasOwn(body, name))) delete parsed[field];
	}
	if (Object.keys(parsed).length === 0) throw invalid('At least one field is required.');
	return parsed;
};

const parseModulePatch = (body = {}) => parsePartial(parseModule, body, {
	title: ['title'],
	description: ['description'],
	thematicAreaId: ['thematicAreaId', 'thematic_area_id'],
	protocolSummary: ['protocolSummary', 'protocol_summary'],
	status: ['status'],
	orderNumber: ['orderNumber', 'order_number'],
	isPublished: ['isPublished', 'is_published'],
	isAuthorized: ['isAuthorized', 'is_authorized'],
	estimatedDurationMinutes: ['estimatedDurationMinutes', 'estimated_duration_minutes'],
});
const parseMentorId = (body = {}) => {
	const mentorId = Number(body.mentorId ?? body.mentor_id ?? null);
	if (!Number.isSafeInteger(mentorId) || mentorId <= 0) {
		throw invalid('mentorId is required and must be a positive integer.');
	}
	return { mentorId };
};

const parseLearningPermission = (permission) => {
	if (!Object.values(LearningPermission).includes(permission)) {
		throw invalid('permission must be a supported learning permission.');
	}
	return permission;
};

const parseMentorPermissionGrant = (body = {}) => {
	const { mentorId } = parseMentorId(body);
	return { mentorId };
};

const parseMenteeId = (body = {}) => {
	const menteeId = parseId(body.menteeId ?? body.mentee_id, 'menteeId');
	return { menteeId };
};

const parseModuleAccess = (body = {}) => {
	if (body.cycleId !== undefined || body.cycle_id !== undefined) {
		throw invalid('cycleId must not be provided; it is automatically resolved from the mentor-mentee assignment.');
	}
	return {};
};

module.exports = {
	parseId,
	parseModule,
	parseModulePatch,
	parseMentorId,
	parseLearningPermission,
	parseMentorPermissionGrant,
	parseMenteeId,
	parseModuleAccess,
};
