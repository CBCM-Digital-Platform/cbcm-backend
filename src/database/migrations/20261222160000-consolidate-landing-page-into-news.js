'use strict';

const defaults = require('../../constants/landing-page-defaults');

const LANDING_PAGE_SLUG = '__landing_page_content__';

function tableName(value) {
	return typeof value === 'string' ? value : value?.tableName || value?.name || '';
}

async function getLegacyContent(queryInterface) {
	const tables = await queryInterface.showAllTables();
	if (!tables.some((table) => tableName(table).toLowerCase() === 'landing_page_contents')) {
		return defaults;
	}

	const [rows] = await queryInterface.sequelize.query(
		'SELECT content FROM landing_page_contents WHERE id = 1'
	);
	if (!rows.length) return defaults;
	const content = typeof rows[0].content === 'string' ? JSON.parse(rows[0].content) : rows[0].content;
	return { ...defaults, ...content, section_order: content.section_order || defaults.section_order };
}

function articleToLandingPageItem(article) {
	const publishedAt = article.published_at ? new Date(article.published_at) : null;
	return {
		id: `article-${article.id}`,
		title: article.title || '',
		summary: article.summary || '',
		content: article.content || '',
		cover_image_url: article.cover_image_url || '',
		category: article.category || '',
		published_at: publishedAt && Number.isFinite(publishedAt.getTime())
			? publishedAt.toISOString()
			: '',
	};
}

module.exports = {
	async up(queryInterface, Sequelize) {
		const content = await getLegacyContent(queryInterface);
		const [articles] = await queryInterface.sequelize.query(
			"SELECT id, title, summary, content, cover_image_url, category, published_at FROM news WHERE status = 'published' ORDER BY published_at DESC, id DESC"
		);
		const existingItems = Array.isArray(content.news_section?.items) ? content.news_section.items : [];
		const now = Date.now();
		const migratedItems = articles
			.filter((article) => {
				const publishedAt = article.published_at ? new Date(article.published_at).getTime() : NaN;
				return Number.isFinite(publishedAt) && publishedAt <= now;
			})
			.map(articleToLandingPageItem);
		const seenIds = new Set(existingItems.map((item) => item.id));
		content.news_section = {
			...defaults.news_section,
			...content.news_section,
			items: [
				...existingItems,
				...migratedItems
					.filter((item) => !seenIds.has(item.id))
					.slice(0, Math.max(0, 50 - existingItems.length)),
			],
		};
		// The migration may be re-run against a database where a previous
		// attempt partially applied it (e.g. the record_type column exists but
		// the migration was never recorded). Each step is therefore conditional
		// on the current schema/data state so `up` converges instead of failing.
		const newsColumns = await queryInterface.describeTable('news');
		if (!newsColumns.record_type) {
			await queryInterface.addColumn('news', 'record_type', {
				type: Sequelize.STRING(20),
				allowNull: false,
				defaultValue: 'article',
			});
		}
		if (!newsColumns.landing_page_content) {
			await queryInterface.addColumn('news', 'landing_page_content', {
				type: Sequelize.JSON,
				allowNull: true,
			});
		}
		// author_id must allow NULL for the landing-page record. changeColumn is
		// avoided here because repeated runs keep appending duplicate foreign
		// keys; explicit SQL is idempotent.
		await queryInterface.sequelize.query('ALTER TABLE "news" ALTER COLUMN "author_id" DROP NOT NULL');
		await queryInterface.sequelize.query(`
			DO $$
			BEGIN
				IF NOT EXISTS (
					SELECT 1 FROM pg_constraint
					WHERE conrelid = 'news'::regclass
					  AND contype = 'f'
					  AND pg_get_constraintdef(oid) ILIKE '%author_id%users%'
				) THEN
					ALTER TABLE "news"
						ADD CONSTRAINT "news_author_id_fkey"
						FOREIGN KEY ("author_id") REFERENCES "users" ("id")
						ON UPDATE CASCADE ON DELETE RESTRICT;
				END IF;
			END $$;
		`);
		const [existingLandingRows] = await queryInterface.sequelize.query(
			'SELECT id FROM news WHERE slug = :slug AND record_type = :recordType',
			{ replacements: { slug: LANDING_PAGE_SLUG, recordType: 'landing_page' } }
		);
		if (!existingLandingRows.length) {
			await queryInterface.bulkInsert('news', [{
				title: 'Landing page configuration',
				slug: LANDING_PAGE_SLUG,
				status: 'archived',
				author_id: null,
				record_type: 'landing_page',
				landing_page_content: JSON.stringify(content),
				created_at: new Date(),
				updated_at: new Date(),
			}]);
		}

		const tables = await queryInterface.showAllTables();
		if (tables.some((table) => tableName(table).toLowerCase() === 'landing_page_contents')) {
			await queryInterface.dropTable('landing_page_contents');
		}
	},

	async down(queryInterface, Sequelize) {
		await queryInterface.createTable('landing_page_contents', {
			id: { type: Sequelize.INTEGER, primaryKey: true },
			content: { type: Sequelize.JSON, allowNull: false },
			updated_by: {
				type: Sequelize.INTEGER,
				allowNull: true,
				references: { model: 'users', key: 'id' },
				onUpdate: 'CASCADE',
				onDelete: 'SET NULL',
			},
			created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
			updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
		});

		const [rows] = await queryInterface.sequelize.query(
			'SELECT landing_page_content, author_id, created_at, updated_at FROM news WHERE slug = :slug AND record_type = :recordType',
			{ replacements: { slug: LANDING_PAGE_SLUG, recordType: 'landing_page' } }
		);
		if (rows.length) {
			const content = typeof rows[0].landing_page_content === 'string'
				? rows[0].landing_page_content
				: JSON.stringify(rows[0].landing_page_content);
			await queryInterface.bulkInsert('landing_page_contents', [{
				id: 1,
				content,
				updated_by: rows[0].author_id,
				created_at: rows[0].created_at,
				updated_at: rows[0].updated_at,
			}]);
		}

		await queryInterface.bulkDelete('news', { slug: LANDING_PAGE_SLUG, record_type: 'landing_page' });
		await queryInterface.changeColumn('news', 'author_id', {
			type: Sequelize.INTEGER,
			allowNull: false,
			references: { model: 'users', key: 'id' },
			onUpdate: 'CASCADE',
			onDelete: 'RESTRICT',
		});
		await queryInterface.removeColumn('news', 'landing_page_content');
		await queryInterface.removeColumn('news', 'record_type');
	},
};
