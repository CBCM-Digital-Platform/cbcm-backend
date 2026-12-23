const AppError = require('../errors/app-error');
const repository = require('../repositories/exams.repository');
const examQuestionIndex = require('./exam-question-index.service');
const { toExamPublicationResponse } = require('../dtos/response/exam-publication.response.dto');

async function updatePublication({ examId, stage, actor, field }) {
	stage = String(stage || '').trim().toUpperCase();
	if (!['PRE_TEST', 'POST_TEST'].includes(stage)) throw new AppError('stage must be PRE_TEST or POST_TEST.', 400, 'VALIDATION_ERROR');
	const exam = await repository.findExamById(examId);
	if (!exam) {
		throw new AppError('Exam was not found.', 404, 'EXAM_NOT_FOUND');
	}

	const questionSet = await repository.findQuestionSetForPublication({ examId, stage });
	if (!questionSet) throw new AppError('Question set was not found for the requested stage.', 404, 'EXAM_QUESTION_SET_NOT_FOUND');
	if (field === 'is_published' && questionSet.duration_minutes == null) {
		throw new AppError('Configure an examination duration before publishing this question set.', 409, 'EXAM_DURATION_NOT_CONFIGURED');
	}
	const values = { [field]: true, updated_by: actor.id };
	await repository.updateQuestionSetStatus(questionSet.id, values);
	// Index question text for exam-question recognition. Question text only —
	// options and answer keys are never indexed. Fire-and-forget so publication
	// is never blocked or failed by embedding work.
	if (field === 'is_published') {
		setImmediate(() => {
			examQuestionIndex.indexQuestionSetById(questionSet.id)
				.catch((error) => {
					console.error(`Exam question indexing failed for question set ${questionSet.id}:`, error?.message || error);
				});
		});
	}
	const examValue = exam?.toJSON ? exam.toJSON() : exam;
	const setValue = questionSet?.toJSON ? questionSet.toJSON() : questionSet;
	return toExamPublicationResponse({ ...examValue, ...setValue, ...values });
}

async function publishExam({ examId, stage, actor }) {
	return updatePublication({ examId, stage, actor, field: 'is_published' });
}

async function authorizeExam({ examId, stage, actor }) {
	return updatePublication({ examId, stage, actor, field: 'is_authorized' });
}

module.exports = { publishExam, authorizeExam };
