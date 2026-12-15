import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toManifest, withRevenueStatement } from './manifest.ts';

test('default is the newest fiscal year, then the latest publication in it', () => {
	const row = (fy: string, pit: string) => ({
		fiscal_year: fy,
		point_in_time: pit,
		publication: pit
	});
	const m = toManifest([
		row('2026-27', 'enacted'),
		row('2027-28', 'governors-budget'),
		row('2027-28', 'may-revision'),
		row('2025-26', 'enacted')
	]);
	assert.equal(m.defaultYear, '2027-28');
	assert.equal(m.defaultPointInTime, 'may-revision');
	assert.equal(m.datasets[0].path, '2026-27/enacted');
});

test('updatedAt comes from the row when D1 has it', () => {
	const m = toManifest([
		{
			fiscal_year: '2026-27',
			point_in_time: 'enacted',
			publication: 'Enacted',
			updated_at: '2026-12-15T14:03:00Z'
		},
		{ fiscal_year: '2025-26', point_in_time: 'enacted', publication: 'Enacted' }
	]);
	assert.equal(m.datasets[0].updatedAt, '2026-12-15T14:03:00Z');
	assert.equal('updatedAt' in m.datasets[1], false);
});

test('revenue links: same fiscal year, never the May Revision, in publication order', () => {
	const row = (fy: string, pit: string) => ({
		fiscal_year: fy,
		point_in_time: pit,
		publication: pit
	});
	const m = toManifest([
		row('2026-27', 'enacted'),
		row('2026-27', 'may-revision'),
		row('2025-26', 'governors-budget'),
		row('2026-27', 'governors-budget')
	]);
	assert.deepEqual(
		withRevenueStatement(m, '2026-27').map((d) => d.pointInTime),
		['governors-budget', 'enacted']
	);
	assert.deepEqual(withRevenueStatement(m, '2027-28'), []);
});
