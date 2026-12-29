process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'reports-smoke-secret';

const assert = require('node:assert/strict');
const { sequelize, User, Facility, ThematicArea, MentorshipCycle, Assignment, Assessment, Certificate, ClinicalEncounter } = require('../src/models');
const tokenUtil = require('../src/utils/token.util');
const app = require('../src/app');
const request = require('supertest');

async function main() {
	await sequelize.sync();
	const facility = await Facility.create({ name: 'Smoke Facility', region: 'Addis', zone: 'Bole', woreda: 'W1' });
	const area = await ThematicArea.create({ code: 'SMK', name: 'Smoke Area' });
	const cycle = await MentorshipCycle.create({ name: 'Smoke Cycle', status: 'active', start_date: '2026-01-01', end_date: '2026-12-31' });
	const base = { status: 'active', must_change_password: false, password_changed_at: new Date(), password_hash: 'x' };
	const admin = await User.create({ ...base, full_name: 'Admin', email: 'admin@x.com', role: 'admin' });
	const fa = await User.create({ ...base, full_name: 'FA', email: 'fa@x.com', role: 'facility_admin', facility_id: facility.id });
	const mentor = await User.create({ ...base, full_name: 'Mentor', email: 'm@x.com', role: 'mentor', facility_id: facility.id });
	const mentee = await User.create({ ...base, full_name: 'Mentee', email: 'me@x.com', role: 'mentee', facility_id: facility.id, thematic_area_id: area.id });
	await Assignment.create({ mentor_id: mentor.id, mentee_id: mentee.id, facility_id: facility.id, cycle_id: cycle.id, thematic_area_id: area.id, status: 'assigned', assigned_at: new Date('2026-02-01') });
	await Assessment.create({ mentee_id: mentee.id, mentor_id: mentor.id, facility_id: facility.id, cycle_id: cycle.id, thematic_area_id: area.id, status: 'reviewed', theory_score: 80, theory_passed: true, pre_test_score: 50, pre_test_passed: false, pre_test_synced_at: new Date('2026-02-10'), post_test_score: 85, post_test_passed: true, post_test_synced_at: new Date('2026-03-01'), practical_score: 90, practical_passed: true, practical_assessed_at: new Date('2026-03-10'), aggregate_score: 87, finalized_at: new Date('2026-03-15') });
	await Certificate.create({ mentee_id: mentee.id, cycle_id: cycle.id, thematic_area_id: area.id, mentee_name_snapshot: 'Mentee', status: 'issued', issued_at: new Date('2026-03-20') });
	await ClinicalEncounter.create({ assignment_id: 1, mentor_id: mentor.id, mentee_id: mentee.id, facility_id: facility.id, mode: 'in_person', status: 'completed', scheduled_at: new Date('2026-02-15') });

	const adminToken = tokenUtil.generateAccessToken(admin);
	const faToken = tokenUtil.generateAccessToken(fa);

	const adminEndpoints = [
		'/api/v1/reports/admin/outcome-summary',
		'/api/v1/reports/admin/learning-outcomes',
		'/api/v1/reports/admin/trends',
		'/api/v1/reports/admin/theory-vs-practical',
		'/api/v1/reports/admin/funnel',
		'/api/v1/reports/admin/assessment-failures',
		'/api/v1/reports/admin/osce-failures',
		'/api/v1/reports/admin/facility-comparison',
		'/api/v1/reports/admin/certification-ledger',
	];
	for (const url of adminEndpoints) {
		const res = await request(app).get(url).set('Authorization', `Bearer ${adminToken}`);
		assert.strictEqual(res.status, 200, `${url} -> ${res.status} ${JSON.stringify(res.body)}`);
		console.log('OK', url, JSON.stringify(res.body.data).slice(0, 160));
	}
	const csv = await request(app).get('/api/v1/reports/admin/export?type=certification_ledger').set('Authorization', `Bearer ${adminToken}`);
	assert.strictEqual(csv.status, 200);
	assert.match(csv.headers['content-type'], /text\/csv/);
	console.log('OK admin export csv');

	const facilityEndpoints = [
		'/api/v1/reports/facility/outcome-summary',
		'/api/v1/reports/facility/lift-trends',
		'/api/v1/reports/facility/trends',
		'/api/v1/reports/facility/funnel',
		'/api/v1/reports/facility/session-attendance',
		'/api/v1/reports/facility/session-attendance-log',
		'/api/v1/reports/facility/mentor-performance',
		'/api/v1/reports/facility/completion-ledger',
		'/api/v1/reports/facility/department-rollup',
	];
	for (const url of facilityEndpoints) {
		const res = await request(app).get(url).set('Authorization', `Bearer ${faToken}`);
		assert.strictEqual(res.status, 200, `${url} -> ${res.status} ${JSON.stringify(res.body)}`);
		console.log('OK', url, JSON.stringify(res.body.data).slice(0, 160));
	}
	const fcsv = await request(app).get('/api/v1/reports/facility/export?type=completion_ledger').set('Authorization', `Bearer ${faToken}`);
	assert.strictEqual(fcsv.status, 200);
	console.log('OK facility export csv');

	// facility_admin must not access admin endpoints
	const denied = await request(app).get('/api/v1/reports/admin/outcome-summary').set('Authorization', `Bearer ${faToken}`);
	assert.strictEqual(denied.status, 403);
	console.log('OK facility_admin denied on admin endpoint');

	await sequelize.close();
	console.log('ALL REPORTS SMOKE TESTS PASSED');
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
