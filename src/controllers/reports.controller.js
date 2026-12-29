// src/controllers/reports.controller.js
const { matchedData } = require('express-validator');
const service = require('../services/reports.service');
const { successResponse } = require('../utils/response.util');
const controllerError = require('../utils/controller-error.util');

function queryData(req) {
	return matchedData(req, { locations: ['query'] }) || {};
}

function json(handler, message) {
	return async (req, res) => {
		try {
			return successResponse(res, 200, await handler(queryData(req), req.user));
		} catch (error) {
			return controllerError(res, error, message);
		}
	};
}

function csv(handler, message) {
	return async (req, res) => {
		try {
			const { filename, csv } = await handler(queryData(req), req.user);
			res.setHeader('Content-Type', 'text/csv; charset=utf-8');
			res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
			return res.status(200).send(csv);
		} catch (error) {
			return controllerError(res, error, message);
		}
	};
}

module.exports = {
	adminOutcomeSummary: json(service.getAdminOutcomeSummary, 'Unable to load the admin outcome summary.'),
	adminLearningOutcomes: json(service.getAdminLearningOutcomes, 'Unable to load learning outcomes.'),
	adminTrends: json(service.getTrends, 'Unable to load trend data.'),
	adminTheoryVsPractical: json(service.getTheoryVsPractical, 'Unable to load theory vs practical comparison.'),
	adminFunnel: json(service.getAdminFunnel, 'Unable to load the cohort funnel.'),
	adminAssessmentFailures: json(service.getAssessmentFailures, 'Unable to load assessment failure diagnostics.'),
	adminOsceFailures: json(service.getOsceFailures, 'Unable to load OSCE failure diagnostics.'),
	adminFacilityComparison: json(service.getFacilityComparison, 'Unable to load the facility comparison.'),
	adminCertificationLedger: json(service.getCertificationLedger, 'Unable to load the certification ledger.'),
	adminExport: csv(service.exportAdminCsv, 'Unable to export the report.'),

	facilityOutcomeSummary: json(service.getFacilityOutcomeSummary, 'Unable to load the facility outcome summary.'),
	facilityLiftTrends: json(service.getFacilityLiftTrends, 'Unable to load lift trends.'),
	facilityTrends: json(service.getTrends, 'Unable to load trend data.'),
	facilityFunnel: json(service.getFacilityFunnel, 'Unable to load the cohort funnel.'),
	facilitySessionAttendance: json(service.getSessionAttendance, 'Unable to load session attendance.'),
	facilitySessionAttendanceLog: json(service.getSessionAttendanceLog, 'Unable to load the session attendance log.'),
	facilityMentorPerformance: json(service.getMentorPerformance, 'Unable to load mentor performance.'),
	facilityCompletionLedger: json(service.getCompletionLedger, 'Unable to load the completion ledger.'),
	facilityDepartmentRollup: json(service.getDepartmentRollup, 'Unable to load the department rollup.'),
	facilityExport: csv(service.exportFacilityCsv, 'Unable to export the report.'),
};
