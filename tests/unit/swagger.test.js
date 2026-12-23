const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

describe('Swagger / OpenAPI Configuration Validation', () => {
	const specPath = path.resolve(__dirname, '../../src/docs/openapi.yaml');

	it('should parse src/docs/openapi.yaml without syntax or indentation errors', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);

		assert.ok(doc, 'Parsed OpenAPI document should not be empty');
		assert.equal(doc.openapi, '3.0.0');
		assert.ok(doc.info, 'Specification should contain info');
		assert.ok(doc.info.title, 'Specification should have a title');
		assert.ok(doc.paths, 'Specification should define paths');
		assert.ok(doc.components, 'Specification should define components');
		assert.ok(doc.components.schemas, 'Specification should define component schemas');
	});

	it('documents URL-backed VIDEO resources and cycle-scoped completion', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
		const resourceSchema = doc.components.schemas.Resource;
		const createSchema = doc.components.schemas.CreateResourceRequest;
		const completion = doc.paths['/api/v1/learning/my/resources/{resourceId}/complete'].post;
		const cycleId = completion.parameters.find((parameter) => parameter.name === 'cycle_id');

		assert.equal(resourceSchema.properties.url.type, 'string');
		assert.equal(resourceSchema.properties.url.format, 'uri');
		assert.ok(createSchema.allOf.some((constraint) => constraint.anyOf));
		assert.equal(createSchema.required.includes('file_id'), false);
		assert.match(createSchema.properties.file_id.description, /optional for a VIDEO resource/);
		assert.equal(cycleId.required, true);
		assert.equal(cycleId.in, 'query');
	});

	it('documents notification context IDs and implemented event references', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
		const notification = doc.components.schemas.Notification;
		const description = notification.description;

		for (const field of ['menteeId', 'assignmentId', 'thematicAreaId', 'cycleId']) {
			assert.equal(notification.properties[field].type, 'integer');
			assert.equal(notification.properties[field].nullable, true);
		}
		for (const event of [
			'message_received | conversation | Conversation.id',
			'session_scheduled | clinical_session | ClinicalEncounter.id',
			'session_status_changed | clinical_session | ClinicalEncounter.id',
			'logbook_submitted | logbook_entry | LogbookEntry.id',
			'logbook_approved | logbook_entry | LogbookEntry.id',
			'logbook_revision_requested | logbook_entry | LogbookEntry.id',
			'certificate_issued | certificate | Certificate.id',
			'assignment_created | assignment | Assignment.id',
			'assignment_updated | assignment | Assignment.id',
			'assignment_status_changed | assignment | Assignment.id',
		]) {
			assert.ok(description.includes(event), `Missing notification reference row: ${event}`);
		}
		assert.match(description, /Other conversation participants/);
		assert.match(description, /optional/);
	});

	it('documents Range responses and headers on both resource content endpoints', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
		const endpoints = [
			'/api/v1/resources/{id}/content',
			'/api/v1/learning/my/resources/{resourceId}/content',
		];

		for (const endpoint of endpoints) {
			const operation = doc.paths[endpoint].get;
			assert.equal(operation.parameters.find((parameter) => parameter.name === 'Range').in, 'header');
			assert.deepEqual(
				Object.keys(operation.responses).filter((status) => ['200', '206', '400', '416', '502'].includes(status)).sort(),
				['200', '206', '400', '416', '502']
			);
			assert.ok(operation.responses['200'].headers['Accept-Ranges']);
			assert.ok(operation.responses['200'].headers['Content-Length']);
			assert.ok(operation.responses['206'].headers['Accept-Ranges']);
			assert.ok(operation.responses['206'].headers['Content-Range']);
			assert.ok(operation.responses['206'].headers['Content-Length']);
			assert.ok(operation.responses['416'].headers['Content-Range']);
			assert.ok(operation.responses['401']);
			assert.ok(operation.responses['403']);
		}
	});

	it('documents thematic-area materials without a module_id requirement', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
		const request = doc.components.schemas.CreateResourceRequest;
		const materialRules = request.allOf.flatMap((rule) => rule.oneOf || []);
		const moduleScopedCategories = materialRules.find((entry) => entry.title === 'Module-specific material');
		const thematicAreaCategories = materialRules.find((entry) => entry.title === 'Thematic-area material');

		assert.ok(!request.required.includes('module_id'));
		assert.deepEqual(thematicAreaCategories.properties.category.enum, ['PARTICIPANT_MANUAL', 'FACILITATOR_GUIDE']);
		assert.ok(thematicAreaCategories.not.required.includes('module_id'));
		assert.ok(moduleScopedCategories.required.includes('module_id'));
		assert.deepEqual(moduleScopedCategories.properties.category.enum, ['POWERPOINT_PRESENTATION']);
		assert.match(doc.paths['/api/v1/resources'].get.description, /thematic_area_id without a module_id/);
	});

	it('shows only supported categories in Resource schemas and filters', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
		const supportedCategories = ['PARTICIPANT_MANUAL', 'POWERPOINT_PRESENTATION', 'FACILITATOR_GUIDE'];
		const resourceQuery = doc.paths['/api/v1/resources'].get;
		const categoryFilter = resourceQuery.parameters.find((parameter) => parameter.name === 'category');

		assert.deepEqual(doc.components.schemas.Resource.properties.category.enum, supportedCategories);
		assert.deepEqual(doc.components.schemas.CreateResourceRequest.properties.category.enum, supportedCategories);
		assert.deepEqual(doc.components.schemas.UpdateResourceRequest.properties.category.enum, supportedCategories);
		assert.deepEqual(categoryFilter.schema.enum, supportedCategories);
		assert.equal(doc.components.schemas.CreateResourceRequest.properties.examination_stage, undefined);
		assert.equal(resourceQuery.parameters.some((parameter) => parameter.name === 'examination_stage'), false);
	});

	it('documents stage-specific publication and authorization query parameters', () => {
		const doc = yaml.load(fs.readFileSync(specPath, 'utf8'));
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
			assert.match(operation.description, /selected PRE_TEST or POST_TEST stage/);
		}
	});

	it('declares bearer JWT security on protected Exam endpoints in the combined spec', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		assert.deepEqual(swaggerSpec.components.securitySchemes.bearerAuth, {
			type: 'http',
			scheme: 'bearer',
			bearerFormat: 'JWT',
		});

		const protectedOperations = [
			[swaggerSpec.paths['/api/v1/exams/questions'].get, 'GET questions'],
			[swaggerSpec.paths['/api/v1/exams'].get, 'GET exams'],
			[swaggerSpec.paths['/api/v1/exams/import'].post, 'POST import'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/{stage}/answer-key'].get, 'GET answer key'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/{stage}/answer-key'].put, 'PUT answer key'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/publish'].post, 'POST publish'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/authorize'].post, 'POST authorize'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access'].get, 'GET POST_TEST access status'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access'].post, 'POST grant POST_TEST access'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/submit'].post, 'POST submit'],
			[swaggerSpec.paths['/api/v1/exams/{examId}/my-results'].get, 'GET my results'],
			[swaggerSpec.paths['/api/v1/exams/{examId}'].get, 'GET exam detail'],
			[swaggerSpec.paths['/api/v1/exams/{examId}'].delete, 'DELETE exam'],
		];

		for (const [operation, label] of protectedOperations) {
			assert.deepEqual(operation.security, [{ bearerAuth: [] }], `${label} should declare bearer security`);
		}
	});

	it('should successfully require src/config/swagger without throwing exceptions', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		assert.ok(swaggerSpec, 'swaggerSpec should be exported');
		assert.ok(swaggerSpec.openapi, 'swaggerSpec should have openapi version');
		assert.ok(swaggerSpec.paths, 'swaggerSpec should contain paths');
		assert.ok(Object.keys(swaggerSpec.paths).length > 50, 'swaggerSpec should contain registered paths');
		assert.ok(Array.isArray(swaggerSpec.servers), 'swaggerSpec should have servers configured');
	});

	it('should define User Guides tag under top-level tags', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);

		assert.ok(Array.isArray(doc.tags), 'Tags should be an array');
		const userGuidesTag = doc.tags.find((t) => t.name === 'User Guides');
		assert.ok(userGuidesTag, 'User Guides tag should be defined in tags');
		assert.equal(userGuidesTag.description, 'User guide management (Facility Admin only)');
	});

	it('documents mentor-to-mentee module access and progress endpoints', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		const competencyOperation = swaggerSpec.paths['/api/v1/progress/mentees/{menteeId}/competencies'].get;
		assert.match(competencyOperation.description, /Only mentees.*Facility Admins/);
		assert.match(competencyOperation.description, /Mentors and System Admins are denied/);
		assert.ok(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees/{menteeId}/access']);
		assert.ok(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees/{menteeId}/access'].post);
		assert.ok(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees/{menteeId}/access'].delete);
		assert.ok(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees'].get);
		assert.ok(swaggerSpec.paths['/api/v1/learning/mentees/{menteeId}/modules'].get);
		assert.equal(
			swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees'].get.responses['200'].content['application/json'].schema.properties.data.items.$ref,
			'#/components/schemas/LearningModuleProgress',
		);
		assert.equal(
			swaggerSpec.paths['/api/v1/learning/mentees/{menteeId}/modules'].get.responses['200'].content['application/json'].schema.properties.data.items.$ref,
			'#/components/schemas/LearningModuleProgress',
		);
		assert.equal(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/assignments'], undefined);
		assert.equal(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees/{menteeId}/assignment'], undefined);
	});

	it('includes the complete Exam and mentor module access APIs in the main Swagger page', async () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/submit']);
		assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/my-results']);
		assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/post-test-access']);
		assert.ok(swaggerSpec.paths['/api/v1/exams/{examId}/mentees/{menteeId}/grant-post-test-access']);
		assert.ok(swaggerSpec.paths['/api/v1/learning/modules/{moduleId}/mentees/{menteeId}/access']);
		const request = require('supertest');
		const app = require('../../src/app');
		const mainSpecScript = await request(app).get('/api/docs/swagger-ui-init.js');
		assert.equal(mainSpecScript.status, 200);
		assert.match(mainSpecScript.text, /\/api\/v1\/exams\/\{examId\}\/submit/);
		assert.match(mainSpecScript.text, /\/api\/v1\/exams\/\{examId\}\/mentees\/\{menteeId\}\/grant-post-test-access/);
		assert.match(mainSpecScript.text, /\/api\/v1\/learning\/modules\/\{moduleId\}\/mentees/);
		assert.doesNotMatch(mainSpecScript.text, /\/api\/v1\/learning\/[^"]*quiz/i);
	});

	it('should resolve all internal $ref references within openapi.yaml', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);

		function getTarget(obj, parts) {
			let current = obj;
			for (const part of parts) {
				if (current == null || typeof current !== 'object' || !(part in current)) {
					return undefined;
				}
				current = current[part];
			}
			return current;
		}

		function collectRefs(node, location = '') {
			const refs = [];
			if (!node || typeof node !== 'object') return refs;
			if (Array.isArray(node)) {
				node.forEach((item, index) => {
					refs.push(...collectRefs(item, `${location}[${index}]`));
				});
			} else {
				for (const [key, value] of Object.entries(node)) {
					if (key === '$ref' && typeof value === 'string') {
						refs.push({ ref: value, location });
					} else {
						refs.push(...collectRefs(value, `${location}.${key}`));
					}
				}
			}
			return refs;
		}

		const allRefs = collectRefs(doc);
		assert.ok(allRefs.length > 0, 'Document should have $ref references');

		const unresolved = [];
		for (const { ref, location } of allRefs) {
			if (ref.startsWith('#/')) {
				const parts = ref.slice(2).split('/');
				const target = getTarget(doc, parts);
				if (target === undefined) {
					unresolved.push({ ref, location });
				}
			}
		}

		assert.deepEqual(unresolved, [], `Found unresolved $refs: ${JSON.stringify(unresolved)}`);
	});

	it('should define guides endpoints under /api/v1/settings/guides and /api/v1/settings/guides/{id}', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);

		const listPath = doc.paths['/api/v1/settings/guides'];
		assert.ok(listPath, '/api/v1/settings/guides should exist');
		assert.ok(listPath.get, 'GET /api/v1/settings/guides should exist');
		assert.ok(listPath.post, 'POST /api/v1/settings/guides should exist');

		const itemPath = doc.paths['/api/v1/settings/guides/{id}'];
		assert.ok(itemPath, '/api/v1/settings/guides/{id} should exist');
		assert.ok(itemPath.get, 'GET /api/v1/settings/guides/{id} should exist');
		assert.ok(itemPath.patch, 'PATCH /api/v1/settings/guides/{id} should exist');
		assert.ok(itemPath.delete, 'DELETE /api/v1/settings/guides/{id} should exist');

		assert.equal(itemPath.patch.summary, 'Update a user guide');
		assert.equal(itemPath.delete.summary, 'Delete a user guide');
	});

	it('documents every registered assessment, passing-rule, and certificate route method', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		const routeGroups = [
			['/api/v1/assessments', require('../../src/routes/assessments.routes')],
			['/api/v1/assessment-passing-rules', require('../../src/routes/assessment-passing-rules.routes')],
			['/api/v1/certificates', require('../../src/routes/certificates.routes')],
		];
		const missing = [];

		for (const [prefix, router] of routeGroups) {
			for (const layer of router.stack) {
				if (!layer.route) continue;
				const pathName = `${prefix}${layer.route.path === '/' ? '' : layer.route.path}`
					.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
				for (const method of Object.keys(layer.route.methods)) {
					if (layer.route.methods[method] && !swaggerSpec.paths[pathName]?.[method]) {
						missing.push(`${method.toUpperCase()} ${pathName}`);
					}
				}
			}
		}

		assert.deepEqual(missing, [], `Undocumented registered routes: ${missing.join(', ')}`);
	});

	it('documents landing-page content under News routes and system administrator authorization', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		const collection = swaggerSpec.paths['/api/v1/news/landing-page'];
		const admin = swaggerSpec.paths['/api/v1/news/admin/landing-page'];

		assert.ok(collection.get);
		assert.ok(admin.get && admin.patch);
		assert.equal(collection.get.security, undefined);
		assert.deepEqual(admin.get.security, [{ bearerAuth: [] }]);
		assert.deepEqual(admin.patch.security, [{ bearerAuth: [] }]);
		assert.deepEqual(admin.patch.requestBody.content['application/json'].schema.properties.content, {
			$ref: '#/components/schemas/LandingPageContentPatch',
		});
		assert.equal(admin.patch.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/LandingPageResponse');
		assert.equal(collection.get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/LandingPageResponse');
		assert.match(admin.patch.description, /Omitted object fields are preserved/);
		assert.match(admin.patch.description, /arrays replace the whole array/);
	});

	it('groups landing-page editing and news CRUD under the News Swagger tag', () => {
		const { swaggerSpec } = require('../../src/config/swagger');
		const tags = swaggerSpec.tags.map((tag) => tag.name);
		const newsCollection = swaggerSpec.paths['/api/v1/news'];
		const newsAdmin = swaggerSpec.paths['/api/v1/news/admin'];
		const newsItem = swaggerSpec.paths['/api/v1/news/{id}'];
		const landingAdmin = swaggerSpec.paths['/api/v1/news/admin/landing-page'];

		assert.ok(tags.includes('News'));
		assert.equal(tags.includes('Landing Page'), false);
		assert.ok(landingAdmin.get && landingAdmin.patch);
		assert.ok(newsCollection.get && newsCollection.post);
		assert.ok(newsAdmin.get);
		assert.ok(newsItem.get && newsItem.patch && newsItem.delete);
		assert.deepEqual(newsCollection.post.security, [{ bearerAuth: [] }]);
		assert.deepEqual(newsItem.patch.security, [{ bearerAuth: [] }]);
		assert.deepEqual(newsItem.delete.security, [{ bearerAuth: [] }]);
	});

	it('documents passing-rule role security, schemas, and soft-deactivation response', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);
		const collection = doc.paths['/api/v1/assessment-passing-rules'];
		const item = doc.paths['/api/v1/assessment-passing-rules/{id}'];

		assert.ok(collection.get && collection.post);
		assert.ok(item.get && item.patch && item.delete);
		assert.deepEqual(collection.get.security, [{ bearerAuth: [] }]);
		assert.deepEqual(collection.post.requestBody.content['application/json'].schema, {
			$ref: '#/components/schemas/AssessmentPassingRuleCreateRequest',
		});
		assert.deepEqual(item.patch.requestBody.content['application/json'].schema, {
			$ref: '#/components/schemas/AssessmentPassingRuleUpdateRequest',
		});
		assert.ok(item.delete.responses['200'].content['application/json'].schema.properties.data.properties.deactivated);
	});

	it('documents certificate issuance eligibility at its registered path with all path parameters', () => {
		const raw = fs.readFileSync(specPath, 'utf8');
		const doc = yaml.load(raw);
		const operation = doc.paths['/api/v1/certificates/eligibility/{mentee_id}/{cycle_id}/{thematic_area_id}'].get;

		assert.ok(operation);
		assert.deepEqual(operation.security, [{ bearerAuth: [] }]);
		assert.deepEqual(operation.parameters.map((parameter) => parameter.name), [
			'mentee_id',
			'cycle_id',
			'thematic_area_id',
		]);
		assert.ok(operation.responses['200'].content['application/json'].schema.$ref
			=== '#/components/schemas/CertificateEligibilityResponse');
		assert.ok(operation.responses['401'] && operation.responses['403']);
	});
});
