'use strict';

const { Op, QueryTypes } = require('sequelize');

const INDEX_NAME = 'uq_resources_thematic_area_material';

module.exports = {
	async up(queryInterface) {
		const sequelize = queryInterface.sequelize;
		const duplicates = await sequelize.query(`
			SELECT thematic_area_id, category
			FROM resources
			WHERE module_id IS NULL
			  AND thematic_area_id IS NOT NULL
			  AND category IN ('PARTICIPANT_MANUAL', 'FACILITATOR_GUIDE')
			GROUP BY thematic_area_id, category
			HAVING COUNT(*) > 1
		`, { type: QueryTypes.SELECT });

		for (const group of duplicates) {
			const rows = await sequelize.query(`
				SELECT id
				FROM resources
				WHERE thematic_area_id = :thematicAreaId
				  AND category = :category
				  AND module_id IS NULL
				ORDER BY id
			`, {
				replacements: { thematicAreaId: group.thematic_area_id, category: group.category },
				type: QueryTypes.SELECT,
			});
			const removeIds = rows.slice(0, -1).map((row) => row.id);
			if (!removeIds.length) continue;

			const replacements = { ids: removeIds };
			await sequelize.query(
				'DELETE FROM resource_assignments WHERE resource_id IN (:ids)',
				{ replacements }
			);
			await sequelize.query(
				'DELETE FROM resource_views WHERE resource_id IN (:ids)',
				{ replacements }
			);
			await sequelize.query(
				'DELETE FROM starred_resources WHERE resource_id IN (:ids)',
				{ replacements }
			);
			await sequelize.query(
				'DELETE FROM legacy_facility_resource_grants_archive WHERE resource_id IN (:ids)',
				{ replacements }
			);
			await sequelize.query(
				'DELETE FROM legacy_mentor_resource_grants_archive WHERE resource_id IN (:ids)',
				{ replacements }
			);
			await sequelize.query(
				'DELETE FROM resources WHERE id IN (:ids)',
				{ replacements }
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
