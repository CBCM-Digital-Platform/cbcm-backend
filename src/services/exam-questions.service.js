const AppError = require('../errors/app-error');
const repository = require('../repositories/exams.repository');
const examEligibilityService = require('./exam-eligibility.service');
const { toExamQuestionsResponse } = require('../dtos/response/exam-questions.response.dto');

async function getExamQuestions({ actor, query }) {
	if (String(actor?.role || '').toLowerCase() !== 'mentee' || actor.facility_id == null) {
		throw new AppError('You do not have permission to retrieve examination questions.', 403, 'FORBIDDEN');
	}
	const questionSets = await repository.findPublishedExams(query);
	if (!questionSets.length) {
		throw new AppError('No eligible examination was found.', 404, 'EXAM_NOT_FOUND');
	}
	const set = questionSets[0];
	const exam = set.exam?.get ? set.exam.get({ plain: true }) : set.exam;
	await examEligibilityService.assertExamEligibility({ actor, exam, stage: query.stage });
	return toExamQuestionsResponse({ ...exam, stage: set.stage, version: set.version, total_questions: set.total_questions, total_marks: set.total_marks, questions: set.questions });
}

module.exports = { getExamQuestions };
