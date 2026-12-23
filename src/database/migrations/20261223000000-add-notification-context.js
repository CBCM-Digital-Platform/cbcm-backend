const CONTEXT_COLUMNS = [
	'mentee_id',
	'assignment_id',
	'thematic_area_id',
	'cycle_id',
];

module.exports = {
	up: async (queryInterface, Sequelize) => {
		const table = await queryInterface.describeTable('notifications');
		for (const column of CONTEXT_COLUMNS) {
			if (!Object.prototype.hasOwnProperty.call(table, column)) {
				await queryInterface.addColumn('notifications', column, {
					type: Sequelize.INTEGER,
					allowNull: true,
				});
			}
		}
	},

	down: async (queryInterface) => {
		const table = await queryInterface.describeTable('notifications');
		for (const column of CONTEXT_COLUMNS) {
			if (Object.prototype.hasOwnProperty.call(table, column)) {
				await queryInterface.removeColumn('notifications', column);
			}
		}
	},
};
