const { News } = require('../models');
const { Op } = require('sequelize');
const defaultContent = require('../constants/landing-page-defaults');

function getOrCreateContent() {
	return News.findOrCreate({
		where: { slug: '__landing_page_content__', record_type: 'landing_page' },
		defaults: {
			title: 'Landing page configuration',
			slug: '__landing_page_content__',
			status: 'archived',
			author_id: null,
			record_type: 'landing_page',
			landing_page_content: defaultContent,
		},
	}).then(([record]) => record);
}

function saveContent(record, values, transaction) {
	return record.update(values, { transaction });
}

function listPublishedNewsForLandingPage(now = new Date()) {
	return News.findAll({
		where: {
			record_type: 'article',
			status: 'published',
			published_at: { [Op.lte]: now },
		},
		order: [['published_at', 'DESC'], ['id', 'DESC']],
		limit: 50,
	});
}

module.exports = { getOrCreateContent, listPublishedNewsForLandingPage, saveContent };
