function toExamImportResponse(exam, questionSet, { thematicArea, cycle, rowCount }) {
	const value = exam?.toJSON ? exam.toJSON() : exam || {};
	const set = questionSet?.toJSON ? questionSet.toJSON() : questionSet || {};
	return {
		id: value.id,
		title: value.title,
		description: value.description ?? null,
		thematicArea: thematicArea ? { id: thematicArea.id, code: thematicArea.code, name: thematicArea.name } : null,
		cycle: cycle ? { id: cycle.id, name: cycle.name, status: cycle.status } : null,
		questionSet: {
			id: set.id,
			stage: set.stage,
			version: set.version,
			totalQuestions: set.total_questions,
			totalMarks: set.total_marks,
			isPublished: Boolean(set.is_published),
			isAuthorized: Boolean(set.is_authorized),
			createdAt: set.created_at ?? null,
		},
		importSummary: { questionsCreated: rowCount, optionsPerQuestion: 4 },
	};
}

module.exports = { toExamImportResponse };
