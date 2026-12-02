const service = require('../services/learning.service');
const moduleDto = require('../dtos/response/module.response.dto');
const learningMapper = require('../mappers/learning.mapper');
const validator = require('../validators/learning.validator');

const cycleIdFromQuery = (query = {}) => {
	const value = query.cycleId ?? query.cycle_id;
	return value == null ? undefined : validator.parseId(value, 'cycleId');
};
const asyncHandler = (handler) => (req, res, next) => {
	Promise.resolve(handler(req, res, next)).catch(next);
};

module.exports = {
	listModules: asyncHandler(async (req, res) => {
		const role = String(req.user.role).toLowerCase();
		if (role === 'mentee') {
			const modules = await service.getMyModules(req.user.id);
			return res.json({ success: true, data: modules.map(learningMapper.toProgress) });
		}
		const modules = await service.listModules({
			status: req.query.status,
			thematicAreaId: req.query.thematicAreaId || req.query.thematic_area_id,
			createdBy: req.query.createdBy || req.query.created_by,
			publishedOnly: role === 'mentor' || req.query.publishedOnly === 'true',
			authorizedOnly: role === 'mentor' || req.query.authorizedOnly === 'true',
		}, req.user);
		return res.json({ success: true, data: modules.map((module) => moduleDto.toModule(module)) });
	}),
	getModule: asyncHandler(async (req, res) => {
		const moduleRecord = await service.getModule(req.params.id, req.user);
		return res.json({ success: true, data: moduleDto.toModule(moduleRecord) });
	}),
	createModule: asyncHandler(async (req, res) => {
		const moduleRecord = await service.createModule({ ...req.learningInput, createdBy: req.user.id, updatedBy: req.user.id }, req.user);
		return res.status(201).json({ success: true, data: moduleDto.toModule(moduleRecord) });
	}),
	updateModule: asyncHandler(async (req, res) => {
		const moduleRecord = await service.updateModule(req.params.id, { ...req.learningInput, updatedBy: req.user.id }, req.user);
		return res.json({ success: true, data: moduleDto.toModule(moduleRecord) });
	}),
	deleteModule: asyncHandler(async (req, res) => {
		await service.deleteModule(req.params.id, req.user);
		return res.json({ success: true, data: { deleted: true } });
	}),
	getMenteeModules: asyncHandler(async (req, res) => {
		const menteeId = req.params.menteeId;
		if (String(req.user.role).toLowerCase() === 'mentor') {
			await service.assertMentorCanAccessMentee({ mentorId: req.user.id, menteeId });
		}
		return res.json({
			success: true,
			data: (await service.getMenteeModules(
				menteeId,
				req.user
			)).map(learningMapper.toProgress),
		});
	}),
	assignModuleToMentee: asyncHandler(async (req, res) => {
		const progress = await service.assignModuleToMentee({
			moduleId: req.params.moduleId,
			menteeId: req.params.menteeId,
			cycleId: null,
			actor: req.user,
		});
		return res.status(201).json({ success: true, data: learningMapper.toProgress(progress) });
	}),
	listModuleMentees: asyncHandler(async (req, res) => {
		const records = await service.listModuleMentees({ moduleId: req.params.moduleId, actor: req.user });
		return res.json({ success: true, data: records.map(learningMapper.toProgress) });
	}),
	revokeModuleAssignment: asyncHandler(async (req, res) => {
		const result = await service.revokeModuleAssignment({
			moduleId: req.params.moduleId,
			menteeId: req.params.menteeId,
			cycleId: req.query.cycleId == null ? undefined : validator.parseId(req.query.cycleId, 'cycleId'),
			actor: req.user,
		});
		return res.json({ success: true, data: result });
	}),
	getMyModules: asyncHandler(async (req, res) => {
		const records = await service.getMyModules(req.user.id);
		return res.json({ success: true, data: records.map(learningMapper.toProgress) });
	}),
	getMyModuleProgress: asyncHandler(async (req, res) => {
		const record = await service.getMyModuleProgress({
			menteeId: req.user.id,
			moduleId: req.params.moduleId,
			cycleId: cycleIdFromQuery(req.query),
		});
		return res.json({ success: true, data: record });
	}),
	getResourceProgress: asyncHandler(async (req, res) => {
		const progress = await service.getResourceProgress({
			menteeId: req.user.id,
			moduleId: req.params.moduleId,
			cycleId: cycleIdFromQuery(req.query),
		});
		return res.json({ success: true, data: progress });
	}),
	confirmModuleCompletion: asyncHandler(async (req, res) => {
		const progress = await service.confirmModuleCompletion({
			menteeId: req.user.id,
			moduleId: req.params.moduleId,
			cycleId: cycleIdFromQuery(req.query),
		});
		return res.json({ success: true, data: learningMapper.toProgress(progress) });
	}),
};
