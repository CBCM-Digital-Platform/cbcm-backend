'use strict';

// The practical-evaluation endpoint maps mentor ratings to a 1-5 point
// scale (EXCELLENT=5 ... POOR=1) and persists the derived score on
// assessment_checklist_items.score. The original check constraint only
// allowed 0-4, so EXCELLENT ratings were rejected by Postgres. Widen the
// range to 0-5; NULL remains allowed for unrated items.
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.removeConstraint('assessment_checklist_items', 'ck_assessment_checklist_items_score_range');
		await queryInterface.addConstraint('assessment_checklist_items', {
			fields: ['score'],
			type: 'check',
			name: 'ck_assessment_checklist_items_score_range',
			where: {
				[Sequelize.Op.or]: [
					{ score: null },
					{ [Sequelize.Op.and]: [{ score: { [Sequelize.Op.gte]: 0 } }, { score: { [Sequelize.Op.lte]: 5 } }] },
				],
			},
		});
	},

	async down(queryInterface, Sequelize) {
		await queryInterface.removeConstraint('assessment_checklist_items', 'ck_assessment_checklist_items_score_range');
		await queryInterface.addConstraint('assessment_checklist_items', {
			fields: ['score'],
			type: 'check',
			name: 'ck_assessment_checklist_items_score_range',
			where: {
				[Sequelize.Op.or]: [
					{ score: null },
					{ [Sequelize.Op.and]: [{ score: { [Sequelize.Op.gte]: 0 } }, { score: { [Sequelize.Op.lte]: 4 } }] },
				],
			},
		});
	},
};
