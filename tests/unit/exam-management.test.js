process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const repository = require('../../src/repositories/exams.repository');
const models = require('../../src/models');
const { Op } = require('sequelize');
const service = require('../../src/services/exam-management.service');
const examsRouter = require('../../src/routes/exams.routes');

const exam = {
	id: 12, title: 'Exam', description: null, cycle_id: 1, thematic_area_id: 7,
	cycle: { id: 1, name: 'Cycle 1', status: 'active' },
	thematicArea: { id: 7, code: 'FP', name: 'Family Planning' },
	questionSets: [{ id: 4, stage: 'POST_TEST', version: 1, total_questions: 1, total_marks: 1, is_published: true, is_authorized: true, questions: [{ id: 101, question_text: 'Question', question_type: 'single_choice', marks: 1, order_number: 1, options: [{ id: 1001, option_label: 'A', option_text: 'Option A', is_correct: true }] }] }],
};

function stubRepository({ exams = [exam], mentorExams = [exam], detail = exam } = {}) {
	const originals = {
		findExams: repository.findExams,
		findExamsForMentor: repository.findExamsForMentor,
		findExamDetailsById: repository.findExamDetailsById,
	};
	const calls = { list: 0, mentorId: null, detail: 0 };
	repository.findExams = async () => { calls.list += 1; return exams; };
	repository.findExamsForMentor = async (mentorId) => { calls.mentorId = mentorId; return mentorExams; };
	repository.findExamDetailsById = async () => detail;
	return { originals, calls };
}

test('Admin can list Exams', async () => {
	const state = stubRepository();
	try {
		const result = await service.listExams({ id: 1, role: 'admin' });
		assert.equal(result[0].id, 12);
		assert.equal(state.calls.list, 1);
		assert.equal(state.calls.mentorId, null);
	} finally { Object.assign(repository, state.originals); }
});

test('Facility Admin cannot list or retrieve examination content', async () => {
	const state = stubRepository();
	try {
		await assert.rejects(() => service.listExams({ id: 2, role: 'facility_admin', facility_id: 9 }), { code: 'FORBIDDEN' });
		await assert.rejects(() => service.getExam(12, { id: 2, role: 'facility_admin', facility_id: 9 }), { code: 'FORBIDDEN' });
		assert.equal(state.calls.list, 0);
	} finally { Object.assign(repository, state.originals); }
});

test('Mentor listing is scope-filtered by the repository and returns only safe POST_TEST metadata', async () => {
	const state = stubRepository();
	try {
		const result = await service.listExams({ id: 4, role: 'mentor' });
		assert.equal(state.calls.mentorId, 4);
		assert.deepEqual(result[0], {
			id: 12,
			title: 'Exam',
			cycleId: 1,
			cycle: { id: 1, name: 'Cycle 1', status: 'active' },
			thematicAreaId: 7,
			thematicArea: { id: 7, code: 'FP', name: 'Family Planning' },
			postTest: { stage: 'POST_TEST', exists: true, isPublished: true, isAuthorized: true },
		});
		assert.equal(Object.hasOwn(result[0], 'description'), false);
		assert.equal(Object.hasOwn(result[0], 'questionSets'), false);
		assert.equal(JSON.stringify(result).includes('Question'), false);
		assert.equal(JSON.stringify(result).includes('Option A'), false);
	} finally { Object.assign(repository, state.originals); }
});

test('Exam routes allow mentor listing but deny Facility Admin exam and answer-key access', () => {
	function routeRoleGate(path, method) {
		const layer = examsRouter.stack.find((entry) => entry.route
			&& entry.route.path === path
			&& entry.route.methods[method]);
		assert.ok(layer, `${method.toUpperCase()} ${path} should be registered`);
		return layer.route.stack[0].handle;
	}

	function authorize(path, method, role) {
		let nextError;
		routeRoleGate(path, method)({ user: { id: 8, role } }, {}, (error) => { nextError = error; });
		return nextError;
	}

	assert.equal(authorize('/', 'get', 'mentor'), undefined);
	assert.equal(authorize('/', 'get', 'admin'), undefined);
	assert.equal(authorize('/', 'get', 'facility_admin').code, 'FORBIDDEN');
	assert.equal(authorize('/:examId', 'get', 'facility_admin').code, 'FORBIDDEN');
	assert.equal(authorize('/questions', 'get', 'mentor').code, 'FORBIDDEN');
	assert.equal(authorize('/:examId/:stage/answer-key', 'get', 'facility_admin').code, 'FORBIDDEN');
	assert.equal(authorize('/:examId/:stage/answer-key', 'put', 'facility_admin').code, 'FORBIDDEN');
	assert.equal(authorize('/:examId/:stage/answer-key', 'get', 'mentor').code, 'FORBIDDEN');
	assert.equal(authorize('/:examId/:stage/answer-key', 'put', 'mentor').code, 'FORBIDDEN');
});

test('authorized management detail returns ordered safe options without answer flags', async () => {
	const state = stubRepository();
	try {
		const result = await service.getExam(12, { id: 1, role: 'admin' });
		assert.equal(result.questionSets[0].questions[0].options[0].label, 'A');
		assert.equal(Object.hasOwn(result.questionSets[0].questions[0].options[0], 'is_correct'), false);
		assert.equal(Object.hasOwn(result, 'stage'), false);
	} finally { Object.assign(repository, state.originals); }
});

test('Mentor cannot retrieve examination question content even with a matching assignment', async () => {
	const state = stubRepository();
	try {
		await assert.rejects(() => service.getExam(12, { id: 4, role: 'mentor' }), { code: 'FORBIDDEN' });
	} finally { Object.assign(repository, state.originals); }
});

test('mentor exam query uses only active assigned cycle and thematic-area pairs', async () => {
	const originalAssignments = models.Assignment.findAll;
	const originalExams = models.Exam.findAll;
	let assignmentQuery;
	let examQuery;
	models.Assignment.findAll = async (options) => {
		assignmentQuery = options;
		return [
			{ cycle_id: 1, thematic_area_id: 7 },
			{ cycle_id: '1', thematic_area_id: '7' },
			{ cycle_id: 2, thematic_area_id: 8 },
		];
	};
	models.Exam.findAll = async (options) => { examQuery = options; return []; };
	try {
		await repository.findExamsForMentor(4);
		assert.deepEqual(assignmentQuery.where, {
			mentor_id: 4,
			status: { [Op.in]: ['assigned', 'active'] },
			unassigned_at: null,
			cycle_id: { [Op.ne]: null },
			thematic_area_id: { [Op.ne]: null },
		});
		assert.deepEqual(examQuery.where, {
			canonical_exam_id: null,
			[Op.or]: [
				{ cycle_id: 1, thematic_area_id: 7 },
				{ cycle_id: 2, thematic_area_id: 8 },
			],
		});
		const postTestInclude = examQuery.include.find((include) => include.as === 'questionSets');
		assert.deepEqual(postTestInclude.where, { stage: 'POST_TEST' });
		assert.equal(postTestInclude.required, false);
		assert.deepEqual(postTestInclude.attributes, ['stage', 'version', 'is_published', 'is_authorized']);
		assert.deepEqual(examQuery.order[0], [{ model: models.ExamQuestionSet, as: 'questionSets' }, 'version', 'DESC']);
		assert.equal(examQuery.include.some((include) => include.as === 'questions'), false);
	} finally {
		models.Assignment.findAll = originalAssignments;
		models.Exam.findAll = originalExams;
	}
});

test('missing Exam detail returns EXAM_NOT_FOUND', async () => {
	const state = stubRepository({ detail: null });
	try {
		await assert.rejects(() => service.getExam(999, { id: 1, role: 'admin' }), { code: 'EXAM_NOT_FOUND' });
	} finally { Object.assign(repository, state.originals); }
});
