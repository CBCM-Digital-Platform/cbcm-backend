const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

process.env.NODE_ENV = 'test';

describe('Dedicated Exam Swagger documentation', () => {
  const examSpecPath = path.resolve(__dirname, '../../src/docs/exams.openapi.yaml');
  const legacySpecPath = path.resolve(__dirname, '../../src/docs/openapi.yaml');

  it('contains only the implemented Exam endpoints', () => {
    const doc = yaml.load(fs.readFileSync(examSpecPath, 'utf8'));
    assert.equal(doc.info.title, 'CBCM Examination Management System API');
    assert.ok(doc.paths['/api/v1/exams/{examId}'].delete);
    assert.deepEqual(Object.keys(doc.paths).sort(), [
      '/api/v1/exams/available',
      '/api/v1/exams/{examId}/attempts',
      '/api/v1/exams/{examId}/attempts/{attemptId}',
      '/api/v1/exams/{examId}/attempts/{attemptId}/answers/{questionId}',
      '/api/v1/exams/{examId}/attempts/{attemptId}/status',
      '/api/v1/exams/{examId}/attempts/{attemptId}/submit',
      '/api/v1/exams/import',
      '/api/v1/exams/questions',
      '/api/v1/exams/{examId}',
      '/api/v1/exams/{examId}/authorize',
      '/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access',
      '/api/v1/exams/{examId}/my-results',
      '/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access',
      '/api/v1/exams/{examId}/POST_TEST/review',
      '/api/v1/exams/{examId}/publish',
      '/api/v1/exams/{examId}/question-sets/{questionSetId}/duration',
      '/api/v1/exams/{examId}/submit',
      '/api/v1/exams/{examId}/{stage}/answer-key',
    ].sort());
    assert.equal(doc.paths['/api/v1/exams/import'].post.requestBody.content['multipart/form-data'].schema.$ref, '#/components/schemas/ExamImportRequest');
    assert.equal(JSON.stringify(doc).toLowerCase().includes('quiz'), false);
  });

  it('documents required stage enum query parameters for publish and authorize', () => {
    const doc = yaml.load(fs.readFileSync(examSpecPath, 'utf8'));
    const endpoints = [
      '/api/v1/exams/{examId}/publish',
      '/api/v1/exams/{examId}/authorize',
    ];

    for (const endpoint of endpoints) {
      const operation = doc.paths[endpoint].post;
      assert.equal(operation.requestBody, undefined, `${endpoint} should not define a request body`);
      assert.deepEqual(operation.parameters.find((parameter) => parameter.name === 'stage'), {
        name: 'stage',
        in: 'query',
        required: true,
        description: endpoint.endsWith('/publish')
          ? 'Examination stage to publish.'
          : 'Examination stage to authorize.',
        schema: {
          type: 'string',
          enum: ['PRE_TEST', 'POST_TEST'],
        },
      });
    }
  });

  it('declares bearer JWT security consistently on protected Exam endpoints', () => {
    const doc = yaml.load(fs.readFileSync(examSpecPath, 'utf8'));
    assert.deepEqual(doc.components.securitySchemes.bearerAuth, {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });

    const protectedOperations = [
      [doc.paths['/api/v1/exams/available'].get, 'GET available exams'],
      [doc.paths['/api/v1/exams/questions'].get, 'GET questions'],
      [doc.paths['/api/v1/exams/{examId}/question-sets/{questionSetId}/duration'].post, 'POST duration'],
      [doc.paths['/api/v1/exams/{examId}/question-sets/{questionSetId}/duration'].put, 'PUT duration'],
      [doc.paths['/api/v1/exams/{examId}/attempts'].post, 'POST start attempt'],
      [doc.paths['/api/v1/exams/{examId}/attempts/{attemptId}'].get, 'GET attempt'],
      [doc.paths['/api/v1/exams/{examId}/attempts/{attemptId}/answers/{questionId}'].put, 'PUT answer'],
      [doc.paths['/api/v1/exams/{examId}/attempts/{attemptId}/status'].get, 'GET attempt status'],
      [doc.paths['/api/v1/exams/{examId}/attempts/{attemptId}/submit'].post, 'POST attempt submit'],
      [doc.paths['/api/v1/exams/import'].post, 'POST import'],
      [doc.paths['/api/v1/exams/{examId}/{stage}/answer-key'].get, 'GET answer key'],
      [doc.paths['/api/v1/exams/{examId}/{stage}/answer-key'].put, 'PUT answer key'],
      [doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access'].get, 'GET POST_TEST access status'],
      [doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access'].post, 'POST grant POST_TEST access'],
      [doc.paths['/api/v1/exams/{examId}/publish'].post, 'POST publish'],
      [doc.paths['/api/v1/exams/{examId}/authorize'].post, 'POST authorize'],
      [doc.paths['/api/v1/exams/{examId}/submit'].post, 'POST submit'],
      [doc.paths['/api/v1/exams/{examId}/my-results'].get, 'GET my results'],
      [doc.paths['/api/v1/exams/{examId}/POST_TEST/review'].get, 'GET POST_TEST answer review'],
      [doc.paths['/api/v1/exams/{examId}'].delete, 'DELETE exam'],
    ];

    for (const [operation, label] of protectedOperations) {
      assert.deepEqual(operation.security, [{ bearerAuth: [] }], `${label} should declare bearer security`);
    }
    assert.match(doc.paths['/api/v1/exams/{examId}/{stage}/answer-key'].get.description, /Facility Admins, mentors, and mentees are denied/);
    assert.equal(
      doc.paths['/api/v1/exams/available'].get.responses['200'].content['application/json'].schema.$ref,
      '#/components/schemas/AvailableExamsResponse',
    );
    assert.equal(doc.components.schemas.AvailableExamsResponse.properties.data.items.properties.stages.items.properties.questions, undefined);
    assert.equal(doc.paths['/api/v1/exams/questions'].get.parameters.find((parameter) => parameter.name === 'attempt_id').required, true);
    assert.match(doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access'].post.description, /PRE_TEST.*required published modules.*published and authorized/);
    assert.match(doc.paths['/api/v1/exams/{examId}/attempts/{attemptId}'].get.description, /Answer keys are never returned/);
    assert.equal(
      doc.paths['/api/v1/exams/{examId}/POST_TEST/review'].get.responses['200'].content['application/json'].schema.$ref,
      '#/components/schemas/PostTestAnswerReviewResponse',
    );
    assert.match(doc.paths['/api/v1/exams/{examId}/POST_TEST/review'].get.responses['409'].description, /You have already viewed your POST_TEST answer review/);
    assert.deepEqual(doc.paths['/api/v1/exams/{examId}/submit'].post.requestBody.content['application/json'].schema.$ref, '#/components/schemas/ExamAttemptIdRequest');
    assert.equal(doc.components.schemas.ExamDurationRequest.properties.durationMinutes.maximum, 180);
    assert.equal(doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access'].post.requestBody, undefined);
    assert.equal(
      doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access'].get.responses['200'].content['application/json'].schema.$ref,
      '#/components/schemas/PostTestAccessStatusResponse',
    );
    const accessStatusProperties = doc.components.schemas.PostTestAccessStatusResponse.properties.data.properties;
    assert.ok(accessStatusProperties.preTestSubmitted);
    assert.ok(accessStatusProperties.accessGranted);
    assert.ok(accessStatusProperties.postTestSubmitted);
    assert.equal(accessStatusProperties.postTestScore.nullable, true);
    assert.equal(
      doc.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access'].post.responses['201'].content['application/json'].schema.$ref,
      '#/components/schemas/PostTestAccessGrantResponse',
    );
  });

  it('keeps the main API documentation free of retired Quiz paths', () => {
    const doc = yaml.load(fs.readFileSync(legacySpecPath, 'utf8'));
    assert.equal(Object.keys(doc.paths).some((path) => path.toLowerCase().includes('quiz')), false);
    assert.equal(doc.tags.some((tag) => /quiz|answer key/i.test(tag.name)), false);
    assert.equal(Object.keys(doc.components.schemas).some((name) => /quiz/i.test(name)), false);
    assert.equal(Object.keys(doc.components.parameters).some((name) => /quiz/i.test(name)), false);
    const eligibilityComponent = doc.components.schemas.AssessmentEligibilityComponent;
    assert.equal(eligibilityComponent.properties.quiz_id, undefined);
    assert.equal(eligibilityComponent.properties.quiz_attempt_id, undefined);
    assert.ok(eligibilityComponent.properties.exam_result);
  });

  it('serves the combined application Swagger UI with Exam documentation', async () => {
    const request = require('supertest');
    const app = require('../../src/app');
    const legacyPage = await request(app).get('/api/docs/');
    assert.equal(legacyPage.status, 200);
    assert.match(legacyPage.text, /CBCM API Documentation/);
    const examPage = await request(app).get('/api/docs/exams/');
    assert.equal(examPage.status, 200);
    assert.match(examPage.text, /CBCM Examination Management API Documentation/);
    const { swaggerSpec } = require('../../src/config/swagger');
    assert.ok(swaggerSpec.paths['/api/v1/exams/import']);
    const listOperation = swaggerSpec.paths['/api/v1/exams'].get;
    assert.match(listOperation.description, /Mentors can list only examinations matching their active cycle and thematic-area assignments/);
    assert.equal(listOperation.responses['200'].content['application/json'].schema.oneOf[1].$ref, '#/components/schemas/MentorExamSummaryResponse');
    assert.match(swaggerSpec.paths['/api/v1/exams/{examId}'].get.description, /System Admins only/);
    const mentorSummarySchema = swaggerSpec.components.schemas.MentorExamSummary.properties;
    assert.equal(mentorSummarySchema.questionSets, undefined);
    assert.equal(mentorSummarySchema.questions, undefined);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/submit']);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/attempts/{attemptId}/submit']);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/attempts/{attemptId}/answers/{questionId}']);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/POST_TEST/review']);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access']);
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access']);
    assert.equal(Object.keys(swaggerSpec.paths).some((path) => path.toLowerCase().includes('quiz')), false);
    assert.equal(swaggerSpec.tags.some((tag) => /quiz|answer key/i.test(tag.name)), false);
    assert.equal(Object.keys(swaggerSpec.components.schemas).some((name) => /quiz/i.test(name)), false);
    assert.equal(Object.keys(swaggerSpec.components.parameters).some((name) => /quiz/i.test(name)), false);
  });

  it('does not register Quiz learning routes or register Quiz model/service exports', () => {
    const router = require('../../src/routes/learning.routes');
    const paths = router.stack.filter((layer) => layer.route).map((layer) => layer.route.path);
    assert.equal(paths.some((path) => /quiz|answer-key-applications/i.test(path)), false);
    const models = require('../../src/models');
    assert.equal(models.Quiz, undefined);
    assert.equal(models.QuizAttempt, undefined);
    const learningService = require('../../src/services/learning.service');
    assert.equal(Object.keys(learningService).some((name) => /quiz/i.test(name)), false);
    const learningValidator = require('../../src/validators/learning.validator');
    assert.equal(Object.keys(learningValidator).some((name) => /quiz|question|option/i.test(name)), false);
    const assessmentsService = require('../../src/services/assessments.service');
    assert.equal(assessmentsService.syncPostTestFromQuiz, undefined);
    assert.equal(assessmentsService.syncPreTestFromQuiz, undefined);
  });
});
