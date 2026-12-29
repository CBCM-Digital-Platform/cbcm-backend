// src/validators/reports.validator.js
const { query } = require('express-validator');

const isoDate = (field) => query(field)
	.optional()
	.isISO8601()
	.withMessage(`${field} must be a valid ISO 8601 date.`);

const positiveInt = (field) => query(field)
	.optional()
	.isInt({ min: 1 })
	.withMessage(`${field} must be a positive integer.`);

// Common filters shared by every report endpoint. `cadre` and
// `department_unit` are accepted for forward compatibility; the current
// schema does not store them, so they are validated but not applied.
const commonReportFilters = [
	isoDate('date_from'),
	isoDate('date_to'),
	positiveInt('cycle_id'),
	query('region').optional().isString().trim().isLength({ max: 120 }),
	query('zone_or_subcity').optional().isString().trim().isLength({ max: 120 }),
	query('woreda').optional().isString().trim().isLength({ max: 120 }),
	positiveInt('facility_id'),
	positiveInt('thematic_area_id'),
	query('cadre').optional().isString().trim().isLength({ max: 120 }),
	positiveInt('mentor_id'),
	query('department_unit').optional().isString().trim().isLength({ max: 120 }),
	query('session_format').optional().isIn(['in_person', 'virtual', 'all'])
		.withMessage('session_format must be one of: in_person, virtual, all.'),
	query('group_by').optional().isIn(['thematic_area', 'region', 'cycle', 'department_unit', 'month', 'quarter'])
		.withMessage('group_by must be one of: thematic_area, region, cycle, department_unit, month, quarter.'),
	query('interval').optional().isIn(['month', 'quarter'])
		.withMessage('interval must be one of: month, quarter.'),
	query('critical_only').optional().isIn(['true', 'false'])
		.withMessage('critical_only must be true or false.'),
	query('search').optional().isString().trim().isLength({ max: 120 }),
	query('page').optional().isInt({ min: 1 }).toInt(),
	query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
	query('sort').optional().isString().trim().isLength({ max: 60 }),
	query('order').optional().isIn(['asc', 'desc']).withMessage('order must be asc or desc.'),
];

const adminExportType = query('type').optional().isIn([
	'learning_outcomes',
	'funnel',
	'assessment_failures',
	'osce_failures',
	'facility_comparison',
	'certification_ledger',
])
	.withMessage('Unsupported export type.')
	.default('certification_ledger');

const facilityExportType = query('type').optional().isIn([
	'lift_trends',
	'funnel',
	'session_attendance',
	'session_attendance_log',
	'mentor_performance',
	'completion_ledger',
	'department_rollup',
])
	.withMessage('Unsupported export type.')
	.default('completion_ledger');

const adminExportValidation = [...commonReportFilters, adminExportType];
const facilityExportValidation = [...commonReportFilters, facilityExportType];

module.exports = {
	commonReportFilters,
	adminExportValidation,
	facilityExportValidation,
};
