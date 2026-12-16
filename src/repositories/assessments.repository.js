// src/repositories/assessments.repository.js
const { Op } = require('sequelize');
const { Assessment, AssessmentCriteriaScore, AssessmentChecklistItem, AssessmentEvidence, AssessmentPracticalResult, AssessmentPracticalItemResult, User, Facility, MentorshipCycle, ThematicArea, LearningModule, PracticalChecklist, PracticalChecklistItem } = require('../models');

async function findAll(options = {}) {
	return Assessment.findAll(options);
}

async function findById(id, options = {}) {
	return Assessment.findByPk(id, options);
}

async function findOne(where, options = {}) {
	return Assessment.findOne({ where, ...options });
}

async function findMany(where, options = {}) {
	return Assessment.findAll({ where, ...options });
}

async function findEligibleForExamResult({ menteeId, cycleId, thematicAreaId }, options = {}) {
	return Assessment.findAll({
		where: {
			mentee_id: menteeId,
			cycle_id: cycleId,
			thematic_area_id: thematicAreaId,
			status: { [Op.in]: ['draft', 'in_review'] },
		},
		...options,
	});
}

async function create(data, options = {}) {
	return Assessment.create(data, options);
}

async function update(id, data, options = {}) {
	const [count] = await Assessment.update(data, { where: { id }, ...options });
	if (count === 0) return null;
	return findById(id, options);
}

async function destroy(id, options = {}) {
	const count = await Assessment.destroy({ where: { id }, ...options });
	return count > 0;
}

async function count(where = {}) {
	return Assessment.count({ where });
}

async function findWithIncludes(id) {
	return Assessment.findByPk(id, {
		include: [
			{ model: User, as: 'mentee', attributes: ['id', 'full_name', 'email', 'role', 'facility_id'], required: false },
			{ model: User, as: 'mentor', attributes: ['id', 'full_name', 'email', 'role', 'facility_id'], required: false },
			{ model: User, as: 'updatedBy', attributes: ['id', 'full_name', 'email'], required: false },
			{ model: Facility, as: 'facility', attributes: ['id', 'name', 'type', 'level'], required: false },
			{ model: MentorshipCycle, as: 'cycle', attributes: ['id', 'name', 'status', 'start_date', 'end_date'], required: false },
			{ model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'], required: false },
			{ model: AssessmentCriteriaScore, as: 'criteriaScores', required: false },
			{
				model: AssessmentChecklistItem, as: 'checklistItems', required: false,
				include: [{
					model: PracticalChecklistItem, as: 'templateItem', required: false,
					attributes: ['id', 'checklist_id'],
					include: [{
						model: PracticalChecklist, as: 'checklist', required: false,
						attributes: ['id', 'module_id', 'procedure', 'title', 'version', 'thematic_area_id'],
						include: [{
							model: LearningModule, as: 'module', required: false,
							attributes: ['id', 'title'],
						}],
					}],
				}],
			},
			{ model: AssessmentEvidence, as: 'evidence', required: false },
			{
				model: AssessmentPracticalResult, as: 'practicalResults', required: false,
				include: [
					{ model: LearningModule, as: 'module', attributes: ['id', 'title'], required: false },
					{ model: PracticalChecklist, as: 'practicalChecklist', attributes: ['id', 'procedure', 'title', 'version', 'module_id'], required: false },
					{ model: User, as: 'evaluatedBy', attributes: ['id', 'full_name', 'email'], required: false },
					{ model: AssessmentPracticalItemResult, as: 'itemResults', required: false },
				],
			},
		],
	});
}

async function findManyWithIncludes(where, options = {}) {
	return Assessment.findAndCountAll({
		where,
		include: [
			{ model: User, as: 'mentee', attributes: ['id', 'full_name', 'email', 'role', 'facility_id'], required: false },
			{ model: User, as: 'mentor', attributes: ['id', 'full_name', 'email', 'role', 'facility_id'], required: false },
			{ model: Facility, as: 'facility', attributes: ['id', 'name', 'type', 'level'], required: false },
			{ model: MentorshipCycle, as: 'cycle', attributes: ['id', 'name', 'status', 'start_date', 'end_date'], required: false },
			{ model: ThematicArea, as: 'thematicArea', attributes: ['id', 'code', 'name'], required: false },
		],
		...options,
	});
}

async function findByMentee(menteeId, options = {}) {
	return findMany({ mentee_id: menteeId }, options);
}

async function findByMentor(mentorId, options = {}) {
	return findMany({ mentor_id: mentorId }, options);
}

async function findByFacility(facilityId, options = {}) {
	return findMany({ facility_id: facilityId }, options);
}

async function findByCycle(cycleId, options = {}) {
	return findMany({ cycle_id: cycleId }, options);
}

async function findByThematicArea(thematicAreaId, options = {}) {
	return findMany({ thematic_area_id: thematicAreaId }, options);
}

module.exports = {
	findAll,
	findById,
	findOne,
	findMany,
	findEligibleForExamResult,
	create,
	update,
	destroy,
	count,
	findWithIncludes,
	findManyWithIncludes,
	findByMentee,
	findByMentor,
	findByFacility,
	findByCycle,
	findByThematicArea,
};
