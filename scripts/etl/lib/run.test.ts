import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	differingFiles,
	fyName,
	fyStart,
	overdue,
	prepFiscalYear,
	prunePlan,
	type DatasetRow,
	type RunRow
} from '../run.ts';
import { loadYear } from '../years/index.ts';

const now = new Date('2026-12-15T14:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
let id = 0;
const run = (
	outcome: string,
	out: string | null,
	days: number,
	pit = 'enacted',
	inputs = out && 'i' + out
): RunRow => ({
	id: ++id,
	started_at: daysAgo(days),
	fiscal_year: '2026-27',
	point_in_time: pit,
	outcome,
	inputs_hash: inputs,
	output_hash: out
});

test('prunePlan keeps live, 3 previous published, young staged, last 48 h; deletes the rest', () => {
	const runs = [
		run('published', 'v1', 100),
		run('published', 'v2', 90),
		run('published', 'v3', 80),
		run('published', 'v4', 70),
		run('published', 'v5', 60), // live
		run('staged', 's1', 70, 'may-revision'), // old staged
		run('staged', 's2', 10, 'may-revision'), // young staged
		run('failed', 'f1', 30), // orphan of a failed upload
		run('failed', 'f2', 1), // recent: keep for debugging
		run('noop', null, 5, 'enacted', 'iv5'),
		run('pruned', 'v0', 3),
		run('published', 'v0', 200)
	];
	const datasets: DatasetRow[] = [
		{
			fiscal_year: '2026-27',
			point_in_time: 'enacted',
			status: 'live',
			version_hash: 'v5',
			publication: 'Enacted'
		}
	];
	const plan = prunePlan(runs, datasets, now);
	assert.deepEqual(plan.deleteOutputs, [
		'2026-27/enacted/f1',
		'2026-27/enacted/v1',
		'2026-27/may-revision/s1'
	]);
	assert.deepEqual(plan.deleteInputs, [
		'2026-27/enacted/if1',
		'2026-27/enacted/iv1',
		'2026-27/may-revision/is1'
	]);
	assert.equal(plan.unsafe, undefined);
});

test('prunePlan refuses to delete more than half of the versions', () => {
	const runs = [run('failed', 'a', 30), run('failed', 'b', 30), run('published', 'c', 30)];
	const datasets: DatasetRow[] = [
		{
			fiscal_year: '2026-27',
			point_in_time: 'enacted',
			status: 'live',
			version_hash: 'c',
			publication: 'Enacted'
		}
	];
	assert.match(prunePlan(runs, datasets, now).unsafe!, /> 50%/);
});

test('fiscal years start July 1', () => {
	assert.equal(fyName(fyStart(new Date('2026-12-15T00:00:00Z'))), '2026-27');
	assert.equal(fyName(fyStart(new Date('2027-06-30T00:00:00Z'))), '2026-27');
	assert.equal(fyName(fyStart(new Date('2027-07-01T00:00:00Z'))), '2027-28');
	assert.equal(fyName(1999), '1999-00');
});

test('overdue and prep alerts', () => {
	const all = new Set(['2026-27/governors-budget', '2026-27/may-revision', '2026-27/enacted']);
	assert.deepEqual(overdue(now, all), []);
	assert.deepEqual(overdue(now, new Set()), [
		'2026-27/governors-budget',
		'2026-27/may-revision',
		'2026-27/enacted'
	]);
	assert.deepEqual(overdue(new Date('2027-01-18T00:00:00Z'), all), ['2027-28/governors-budget']);
	assert.equal(prepFiscalYear(now, all), '2027-28');
	assert.equal(prepFiscalYear(now, new Set(['2027-28/governors-budget'])), null);
	assert.equal(prepFiscalYear(new Date('2026-11-30T00:00:00Z'), all), null);
});

test('publishStatus: review first-of-year, explicit stage, and new datasets that do not tie', async () => {
	const { publishStatus } = await import('../run.ts');
	const base = { fiscalYearLive: true, datasetLive: true, differs: 0 };
	assert.equal(publishStatus(base), 'live');
	assert.equal(publishStatus({ ...base, stage: true }), 'staged');
	assert.equal(publishStatus({ ...base, fiscalYearLive: false, datasetLive: false }), 'staged');
	assert.equal(publishStatus({ ...base, datasetLive: false, differs: 2 }), 'staged');
	assert.equal(publishStatus({ ...base, datasetLive: false }), 'live');
	// an existing dataset is guarded by the regression gate instead
	assert.equal(publishStatus({ ...base, differs: 2 }), 'live');
});

test('isListed: only years and publications ebudget links to count as published', async () => {
	const { isListed } = await import('../run.ts');
	const links = [
		{
			budgetYear: '2026-27',
			detail_p: '/budget/p/2026-27/BudgetDetail',
			summary_e: '/x',
			detail_e: null
		},
		{ budgetYear: '2025-26', detail_m: null, summary_m: null }
	];
	assert.equal(isListed(links, '2026-27', 'governors-budget'), true);
	assert.equal(isListed(links, '2026-27', 'enacted'), true); // summary alone is enough
	assert.equal(isListed(links, '2025-26', 'may-revision'), false);
	assert.equal(isListed(links, '2027-28', 'governors-budget'), false); // year not listed yet
	assert.equal(isListed([], '2026-27', 'enacted'), false); // ebudget unreachable
});

test('loadYear: a year file loads, a year without one is null', async () => {
	assert.ok((await loadYear('2026-27'))?.chartTranscriptions.enacted);
	assert.equal(await loadYear('1999-00'), null);
});

test('differingFiles: changed, added and removed files, sorted', () => {
	const t = (o: Record<string, string>) =>
		new Map(Object.entries(o).map(([k, sha]) => [k, { sha }]));
	assert.deepEqual(
		differingFiles(
			t({ 'meta.json': 'a', 'b.json': 'x', 'gone.json': 'g' }),
			t({ 'meta.json': 'a', 'b.json': 'y', 'new.json': 'n' })
		),
		['b.json', 'gone.json', 'new.json']
	);
});
