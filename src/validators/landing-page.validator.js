const { body, checkExact } = require('express-validator');
const defaultContent = require('../constants/landing-page-defaults');

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function hasOnlyKeys(value, keys) {
	return isRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}

function isText(value, maxLength, allowEmpty = true) {
	return typeof value === 'string'
		&& value.length <= maxLength
		&& (allowEmpty || value.trim().length > 0)
		&& !/<[^>]*>/.test(value);
}

function isLocalPath(value) {
	if (!value || value.includes('\\') || value.startsWith('//')) return false;
	return value.split('/').every((part) => part !== '..' && part !== '.');
}

function isImageUrl(value) {
	if (!isText(value, 2048)) return false;
	if (!value) return true;
	if (value.startsWith('/') || !/^[a-z][a-z\d+.-]*:/i.test(value)) return isLocalPath(value);
	try {
		const url = new URL(value);
		return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname);
	} catch {
		return false;
	}
}

function isHref(value) {
	if (!isText(value, 2048, false)) return false;
	if (value.startsWith('#')) return true;
	if (value.startsWith('/') || !/^[a-z][a-z\d+.-]*:/i.test(value)) return isLocalPath(value);
	try {
		const url = new URL(value);
		return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname);
	} catch {
		return false;
	}
}

function isTextList(value, maxItems = 12) {
	return Array.isArray(value)
		&& value.length <= maxItems
		&& value.every((item) => isText(item, 300, false));
}

function isTextEntries(value, maxItems = 12) {
	return Array.isArray(value)
		&& value.length <= maxItems
		&& value.every((item) => (
			hasOnlyKeys(item, ['title', 'description'])
			&& isText(item.title, 200, false)
			&& isText(item.description, 1000)
		));
}

function hasUniqueIds(items) {
	const ids = items.map((item) => item.id);
	return new Set(ids).size === ids.length;
}

function mergeLandingPageContent(current, patch) {
	if (!isRecord(current) || !isRecord(patch)) return patch;
	const merged = { ...current };
	for (const [key, value] of Object.entries(patch)) {
		const mergedValue = isRecord(value) && isRecord(current[key])
			? mergeLandingPageContent(current[key], value)
			: value;
		Object.defineProperty(merged, key, {
			value: mergedValue,
			enumerable: true,
			configurable: true,
			writable: true,
		});
	}
	return merged;
}

function isLinkList(value) {
	return Array.isArray(value)
		&& value.length <= 20
		&& value.every((item) => (
			hasOnlyKeys(item, ['id', 'label', 'href', 'enabled'])
			&& isText(item.id, 80, false)
			&& isText(item.label, 120, false)
			&& isHref(item.href)
			&& typeof item.enabled === 'boolean'
		))
		&& hasUniqueIds(value);
}

function isLandingPageContent(content) {
	if (!hasOnlyKeys(content, ['navigation', 'hero', 'how_it_works', 'news_section', 'roles', 'impact', 'footer', 'section_order'])) {
		return false;
	}
	const sectionIds = ['hero', 'how_it_works', 'news', 'roles', 'impact', 'footer'];
	if (!Array.isArray(content.section_order)
		|| content.section_order.length !== sectionIds.length
		|| new Set(content.section_order).size !== sectionIds.length
		|| !content.section_order.every((section) => sectionIds.includes(section))) return false;

	const navigation = content.navigation;
	if (!hasOnlyKeys(navigation, ['logo_url', 'logo_alt', 'brand_label', 'login_button_label', 'items'])
		|| !isImageUrl(navigation.logo_url)
		|| !isText(navigation.logo_alt, 300)
		|| !isText(navigation.brand_label, 120, false)
		|| !isText(navigation.login_button_label, 100, false)
		|| !isLinkList(navigation.items)) return false;

	const hero = content.hero;
	if (!hasOnlyKeys(hero, [
		'title', 'highlight', 'description', 'image_url', 'image_alt',
		'login_button_label', 'explore_button_label',
	])
		|| !isText(hero.title, 300, false)
		|| !isText(hero.highlight, 300)
		|| !isText(hero.description, 2000)
		|| !isImageUrl(hero.image_url)
		|| !isText(hero.image_alt, 300)
		|| !isText(hero.login_button_label, 100, false)
		|| !isText(hero.explore_button_label, 100, false)) return false;

	const how = content.how_it_works;
	if (!hasOnlyKeys(how, ['eyebrow', 'title', 'highlight', 'description', 'cards'])
		|| !isText(how.eyebrow, 200)
		|| !isText(how.title, 200, false)
		|| !isText(how.highlight, 200)
		|| !isText(how.description, 1000)
		|| !Array.isArray(how.cards)
		|| how.cards.length > 12) return false;
	const validHowCards = how.cards.every((card) => (
		hasOnlyKeys(card, ['id', 'step', 'status', 'category', 'title', 'description', 'image_url', 'image_alt', 'features'])
		&& isText(card.id, 80, false)
		&& isText(card.step, 40)
		&& isText(card.status, 120)
		&& isText(card.category, 100)
		&& isText(card.title, 200, false)
		&& isText(card.description, 1000)
		&& isImageUrl(card.image_url)
		&& isText(card.image_alt, 300)
		&& isTextList(card.features, 12)
	));
	if (!validHowCards || !hasUniqueIds(how.cards)) return false;

	const news = content.news_section;
	if (!hasOnlyKeys(news, ['enabled', 'title', 'highlight', 'description', 'items'])
		|| typeof news.enabled !== 'boolean'
		|| !isText(news.title, 200, false)
		|| !isText(news.highlight, 200)
		|| !isText(news.description, 1000)
		|| !Array.isArray(news.items)
		|| news.items.length > 50) return false;
	const validNewsItems = news.items.every((item) => (
		hasOnlyKeys(item, ['id', 'title', 'summary', 'content', 'cover_image_url', 'category', 'published_at'])
		&& isText(item.id, 80, false)
		&& isText(item.title, 200, false)
		&& isText(item.summary, 300)
		&& isText(item.content, 20000)
		&& isImageUrl(item.cover_image_url)
		&& isText(item.category, 50)
		&& isText(item.published_at, 40)
		&& (!item.published_at || Number.isFinite(Date.parse(item.published_at)))
	));
	if (!validNewsItems || !hasUniqueIds(news.items)) return false;

	const roles = content.roles;
	if (!hasOnlyKeys(roles, ['eyebrow', 'title', 'highlight', 'description', 'cards'])
		|| !isText(roles.eyebrow, 200)
		|| !isText(roles.title, 200, false)
		|| !isText(roles.highlight, 200)
		|| !isText(roles.description, 1000)
		|| !Array.isArray(roles.cards)
		|| roles.cards.length > 12) return false;
	const validRoleCards = roles.cards.every((card) => (
		hasOnlyKeys(card, [
			'id', 'label', 'eyebrow', 'title', 'description', 'image_url', 'image_alt',
			'caption', 'subcaption', 'highlights', 'feature_cards',
		])
		&& isText(card.id, 80, false)
		&& isText(card.label, 100, false)
		&& isText(card.eyebrow, 120)
		&& isText(card.title, 200, false)
		&& isText(card.description, 1000)
		&& isImageUrl(card.image_url)
		&& isText(card.image_alt, 300)
		&& isText(card.caption, 200)
		&& isText(card.subcaption, 200)
		&& isTextEntries(card.highlights, 8)
		&& isTextEntries(card.feature_cards, 8)
	));
	if (!validRoleCards || !hasUniqueIds(roles.cards)) return false;

	const impact = content.impact;
	if (!hasOnlyKeys(impact, ['eyebrow', 'title', 'description', 'stats', 'cta'])
		|| !isText(impact.eyebrow, 200)
		|| !isText(impact.title, 300, false)
		|| !isText(impact.description, 1000)
		|| !Array.isArray(impact.stats)
		|| impact.stats.length > 12) return false;
	const validStats = impact.stats.every((stat) => (
		hasOnlyKeys(stat, ['id', 'value', 'suffix', 'label', 'description'])
		&& isText(stat.id, 80, false)
		&& Number.isFinite(stat.value)
		&& stat.value >= 0
		&& stat.value <= 1000000000
		&& isText(stat.suffix, 20)
		&& isText(stat.label, 100, false)
		&& isText(stat.description, 200)
	));
	if (!validStats || !hasUniqueIds(impact.stats)) return false;

	const cta = impact.cta;
	if (!hasOnlyKeys(cta, ['eyebrow', 'title', 'description', 'button_label'])
		|| !isText(cta.eyebrow, 120)
		|| !isText(cta.title, 300, false)
		|| !isText(cta.description, 1000)
		|| !isText(cta.button_label, 100, false)) return false;

	const footer = content.footer;
	return hasOnlyKeys(footer, [
		'logo_url', 'logo_alt', 'brand_label', 'tagline', 'login_link_label',
		'links', 'copyright', 'legal_note',
	])
		&& isImageUrl(footer.logo_url)
		&& isText(footer.logo_alt, 300)
		&& isText(footer.brand_label, 120, false)
		&& isText(footer.tagline, 500)
		&& isText(footer.login_link_label, 100, false)
		&& isLinkList(footer.links)
		&& isText(footer.copyright, 300)
		&& isText(footer.legal_note, 1000);
}

const contentRule = body('content')
	.isObject({ strict: true })
	.withMessage('Landing page content must be an object.')
	.bail()
	.custom((patch) => Object.keys(patch).length > 0
		&& isLandingPageContent(mergeLandingPageContent(defaultContent, patch)))
	.withMessage('Landing page content contains invalid fields or values.');

module.exports = {
	isLandingPageContent,
	mergeLandingPageContent,
	updateLandingPageValidation: [
		contentRule,
		checkExact([contentRule], { locations: ['body'] }),
	],
};
