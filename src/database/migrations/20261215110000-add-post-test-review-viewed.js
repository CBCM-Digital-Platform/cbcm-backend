'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.addColumn('exam_submissions', 'post_test_reviewed_at', {
			type: Sequelize.DATE,
			allowNull: true,
		});
		await queryInterface.sequelize.query(
			`ALTER TABLE exam_submissions
			 ADD CONSTRAINT ck_exam_submissions_post_test_review_only
			 CHECK (post_test_reviewed_at IS NULL OR stage = 'POST_TEST')`,
		);
	},

	async down(queryInterface) {
		const [rows] = await queryInterface.sequelize.query(
			'SELECT COUNT(*) AS reviewed FROM exam_submissions WHERE post_test_reviewed_at IS NOT NULL',
		);
		if (Number(rows[0].reviewed) > 0) {
			throw new Error('POST_TEST review access has been consumed; rollback would erase one-time access history.');
		}

		await queryInterface.sequelize.query(
			'ALTER TABLE exam_submissions DROP CONSTRAINT ck_exam_submissions_post_test_review_only',
		);
		await queryInterface.removeColumn('exam_submissions', 'post_test_reviewed_at');
	},
};
