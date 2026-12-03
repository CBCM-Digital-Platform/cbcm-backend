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
      '/api/v1/exams/import',
      '/api/v1/exams/questions',
      '/api/v1/exams/{examId}',
      '/api/v1/exams/{examId}/my-results',
      '/api/v1/exams/{examId}/submit',
      '/api/v1/exams/{examId}/{stage}/answer-key',
    ].sort());
    assert.equal(doc.paths['/api/v1/exams/import'].post.requestBody.content['multipart/form-data'].schema.$ref, '#/components/schemas/ExamImportRequest');
    assert.equal(JSON.stringify(doc).toLowerCase().includes('quiz'), false);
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
    assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/submit']);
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
