'use strict';

const { Op, QueryTypes } = require('sequelize');

const INDEX_NAME = 'uq_resources_thematic_area_material';

module.exports = {
	async up(queryInterface) {
		const duplicates = await queryInterface.sequelize.query(`
			SELECT thematic_area_id, category, COUNT(*) AS total
			FROM resources
			WHERE module_id IS NULL
			  AND category IN ('PARTICIPANT_MANUAL', 'FACILITATOR_GUIDE')
			GROUP BY thematic_area_id, category
			HAVING COUNT(*) > 1
		`, { type: QueryTypes.SELECT });
		if (duplicates.length) {
			throw new Error(
				'Cannot enforce one current thematic-area manual or facilitator guide while duplicate module-independent resources exist. Resolve them before retrying.'
			);
		}

		const indexes = await queryInterface.showIndex('resources');
		if (indexes.some((index) => index.name === INDEX_NAME)) return;
		await queryInterface.addIndex('resources', ['thematic_area_id', 'category'], {
			unique: true,
			name: INDEX_NAME,
			where: {
				module_id: null,
				category: {
					[Op.in]: ['PARTICIPANT_MANUAL', 'FACILITATOR_GUIDE'],
				},
			},
		});
	},

	async down(queryInterface) {
		const indexes = await queryInterface.showIndex('resources');
		if (indexes.some((index) => index.name === INDEX_NAME)) {
			await queryInterface.removeIndex('resources', INDEX_NAME);
		}
	},
};
