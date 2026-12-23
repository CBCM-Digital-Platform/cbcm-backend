// src/repositories/facilities.repository.js
const { Facility, User, CycleFacility, Assignment } = require('../models');

function list({ where, limit, offset }) {
	return Facility.findAndCountAll({
		where,
		order: [['name', 'ASC'], ['id', 'ASC']],
		limit,
		offset,
	});
}

function findById(id) {
	return Facility.findByPk(id);
}

function create(values, transaction) {
	return Facility.create(values, { transaction });
}

async function update(facility, values, transaction) {
	await facility.update(values, { transaction });
	return facility;
}

function destroy(id, transaction) {
	return Facility.destroy({ where: { id }, ...(transaction && { transaction }) });
}

function countUsers(facilityId) {
	return User.count({ where: { facility_id: facilityId } });
}

function countCycleAssignments(facilityId) {
	return CycleFacility.count({ where: { facility_id: facilityId } });
}

function countMentorAssignments(facilityId) {
	return Assignment.count({ where: { facility_id: facilityId } });
}

module.exports = { list, findById, create, update, destroy, countUsers, countCycleAssignments, countMentorAssignments };
