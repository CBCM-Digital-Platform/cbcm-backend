const service = require('../services/exam-import.service');
const publicationService = require('../services/exam-publication.service');
const managementService = require('../services/exam-management.service');
const submissionService = require('../services/exam-submission.service');
const attemptsService = require('../services/exam-attempts.service');
const postTestReviewService = require('../services/exam-post-test-review.service');
const answerKeyService = require('../services/exam-answer-key.service');
const postTestAccessService = require('../services/exam-post-test-access.service');
const examDiscoveryService = require('../services/exam-discovery.service');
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
		const data = await attemptsService.getAttemptQuestions({ actor: req.user, attemptId: req.examQuestionQuery.attemptId });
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

async function configureDuration(req, res) {
	try {
		const data = await attemptsService.configureDuration({
			examId: req.params.examId,
			questionSetId: req.params.questionSetId,
			durationMinutes: req.examDuration.durationMinutes,
			actor: req.user,
			createOnly: req.method === 'POST',
		});
		return successResponse(res, req.method === 'POST' ? 201 : 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to configure the examination duration.');
	}
}

async function startAttempt(req, res) {
	try {
		const data = await attemptsService.startAttempt({
			examId: req.params.examId,
			stage: req.examStart.stage,
			actor: req.user,
		});
		const created = Boolean(data.created);
		delete data.created;
		return successResponse(res, created ? 201 : 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to start the examination attempt.');
	}
}

async function getAttempt(req, res) {
	try {
		const data = await attemptsService.getAttempt({
			examId: req.params.examId,
			attemptId: req.params.attemptId,
			actor: req.user,
		});
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to retrieve the examination attempt.');
	}
}

async function getAttemptStatus(req, res) {
	try {
		const data = await attemptsService.getAttemptStatus({
			examId: req.params.examId,
			attemptId: req.params.attemptId,
			actor: req.user,
		});
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to retrieve examination attempt status.');
	}
}

async function saveAttemptAnswer(req, res) {
	try {
		const data = await attemptsService.saveAnswer({
			examId: req.params.examId,
			attemptId: req.params.attemptId,
			questionId: req.params.questionId,
			optionId: req.examAnswer.optionId,
			expectedRevision: req.examAnswer.expectedRevision,
			actor: req.user,
		});
		return successResponse(res, 200, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to save the examination answer.');
	}
}

async function submitAttempt(req, res) {
	try {
		const data = await attemptsService.submitAttempt({
			examId: req.params.examId,
			attemptId: req.params.attemptId ?? req.attemptSubmission?.attemptId,
			actor: req.user,
		});
		return successResponse(res, 201, data);
	} catch (error) {
		return controllerError(res, error, 'Unable to submit the examination attempt.');
	}
}

async function list(req, res) {
	try { return successResponse(res, 200, await managementService.listExams(req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to list Exams.'); }
}

async function available(req, res) {
	try {
		return successResponse(res, 200, await examDiscoveryService.getAvailableExams(req.user));
	} catch (error) {
		return controllerError(res, error, 'Unable to discover available examinations.');
	}
}

async function get(req, res) {
	try { return successResponse(res, 200, await managementService.getExam(req.params.examId, req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to retrieve the Exam.'); }
}

async function remove(req, res) {
	try { return successResponse(res, 200, await managementService.deleteExam(req.params.examId, req.user)); }
	catch (error) { return controllerError(res, error, 'Unable to delete the Exam.'); }
}

async function myResults(req, res) {
	try {
		return successResponse(res, 200, await submissionService.getMyResults({ examId: req.params.examId, actor: req.user }));
	} catch (error) { return controllerError(res, error, 'Unable to retrieve examination results.'); }
}

async function postTestReview(req, res) {
	try {
		return successResponse(res, 200, await postTestReviewService.getPostTestReview({
			examId: req.params.examId,
			actor: req.user,
		}));
	} catch (error) {
		return controllerError(res, error, 'Unable to retrieve the POST_TEST answer review.');
	}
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
	importCsv, getQuestions, publish, authorize, list, get, remove, myResults,
	answerKey, updateAnswerKey, postTestAccessStatus, grantPostTestAccess,
	configureDuration, startAttempt, getAttempt, getAttemptStatus, saveAttemptAnswer, submitAttempt,
	postTestReview, available,
};
