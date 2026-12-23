const { sequelize } = require('../models');
const AppError = require('../errors/app-error');
const repository = require('../repositories/landing-page.repository');
const { SYSTEM_ADMIN_ROLES, hasAnyRole } = require('../constants/roles.constants');
const defaultContent = require('../constants/landing-page-defaults');
const { isLandingPageContent, mergeLandingPageContent } = require('../validators/landing-page.validator');

function contentForEditor(value, template) {
	if (Array.isArray(template)) {
		if (!Array.isArray(value)) return value;
		const itemTemplate = template[0];
		if (!itemTemplate || typeof itemTemplate !== 'object' || Array.isArray(itemTemplate)) return value;
		return value.map((item) => contentForEditor(item, itemTemplate));
	}
	if (!template || typeof template !== 'object') return value;
	if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
	return Object.fromEntries(
		Object.entries(template)
			.filter(([key]) => Object.hasOwn(value, key))
			.map(([key, childTemplate]) => [key, contentForEditor(value[key], childTemplate)])
	);
}

function toResponse(record, publishedArticles = []) {
	if (!record) return null;
	const value = record.toJSON ? record.toJSON() : record;
	const content = contentForEditor(value.landing_page_content, defaultContent);
	const publishedItems = publishedArticles.map((article) => ({
		id: `article-${article.id}`,
		title: article.title,
		summary: article.summary || '',
		content: article.content || '',
		cover_image_url: article.cover_image_url || '',
		category: article.category || '',
		published_at: new Date(article.published_at).toISOString(),
	}));
	const customItems = content.news_section.items.filter((item) => !/^article-\d+$/.test(item.id));
	content.news_section.items = [...publishedItems, ...customItems].slice(0, 50);
	return {
		content,
		updated_at: new Date(value.updated_at).toISOString(),
	};
}

async function getLandingPage() {
	const [record, articles] = await Promise.all([
		repository.getOrCreateContent(),
		repository.listPublishedNewsForLandingPage(),
	]);
	return toResponse(record, articles);
}

async function updateLandingPage(content, actor) {
	if (!hasAnyRole(actor.role, SYSTEM_ADMIN_ROLES)) {
		throw new AppError('Only Super Admins can update landing page content.', 403, 'FORBIDDEN');
	}
	const record = await repository.getOrCreateContent();
	const mergedContent = mergeLandingPageContent(record.landing_page_content, content);
	if (!isLandingPageContent(mergedContent)) {
		throw new AppError(
			'Landing page content contains invalid fields or values.',
			400,
			'VALIDATION_ERROR',
			['Landing page content contains invalid fields or values.']
		);
	}
	await sequelize.transaction((transaction) => repository.saveContent(
		record,
		{ landing_page_content: mergedContent, author_id: actor.id },
		transaction
	));
	const articles = await repository.listPublishedNewsForLandingPage();
	return toResponse(record, articles);
}

module.exports = { getLandingPage, updateLandingPage };
