function toExamSummary(exam) {
	return {
		id: exam.id,
		title: exam.title,
		description: exam.description ?? null,
		cycleId: exam.cycle_id,
		thematicAreaId: exam.thematic_area_id,
		cycle: exam.cycle ? { id: exam.cycle.id, name: exam.cycle.name, status: exam.cycle.status } : null,
		thematicArea: exam.thematicArea ? { id: exam.thematicArea.id, code: exam.thematicArea.code, name: exam.thematicArea.name } : null,
		questionSets: (exam.questionSets || []).map((set) => ({ id: set.id, stage: set.stage, version: set.version, totalQuestions: set.total_questions, totalMarks: set.total_marks, durationMinutes: set.duration_minutes ?? null, isPublished: Boolean(set.is_published), isAuthorized: Boolean(set.is_authorized) })),
	};
}

function toMentorExamSummary(exam) {
	const postTest = (exam.questionSets || []).find((set) => set.stage === 'POST_TEST');
	return {
		id: exam.id,
		title: exam.title,
		cycleId: exam.cycle_id,
		cycle: exam.cycle ? { id: exam.cycle.id, name: exam.cycle.name, status: exam.cycle.status } : null,
		thematicAreaId: exam.thematic_area_id,
		thematicArea: exam.thematicArea
			? { id: exam.thematicArea.id, code: exam.thematicArea.code, name: exam.thematicArea.name }
			: null,
		postTest: {
			stage: 'POST_TEST',
			exists: Boolean(postTest),
			isPublished: Boolean(postTest?.is_published),
			isAuthorized: Boolean(postTest?.is_authorized),
		},
	};
}

function toExamDetails(exam) {
	return {
		...toExamSummary(exam),
		questionSets: (exam.questionSets || []).map((set) => ({
			stage: set.stage,
			version: set.version,
			durationMinutes: set.duration_minutes ?? null,
			isPublished: Boolean(set.is_published),
			isAuthorized: Boolean(set.is_authorized),
			questions: (set.questions || []).map((question) => ({
			id: question.id,
			text: question.question_text,
			type: question.question_type,
			marks: question.marks,
			order: question.order_number,
			options: (question.options || []).map((option) => ({ id: option.id, label: option.option_label, text: option.option_text })),
			})),
		})),
	};
}

module.exports = { toExamSummary, toMentorExamSummary, toExamDetails };
