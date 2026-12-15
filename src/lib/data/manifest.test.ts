import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toManifest } from './manifest.ts';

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
