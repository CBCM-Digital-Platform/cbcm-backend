const service = require('../services/exam-import.service');
const questionsService = require('../services/exam-questions.service');
const publicationService = require('../services/exam-publication.service');
const managementService = require('../services/exam-management.service');
const submissionService = require('../services/exam-submission.service');
const answerKeyService = require('../services/exam-answer-key.service');
const postTestAccessService = require('../services/exam-post-test-access.service');
const { toPostTestAccessStatus, toPostTestAccessGrant } = require('../dtos/response/exam-post-test-access.response.dto');
const { successResponse } = require('../utils/response.util');
const controllerError = require('../utils/controller-error.util');

async function importCsv(req, res) {
	try {
		const data = await service.importExam({
			actor: req.user,
			metadata: req.examMetadata,
			upload: req.examCsvUpload,
		});
		return successResponse(res, 201, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to import the Exam CSV.');
	}
}

async function getQuestions(req, res) {
	try {
		const data = await questionsService.getExamQuestions({ actor: req.user, query: req.examQuery });
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to retrieve examination questions.');
	}
}

async function publish(req, res) {
	try {
		const data = await publicationService.publishExam({ examId: req.params.examId, stage: req.query.stage, actor: req.user });
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to publish the Exam.');
	}
}

async function authorize(req, res) {
	try {
		const data = await publicationService.authorizeExam({ examId: req.params.examId, stage: req.query.stage, actor: req.user });
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to authorize the Exam.');
	}
}

async function list(req, res) {
	try { return successResponse(res, 200, await managementService.listExams(req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to list Exams.'); }
}

async function get(req, res) {
	try { return successResponse(res, 200, await managementService.getExam(req.params.examId, req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to retrieve the Exam.'); }
}

async function remove(req, res) {
	try { return successResponse(res, 200, await managementService.deleteExam(req.params.examId, req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to delete the Exam.'); }
}

async function submit(req, res) {
	try {
		return successResponse(res, 201, await submissionService.submitExam({ examId: req.params.examId, actor: req.user, submission: req.examSubmission }));
	} catch (error) { return controllerError(res, error, 'Unable to submit the examination.'); }
}

async function myResults(req, res) {
	try {
		return successResponse(res, 200, await submissionService.getMyResults({ examId: req.params.examId, actor: req.user }));
	} catch (error) { return controllerError(res, error, 'Unable to retrieve examination results.'); }
}

async function answerKey(req, res) {
	try { return successResponse(res, 200, await answerKeyService.getAnswerKey({ examId: req.params.examId, stage: req.params.stage, actor: req.user })); }
	catch (error) { return controllerError(res, error, 'Unable to retrieve the Exam Answer Key.'); }
}

async function updateAnswerKey(req, res) {
	try { return successResponse(res, 200, await answerKeyService.updateAnswerKey({ examId: req.params.examId, stage: req.params.stage, actor: req.user, answers: req.body?.answers })); }
	catch (error) { return controllerError(res, error, 'Unable to update the Exam Answer Key.'); }
}

async function postTestAccessStatus(req, res) {
	try {
		const status = await postTestAccessService.getPostTestAccessStatus({
			examId: req.params.examId,
			menteeId: req.params.menteeId,
			actor: req.user,
		});
		return successResponse(res, 200, toPostTestAccessStatus(status));
	} catch (error) {
		return controllerError(res, error, 'Unable to retrieve POST_TEST access eligibility.');
	}
}

async function grantPostTestAccess(req, res) {
	try {
		const grant = await postTestAccessService.grantPostTestAccess({
			examId: req.params.examId,
			menteeId: req.params.menteeId,
			actor: req.user,
		});
		return successResponse(res, 201, toPostTestAccessGrant(grant));
	} catch (error) {
		return controllerError(res, error, 'Unable to grant POST_TEST access.');
	}
}

module.exports = {
	importCsv, getQuestions, publish, authorize, list, get, remove, submit, myResults,
	answerKey, updateAnswerKey, postTestAccessStatus, grantPostTestAccess,
};
