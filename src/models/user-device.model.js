module.exports = (sequelize, DataTypes) => sequelize.define('UserDevice', {
	id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
	user_id: { type: DataTypes.INTEGER, allowNull: false },
	fcm_token: { type: DataTypes.TEXT, allowNull: false },
	device_type: {
		type: DataTypes.STRING,
		allowNull: false,
		validate: { isIn: [['ANDROID', 'IOS']] },
	},
	created_at: { type: DataTypes.DATE, allowNull: false },
	updated_at: { type: DataTypes.DATE, allowNull: false },
}, {
	tableName: 'user_devices',
	timestamps: true,
	createdAt: 'created_at',
	updatedAt: 'updated_at',
	indexes: [
		{ name: 'uq_user_devices_fcm_token', unique: true, fields: ['fcm_token'] },
		{ name: 'idx_user_devices_user_id', fields: ['user_id'] },
	],
});
