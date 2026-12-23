'use strict';

// practical_threshold moves from the legacy 1-5 mentor-rating scale to a
// 0-100 percentage, matching pre_test_threshold / post_test_threshold and
// the percentage-based per-module practical results. Existing rules stored
// on the 1-5 scale are converted (3 -> 60, 4 -> 80, 5 -> 100) so their
// effective pass marks are preserved.
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.sequelize.query(
			'UPDATE assessment_passing_rules SET practical_threshold = practical_threshold * 20 WHERE practical_threshold <= 5'
		);
		await queryInterface.changeColumn('assessment_passing_rules', 'practical_threshold', {
			type: Sequelize.INTEGER,
			allowNull: false,
			defaultValue: 60,
		});
	},

	async down(queryInterface, Sequelize) {
		await queryInterface.sequelize.query(
			'UPDATE assessment_passing_rules SET practical_threshold = practical_threshold / 20 WHERE practical_threshold % 20 = 0'
		);
		await queryInterface.changeColumn('assessment_passing_rules', 'practical_threshold', {
			type: Sequelize.INTEGER,
			allowNull: false,
			defaultValue: 3,
		});
	},
};
