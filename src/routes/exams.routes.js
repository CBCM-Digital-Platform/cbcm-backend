const express = require('express');
const authenticate = require('../middlewares/auth/authenticate.middleware');
const requireRole = require('../middlewares/auth/require-role.middleware');
const { SYSTEM_ADMIN_ROLES } = require('../constants/roles.constants');
const { uploadExamCsvFile } = require('../middlewares/upload.middleware');
const { parseExamImportMetadata } = require('../validators/exam-import.validator');
const { parseId } = require('../validators/messaging.validator');
const {
	parseDurationConfiguration,
	parseStartAttempt,
	parseAttemptIdBody,
	parseAttemptQuestionQuery,
	parseAnswerUpdate,
} = require('../validators/exam-attempt.validator');
const Role = require('../enums/role.enum');
const controller = require('../controllers/exams.controller');

const router = express.Router();

function validateMetadata(req, res, next) {
	try {
		req.examMetadata = parseExamImportMetadata(req.body || {});
		return next();
	} catch (error) {
		return next(error);
	}
}

function validateQuestionsQuery(req, res, next) {
	try {
		req.examQuestionQuery = parseAttemptQuestionQuery(req.query || {});
		return next();
	} catch (error) {
		return next(error);
	}
}

function validateExamId(req, res, next) {
	try {
		req.params.examId = parseId(req.params.examId, 'examId');
		return next();
	} catch (error) {
		return next(error);
	}
}

function validateId(parameterName) {
	return function validateRouteId(req, res, next) {
		try {
			req.params[parameterName] = parseId(req.params[parameterName], parameterName);
			return next();
		} catch (error) {
			return next(error);
		}
	};
}

function validateMenteeId(req, res, next) {
	try {
		req.params.menteeId = parseId(req.params.menteeId, 'menteeId');
		return next();
	} catch (error) {
		return next(error);
	}
}

function validateSubmission(req, res, next) {
	try {
		req.attemptSubmission = parseAttemptIdBody(req.body || {});
		return next();
	} catch (error) { return next(error); }
}

function validateDuration(req, res, next) {
	try {
		req.examDuration = parseDurationConfiguration(req.body || {});
		return next();
	} catch (error) { return next(error); }
}

function validateStart(req, res, next) {
	try {
		req.examStart = parseStartAttempt(req.body || {});
		return next();
	} catch (error) { return next(error); }
}

function validateAnswer(req, res, next) {
	try {
		req.examAnswer = parseAnswerUpdate(req.body || {});
		return next();
	} catch (error) { return next(error); }
}

router.use(authenticate);
router.post('/import', requireRole(SYSTEM_ADMIN_ROLES), uploadExamCsvFile, validateMetadata, controller.importCsv);
router.post('/:examId/question-sets/:questionSetId/duration', requireRole(SYSTEM_ADMIN_ROLES), validateExamId, validateId('questionSetId'), validateDuration, controller.configureDuration);
router.put('/:examId/question-sets/:questionSetId/duration', requireRole(SYSTEM_ADMIN_ROLES), validateExamId, validateId('questionSetId'), validateDuration, controller.configureDuration);
router.post('/:examId/publish', requireRole(SYSTEM_ADMIN_ROLES), validateExamId, controller.publish);
router.post('/:examId/authorize', requireRole(SYSTEM_ADMIN_ROLES), validateExamId, controller.authorize);
router.get('/', requireRole([Role.ADMIN, Role.MENTOR]), controller.list);
router.get('/available', requireRole(Role.MENTEE), controller.available);
router.get('/:examId/mentees/:menteeId/post-test-access', requireRole(Role.MENTOR), validateExamId, validateMenteeId, controller.postTestAccessStatus);
router.post('/:examId/mentees/:menteeId/grant-post-test-access', requireRole(Role.MENTOR), validateExamId, validateMenteeId, controller.grantPostTestAccess);
router.get('/questions', requireRole('mentee'), validateQuestionsQuery, controller.getQuestions);
router.post('/:examId/attempts', requireRole(Role.MENTEE), validateExamId, validateStart, controller.startAttempt);
router.get('/:examId/attempts/:attemptId/status', requireRole(Role.MENTEE), validateExamId, validateId('attemptId'), controller.getAttemptStatus);
router.get('/:examId/attempts/:attemptId', requireRole(Role.MENTEE), validateExamId, validateId('attemptId'), controller.getAttempt);
router.put('/:examId/attempts/:attemptId/answers/:questionId', requireRole(Role.MENTEE), validateExamId, validateId('attemptId'), validateId('questionId'), validateAnswer, controller.saveAttemptAnswer);
router.post('/:examId/attempts/:attemptId/submit', requireRole(Role.MENTEE), validateExamId, validateId('attemptId'), controller.submitAttempt);
router.get('/:examId/POST_TEST/review', requireRole(Role.MENTEE), validateExamId, controller.postTestReview);
router.get('/:examId/:stage/answer-key', requireRole(Role.ADMIN), validateExamId, controller.answerKey);
router.put('/:examId/:stage/answer-key', requireRole(Role.ADMIN), validateExamId, controller.updateAnswerKey);
router.post('/:examId/submit', requireRole(Role.MENTEE), validateExamId, validateSubmission, controller.submitAttempt);
router.get('/:examId/my-results', requireRole('mentee'), validateExamId, controller.myResults);
router.delete('/:examId', requireRole(Role.ADMIN), validateExamId, controller.remove);
router.get('/:examId', requireRole(Role.ADMIN), validateExamId, controller.get);

module.exports = router;
