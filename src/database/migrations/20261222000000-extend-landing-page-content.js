'use strict';

const defaults = require('../../constants/landing-page-defaults');

function mergeMissing(defaultValue, savedValue) {
	if (savedValue !== undefined && (!defaultValue || typeof defaultValue !== 'object')) {
		return savedValue;
	}
	if (Array.isArray(defaultValue)) {
		return savedValue === undefined ? defaultValue : savedValue;
	}
	if (defaultValue && typeof defaultValue === 'object') {
		if (savedValue !== undefined && (!savedValue || typeof savedValue !== 'object' || Array.isArray(savedValue))) {
			return savedValue;
		}
		const saved = savedValue && typeof savedValue === 'object' && !Array.isArray(savedValue)
			? savedValue
			: {};
		const merged = { ...saved };
		for (const [key, value] of Object.entries(defaultValue)) {
			merged[key] = mergeMissing(value, saved[key]);
		}
		return merged;
	}
	return defaultValue;
}

module.exports = {
	async up(queryInterface) {
		const [rows] = await queryInterface.sequelize.query(
			'SELECT id, content FROM landing_page_contents WHERE id = 1'
		);
		if (!rows.length) {
			await queryInterface.bulkInsert('landing_page_contents', [{
				id: 1,
				content: JSON.stringify(defaults),
				updated_by: null,
				created_at: new Date(),
				updated_at: new Date(),
			}]);
			return;
		}

		const savedContent = typeof rows[0].content === 'string'
			? JSON.parse(rows[0].content)
			: rows[0].content;
		const content = mergeMissing(defaults, savedContent);
		await queryInterface.bulkUpdate('landing_page_contents', { content: JSON.stringify(content) }, { id: 1 });
	},

	async down() {},
};
