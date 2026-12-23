process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'landing-page-tests-access-secret';

const assert = require('node:assert/strict');
const { after, before, beforeEach, describe, it } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { DataTypes, Sequelize } = require('sequelize');
const models = require('../../src/models');
const defaultContent = require('../../src/constants/landing-page-defaults');
const Role = require('../../src/enums/role.enum');
const newsRoutes = require('../../src/routes/news.routes');
const { errorHandler } = require('../../src/middlewares/error-handler.middleware');
const migration = require('../../src/database/migrations/20261119000000-create-landing-page-content');
const extensionMigration = require('../../src/database/migrations/20261222000000-extend-landing-page-content');
const consolidationMigration = require('../../src/database/migrations/20261222160000-consolidate-landing-page-into-news');
const { isLandingPageContent } = require('../../src/validators/landing-page.validator');

const app = express();
app.use(express.json());
app.use('/api/v1/news', newsRoutes);
app.use(errorHandler);

function tokenFor(user) {
	return jwt.sign({
		sub: user.id,
		token_use: 'access',
		password_version: 0,
	}, process.env.JWT_ACCESS_SECRET, { expiresIn: '5m' });
}

function landingContent() {
	const content = JSON.parse(JSON.stringify(defaultContent));
	content.hero.title = 'Clinical Skills';
	content.hero.highlight = 'Saving Lives';
	content.hero.description = 'A mentorship program.';
	content.how_it_works.cards = [content.how_it_works.cards[0]];
	content.roles.cards = [content.roles.cards[2]];
	content.impact.stats = [content.impact.stats[0]];
	return content;
}

describe('Landing page API', () => {
	let users;

	before(async () => {
		await models.sequelize.sync({ force: true });
		users = {};
		for (const [key, role] of Object.entries({
			admin: Role.ADMIN,
			facilityAdmin: Role.FACILITY_ADMIN,
			mentor: Role.MENTOR,
		})) {
			users[key] = await models.User.create({
				full_name: key,
				email: `${key}@landing-page-test.invalid`,
				role,
				status: 'active',
				password_hash: 'test-hash',
				must_change_password: false,
			});
		}
	});

	beforeEach(async () => {
		await models.News.destroy({ where: {} });
		await models.News.create({
			title: 'Landing page configuration',
			slug: '__landing_page_content__',
			status: 'archived',
			author_id: null,
			record_type: 'landing_page',
			landing_page_content: landingContent(),
		});
	});

	after(async () => {
		await models.sequelize.close();
	});

	it('migration creates and seeds the landing page singleton and rolls back', async () => {
		const isolated = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
		const queryInterface = isolated.getQueryInterface();
		try {
			await queryInterface.createTable('users', {
				id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			});
			await migration.up(queryInterface, Sequelize);
			const columns = await queryInterface.describeTable('landing_page_contents');
			assert.ok(columns.content);
			assert.ok(columns.updated_by);
			const [rows] = await isolated.query('SELECT id, content FROM landing_page_contents');
			assert.equal(rows.length, 1);
			const content = JSON.parse(rows[0].content);
			assert.equal(isLandingPageContent(content), true);
			assert.ok(content.navigation.items.length);
			assert.equal(content.news_section.enabled, true);
			assert.equal(content.roles.cards.length, 4);
			await migration.down(queryInterface);
			const tables = await queryInterface.showAllTables();
			assert.equal(tables.some((table) => String(table).toLowerCase() === 'landing_page_contents'), false);
		} finally {
			await isolated.close();
		}
	});

	it('forward migration adds missing defaults without replacing saved content', async () => {
		const isolated = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
		const queryInterface = isolated.getQueryInterface();
		try {
			await queryInterface.createTable('landing_page_contents', {
				id: { type: DataTypes.INTEGER, primaryKey: true },
				content: { type: DataTypes.JSON, allowNull: false },
				updated_by: { type: DataTypes.INTEGER, allowNull: true },
				created_at: { type: DataTypes.DATE, allowNull: false },
				updated_at: { type: DataTypes.DATE, allowNull: false },
			});
			const saved = {
				hero: { title: 'Existing custom title', connected_badge: 'Preserved legacy value' },
			};
			await queryInterface.bulkInsert('landing_page_contents', [{
				id: 1,
				content: JSON.stringify(saved),
				updated_by: null,
				created_at: new Date(),
				updated_at: new Date(),
			}]);
			await extensionMigration.up(queryInterface);
			const [rows] = await isolated.query('SELECT content FROM landing_page_contents WHERE id = 1');
			const content = typeof rows[0].content === 'string'
				? JSON.parse(rows[0].content)
				: rows[0].content;
			assert.equal(content.hero.title, 'Existing custom title');
			assert.equal(content.hero.connected_badge, 'Preserved legacy value');
			assert.ok(content.navigation.items.length);
			assert.equal(isLandingPageContent(content), false);
		} finally {
			await isolated.close();
		}
	});

	it('moves existing landing content into a protected News record and restores it on rollback', async () => {
		const isolated = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
		const queryInterface = isolated.getQueryInterface();
		const existingPublishedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
		try {
			await queryInterface.createTable('users', {
				id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			});
			await queryInterface.bulkInsert('users', [{ id: 1 }]);
			await queryInterface.createTable('news', {
				id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
				title: { type: DataTypes.STRING(200), allowNull: false },
				slug: { type: DataTypes.STRING, allowNull: false },
				summary: { type: DataTypes.STRING(300), allowNull: true },
				content: { type: DataTypes.TEXT, allowNull: true },
				cover_image_url: { type: DataTypes.STRING, allowNull: true },
				category: { type: DataTypes.STRING(50), allowNull: true },
				status: { type: DataTypes.STRING, allowNull: false },
				published_at: { type: DataTypes.DATE, allowNull: true },
				author_id: { type: DataTypes.INTEGER, allowNull: false },
				created_at: { type: DataTypes.DATE, allowNull: false },
				updated_at: { type: DataTypes.DATE, allowNull: false },
			});
			await queryInterface.bulkInsert('news', [{
				id: 1,
				title: 'Existing article',
				slug: 'existing-article',
				summary: 'An existing article summary.',
				content: 'The full existing article content.',
				cover_image_url: '/images/existing-article.jpg',
				category: 'Updates',
				status: 'published',
				published_at: existingPublishedAt,
				author_id: 1,
				created_at: new Date(),
				updated_at: new Date(),
			}]);
			await queryInterface.bulkInsert('news', [{
				id: 2,
				title: 'Scheduled article',
				slug: 'scheduled-article',
				content: 'This story is not yet public.',
				status: 'published',
				published_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
				author_id: 1,
				created_at: new Date(),
				updated_at: new Date(),
			}]);
			await queryInterface.createTable('landing_page_contents', {
				id: { type: DataTypes.INTEGER, primaryKey: true },
				content: { type: DataTypes.JSON, allowNull: false },
				updated_by: { type: DataTypes.INTEGER, allowNull: true },
				created_at: { type: DataTypes.DATE, allowNull: false },
				updated_at: { type: DataTypes.DATE, allowNull: false },
			});
			const content = landingContent();
			delete content.section_order;
			await queryInterface.bulkInsert('landing_page_contents', [{
				id: 1,
				content: JSON.stringify(content),
				updated_by: null,
				created_at: new Date(),
				updated_at: new Date(),
			}]);

			await consolidationMigration.up(queryInterface, Sequelize);
			const columns = await queryInterface.describeTable('news');
			assert.ok(columns.record_type);
			assert.ok(columns.landing_page_content);
			assert.equal(columns.author_id.allowNull, true);
			const [movedRows] = await isolated.query(
				"SELECT landing_page_content FROM news WHERE record_type = 'landing_page'"
			);
			const movedContent = typeof movedRows[0].landing_page_content === 'string'
				? JSON.parse(movedRows[0].landing_page_content)
				: movedRows[0].landing_page_content;
			assert.deepEqual(movedContent.section_order, defaultContent.section_order);
			assert.equal(movedContent.hero.title, content.hero.title);
			assert.deepEqual(movedContent.news_section.items, [{
				id: 'article-1',
				title: 'Existing article',
				summary: 'An existing article summary.',
				content: 'The full existing article content.',
				cover_image_url: '/images/existing-article.jpg',
				category: 'Updates',
				published_at: existingPublishedAt.toISOString(),
			}]);
			assert.equal(isLandingPageContent(movedContent), true);
			assert.equal((await queryInterface.showAllTables()).some((table) => String(table).toLowerCase() === 'landing_page_contents'), false);

			await consolidationMigration.down(queryInterface, Sequelize);
			const restoredColumns = await queryInterface.describeTable('news');
			assert.equal(restoredColumns.author_id.allowNull, false);
			assert.equal(restoredColumns.record_type, undefined);
			const [restoredRows] = await isolated.query('SELECT content FROM landing_page_contents WHERE id = 1');
			const restoredContent = typeof restoredRows[0].content === 'string'
				? JSON.parse(restoredRows[0].content)
				: restoredRows[0].content;
			assert.deepEqual(restoredContent, movedContent);
			const [articles] = await isolated.query("SELECT id FROM news WHERE slug = 'existing-article'");
			assert.equal(articles.length, 1);
		} finally {
			await isolated.close();
		}
	});

	it('serves the configured landing content through the public News API', async () => {
		const response = await request(app).get('/api/v1/news/landing-page');
		assert.equal(response.status, 200);
		assert.equal(response.headers['cache-control'], 'no-store');
		assert.equal(response.body.data.content.hero.title, 'Clinical Skills');
		assert.equal(response.body.data.content.impact.stats[0].value, 12);
		assert.deepEqual(response.body.data.content.section_order, ['hero', 'how_it_works', 'news', 'roles', 'impact', 'footer']);
		assert.match(response.body.data.updated_at, /^\d{4}-\d\d-\d\dT/);
	});

	it('keeps legacy stored values while returning only editor-contract fields', async () => {
		const content = landingContent();
		content.hero.connected_badge = 'Legacy value';
		await models.News.update(
			{ landing_page_content: content },
			{ where: { record_type: 'landing_page' } }
		);

		const response = await request(app).get('/api/v1/news/landing-page');
		assert.equal(response.status, 200);
		assert.equal(isLandingPageContent(response.body.data.content), true);
		assert.equal(Object.hasOwn(response.body.data.content.hero, 'connected_badge'), false);
		const stored = await models.News.findOne({ where: { record_type: 'landing_page' } });
		assert.equal(stored.landing_page_content.hero.connected_badge, 'Legacy value');
	});

	it('initializes the default content if the singleton has not been created', async () => {
		await models.News.destroy({ where: { record_type: 'landing_page' } });
		const response = await request(app).get('/api/v1/news/landing-page');
		assert.equal(response.status, 200);
		assert.equal(response.body.data.content.navigation.brand_label, 'CBCM');
		assert.equal(await models.News.count({ where: { record_type: 'landing_page' } }), 1);
	});

	it('requires the system administrator role to read editor content', async () => {
		assert.equal((await request(app).get('/api/v1/news/admin/landing-page')).status, 401);
		const adminResponse = await request(app)
			.get('/api/v1/news/admin/landing-page')
			.set({ Authorization: `Bearer ${tokenFor(users.admin)}` });
		assert.equal(adminResponse.status, 200);

		for (const user of [users.facilityAdmin, users.mentor]) {
			const response = await request(app)
				.get('/api/v1/news/admin/landing-page')
				.set({ Authorization: `Bearer ${tokenFor(user)}` });
			assert.equal(response.status, 403);
		}
	});

	it('allows only Super Admins to update content and immediately returns the saved values', async () => {
		const adminAuth = { Authorization: `Bearer ${tokenFor(users.admin)}` };
		const content = landingContent();
		content.hero.title = '18 Hospitals Connected';
		content.navigation.items[0].label = 'Learn more';
		content.news_section.enabled = false;
		content.footer.legal_note = 'Terms apply.';
		content.section_order = ['footer', 'impact', 'roles', 'news', 'how_it_works', 'hero'];

		const response = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content });
		assert.equal(response.status, 200);
		assert.equal(response.body.data.content.hero.title, '18 Hospitals Connected');
		assert.deepEqual(response.body.data.content, content);
		assert.match(response.body.data.updated_at, /^\d{4}-\d\d-\d\dT/);

		content.how_it_works.cards = [];
		content.roles.cards = [];
		content.impact.stats = [];
		const deleteResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content });
		assert.equal(deleteResponse.status, 200);
		assert.deepEqual(deleteResponse.body.data.content.how_it_works.cards, []);
		assert.deepEqual(deleteResponse.body.data.content.roles.cards, []);
		assert.deepEqual(deleteResponse.body.data.content.impact.stats, []);

		const publicResponse = await request(app).get('/api/v1/news/landing-page');
		assert.equal(publicResponse.body.data.content.hero.title, '18 Hospitals Connected');
		assert.deepEqual(publicResponse.body.data.content.how_it_works.cards, []);

		for (const user of [users.facilityAdmin, users.mentor]) {
			const result = await request(app)
				.patch('/api/v1/news/admin/landing-page')
				.set({ Authorization: `Bearer ${tokenFor(user)}` })
				.send({ content: landingContent() });
			assert.equal(result.status, 403);
		}
		const unauthenticated = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.send({ content: landingContent() });
		assert.equal(unauthenticated.status, 401);
	});

	it('stores landing-page news stories in the News-backed landing configuration', async () => {
		const content = landingContent();
		content.news_section.items = [{
			id: 'story-1',
			title: 'Maternal care update',
			summary: 'A short overview.',
			content: 'Full article content shown when the story is opened.',
			cover_image_url: '/images/maternal-care.jpg',
			category: 'Program update',
			published_at: '2026-03-20T09:00:00.000Z',
		}];
		const response = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set({ Authorization: `Bearer ${tokenFor(users.admin)}` })
			.send({ content });

		assert.equal(response.status, 200);
		assert.deepEqual(response.body.data.content.news_section.items, content.news_section.items);
		const publicResponse = await request(app).get('/api/v1/news/landing-page');
		assert.deepEqual(publicResponse.body.data.content.news_section.items, content.news_section.items);

		const updatedContent = { ...content, news_section: { ...content.news_section, items: [] } };
		const deleteResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set({ Authorization: `Bearer ${tokenFor(users.admin)}` })
			.send({ content: updatedContent });
		assert.equal(deleteResponse.status, 200);
		assert.deepEqual(deleteResponse.body.data.content.news_section.items, []);
	});

	it('merges partial editor updates and replaces card lists for add and remove operations', async () => {
		const auth = { Authorization: `Bearer ${tokenFor(users.admin)}` };
		const original = landingContent();
		const titleResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(auth)
			.send({ content: { hero: { title: 'A focused hero update' } } });

		assert.equal(titleResponse.status, 200);
		assert.equal(titleResponse.body.data.content.hero.title, 'A focused hero update');
		assert.equal(titleResponse.body.data.content.hero.highlight, original.hero.highlight);
		assert.deepEqual(titleResponse.body.data.content.section_order, original.section_order);

		const card = {
			id: 'new-card',
			step: 'Step 04',
			status: 'New',
			category: 'Additional content',
			title: 'New dynamic card',
			description: 'Added without resubmitting the other page sections.',
			image_url: '/images/new-card.jpg',
			image_alt: 'New card image',
			features: ['Editable'],
		};
		const addCard = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(auth)
			.send({ content: { how_it_works: { cards: [card] } } });

		assert.equal(addCard.status, 200);
		assert.deepEqual(addCard.body.data.content.how_it_works.cards, [card]);
		assert.equal(addCard.body.data.content.hero.title, 'A focused hero update');

		const removeCards = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(auth)
			.send({ content: { how_it_works: { cards: [] } } });
		assert.equal(removeCards.status, 200);
		assert.deepEqual(removeCards.body.data.content.how_it_works.cards, []);
	});

	it('shows published News CRUD articles dynamically on the landing page and removes them when deleted', async () => {
		const auth = { Authorization: `Bearer ${tokenFor(users.admin)}` };
		const created = await request(app).post('/api/v1/news').set(auth).send({
			title: 'Dynamic landing-page story',
			summary: 'Appears on the landing page when published.',
			content: 'Published article content.',
			cover_image_url: 'https://example.test/landing-story.png',
		});
		assert.equal(created.status, 201);
		assert.deepEqual((await request(app).get('/api/v1/news/landing-page')).body.data.content.news_section.items, []);

		const published = await request(app)
			.patch(`/api/v1/news/${created.body.data.id}`)
			.set(auth)
			.send({ status: 'published' });
		assert.equal(published.status, 200);
		const publicPage = await request(app).get('/api/v1/news/landing-page');
		assert.equal(publicPage.status, 200);
		assert.ok(publicPage.body.data.content.news_section.items.some((item) => (
			item.id === `article-${created.body.data.id}`
			&& item.title === 'Dynamic landing-page story'
		)));

		const deleted = await request(app)
			.delete(`/api/v1/news/${created.body.data.id}`)
			.set(auth);
		assert.equal(deleted.status, 200);
		const afterDelete = await request(app).get('/api/v1/news/landing-page');
		assert.equal(afterDelete.body.data.content.news_section.items.some(
			(item) => item.id === `article-${created.body.data.id}`
		), false);
	});

	it('rejects invalid image protocols and unsupported fields', async () => {
		const adminAuth = { Authorization: `Bearer ${tokenFor(users.admin)}` };
		const badImage = landingContent();
		badImage.hero.image_url = 'javascript:alert(1)';
		const invalidImageResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: badImage });
		assert.equal(invalidImageResponse.status, 400);
		assert.equal(invalidImageResponse.body.error.code, 'VALIDATION_ERROR');

		const unknownFieldResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: landingContent(), other: true });
		assert.equal(unknownFieldResponse.status, 400);

		const unknownNestedField = landingContent();
		unknownNestedField.footer.extra = 'not supported';
		const nestedResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: unknownNestedField });
		assert.equal(nestedResponse.status, 400);

		const badFieldType = landingContent();
		badFieldType.news_section.enabled = 'yes';
		const typeResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: badFieldType });
		assert.equal(typeResponse.status, 400);

		const badSectionOrder = landingContent();
		badSectionOrder.section_order = ['footer', 'hero'];
		const orderResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: badSectionOrder });
		assert.equal(orderResponse.status, 400);

		const duplicateStoryIds = landingContent();
		duplicateStoryIds.news_section.items = [
			{ id: 'duplicate', title: 'First', summary: '', content: '', cover_image_url: '', category: '', published_at: '' },
			{ id: 'duplicate', title: 'Second', summary: '', content: '', cover_image_url: '', category: '', published_at: '' },
		];
		const duplicateStoryResponse = await request(app)
			.patch('/api/v1/news/admin/landing-page')
			.set(adminAuth)
			.send({ content: duplicateStoryIds });
		assert.equal(duplicateStoryResponse.status, 400);
	});
});
