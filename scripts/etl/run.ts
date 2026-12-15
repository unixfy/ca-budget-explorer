/**
 * Data pipeline: build datasets with the ETL steps, publish them to R2 + D1, and look after them.
 *
 *   node scripts/etl/run.ts <command> [--local | --remote (default)] [options]
 *
 *   build    --fiscal-year Y --point-in-time P [--force] [--stage]
 *   promote  --fiscal-year Y --point-in-time P [--version HASH]   staged -> live, or roll back to HASH
 *   probe    [--all]                       list datasets to build (newly published, + live ones on Sundays)
 *   scheduled [--all]                      probe, build each, prune on Sundays, housekeeping, alerts
 *   prune    [--dry-run]                   delete old versions from R2 (see prunePlan)
 *   pull     [--staged Y/P]                download live datasets (or one staged) into static/data/
 *   replay   [--fiscal-year Y --point-in-time P]   rebuild live datasets offline from their raw
 *                                          snapshots; fail unless the output hash is unchanged
 *
 * R2 layout: data/{fy}/{pit}/{outputHash}/{relpath} (+ _files.json listing the relpaths) and
 * raw/{fy}/{pit}/{inputsHash}.tar.gz. D1 tables: migrations/0001_init.sql. The datasets row is
 * written last, so readers only ever see fully uploaded versions.
 */
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import {
	EBUDGET_ORIGIN,
	POINTS_IN_TIME,
	mapLimit,
	toEbudgetCode,
	type PointInTime
} from './lib/ebudget.ts';
import { FormatDriftError } from './lib/format-drift.ts';
import { sql, store, type Store } from './lib/store.ts';
import { toManifest } from '../../src/lib/data/manifest.ts';

// Each step's download flags: patch-meta downloads nothing; sources-catalog only reads the raw cache.
const STEPS: [step: string, raw: boolean, refresh: boolean][] = [
	['expenditures', true, true],
	['revenues', true, true],
	['patch-meta', false, false],
	['bytype', true, true],
	['reconciliation', true, true],
	['sources-catalog', true, false]
];
const WORK = '.pipeline';
const RAW = path.join(WORK, 'raw');
const DAY = 86_400_000;

export interface RunRow {
	id: number;
	started_at: string;
	fiscal_year: string | null;
	point_in_time: string | null;
	outcome: string;
	inputs_hash: string | null;
	output_hash: string | null;
	checks_pass?: number | null;
}
export interface DatasetRow {
	fiscal_year: string;
	point_in_time: string;
	status: 'live' | 'staged';
	version_hash: string;
	publication: string;
	updated_at?: string;
}

// ───────────────────────────── pure helpers (tested) ─────────────────────────────

/** "2026-27" for the fiscal year starting July 1 of `startYear`. */
export const fyName = (startYear: number) =>
	`${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
/** Start year of the fiscal year containing `d` (FY starts July 1). */
export const fyStart = (d: Date) => d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0);

/**
 * What prune may delete. Per dataset, keep: whatever a datasets row points at (live/staged),
 * the 3 most recent previous published versions, staged builds younger than 60 days, and
 * anything from a run in the last 48 h; plus the raw snapshots of every kept version.
 * Everything else seen in `runs` (and not already pruned) is deleted. Ids are "fy/pit/hash".
 */
export function prunePlan(runs: RunRow[], datasets: DatasetRow[], now: Date) {
	const id = (fy: string | null, pit: string | null, h: string) => `${fy}/${pit}/${h}`;
	const builds = runs.filter((r) => r.fiscal_year && r.point_in_time && r.outcome !== 'pruned');
	const pruned = runs.filter((r) => r.outcome === 'pruned');
	const prunedOut = new Set(
		pruned
			.filter((r) => r.output_hash)
			.map((r) => id(r.fiscal_year, r.point_in_time, r.output_hash!))
	);
	const prunedIn = new Set(
		pruned
			.filter((r) => r.inputs_hash)
			.map((r) => id(r.fiscal_year, r.point_in_time, r.inputs_hash!))
	);

	const live = new Set(
		datasets
			.filter((d) => d.status === 'live')
			.map((d) => id(d.fiscal_year, d.point_in_time, d.version_hash))
	);
	const keepOut = new Set(datasets.map((d) => id(d.fiscal_year, d.point_in_time, d.version_hash)));
	const keepIn = new Set<string>();
	const recent = [...builds].sort(
		(a, b) => b.started_at.localeCompare(a.started_at) || b.id - a.id
	);
	const previous = new Map<string, Set<string>>(); // dataset -> up to 3 previous published ids
	for (const r of recent) {
		const age = now.getTime() - Date.parse(r.started_at);
		if (age < 2 * DAY) {
			if (r.output_hash) keepOut.add(id(r.fiscal_year, r.point_in_time, r.output_hash));
			if (r.inputs_hash) keepIn.add(id(r.fiscal_year, r.point_in_time, r.inputs_hash));
		}
		if (!r.output_hash) continue;
		const o = id(r.fiscal_year, r.point_in_time, r.output_hash);
		if (r.outcome === 'staged' && age < 60 * DAY) keepOut.add(o);
		if ((r.outcome === 'published' || r.outcome === 'promoted') && !live.has(o)) {
			const ds = `${r.fiscal_year}/${r.point_in_time}`;
			const prev = previous.get(ds) ?? previous.set(ds, new Set()).get(ds)!;
			if (prev.size < 3) prev.add(o);
		}
	}
	for (const prev of previous.values()) for (const o of prev) keepOut.add(o);
	const liveIn = new Set<string>();
	for (const r of builds)
		if (r.output_hash && r.inputs_hash) {
			const o = id(r.fiscal_year, r.point_in_time, r.output_hash);
			const i = id(r.fiscal_year, r.point_in_time, r.inputs_hash);
			if (keepOut.has(o)) keepIn.add(i);
			if (live.has(o)) liveIn.add(i);
		}

	const knownOut = new Set(
		builds
			.filter((r) => r.output_hash)
			.map((r) => id(r.fiscal_year, r.point_in_time, r.output_hash!))
	);
	const knownIn = new Set(
		builds
			.filter((r) => r.inputs_hash)
			.map((r) => id(r.fiscal_year, r.point_in_time, r.inputs_hash!))
	);
	const deleteOutputs = [...knownOut].filter((o) => !keepOut.has(o) && !prunedOut.has(o)).sort();
	const deleteInputs = [...knownIn].filter((i) => !keepIn.has(i) && !prunedIn.has(i)).sort();
	const live_ = deleteOutputs
		.filter((o) => live.has(o))
		.concat(deleteInputs.filter((i) => liveIn.has(i)));
	const versions = [...knownOut].filter((o) => !prunedOut.has(o)).length;
	const unsafe = live_.length
		? `plan touches live: ${live_.join(', ')}`
		: deleteOutputs.length > versions / 2
			? `plan deletes ${deleteOutputs.length} of ${versions} versions (> 50%)`
			: undefined;
	return { deleteOutputs, deleteInputs, unsafe };
}

/**
 * Where a finished build goes. A person reviews it (staged) when asked to, when it is the first
 * dataset of its fiscal year, or when it is a new dataset with checks that don't tie: a publication
 * still being uploaded to ebudget shows up as missing files that make totals differ.
 */
export function publishStatus(o: {
	stage?: boolean;
	fiscalYearLive: boolean;
	datasetLive: boolean;
	differs: number;
}): 'live' | 'staged' {
	if (o.stage || !o.fiscalYearLive) return 'staged';
	return !o.datasetLive && o.differs > 0 ? 'staged' : 'live';
}

export type EbudgetLink = Record<string, string | null>;
/** Published = ebudget's list of budgets links to this year's publication (detail or summary). */
export const isListed = (links: EbudgetLink[], fy: string, pit: PointInTime) => {
	const l = links.find((x) => x.budgetYear === fy);
	const code = toEbudgetCode(pit);
	return !!(l?.[`detail_${code}`] || l?.[`summary_${code}`]);
};

/** Publication deadlines (+7 days grace) in the past year whose dataset is still missing. */
export function overdue(now: Date, have: Set<string>): string[] {
	const out: string[] = [];
	for (const y of [now.getUTCFullYear() - 1, now.getUTCFullYear()])
		for (const [pit, month, day] of [
			['governors-budget', 0, 10],
			['may-revision', 4, 14],
			['enacted', 6, 1]
		] as const) {
			const late = now.getTime() - (Date.UTC(y, month, day) + 7 * DAY);
			if (late > 0 && late < 365 * DAY && !have.has(`${fyName(y)}/${pit}`))
				out.push(`${fyName(y)}/${pit}`);
		}
	return out;
}

/** Dec 1 until next FY's Governor's Budget lands: the fiscal year to prepare for, else null. */
export function prepFiscalYear(now: Date, have: Set<string>): string | null {
	const next = fyName(fyStart(now) + 1);
	const season = now.getUTCMonth() === 11 || now.getUTCMonth() < 6;
	return season && !have.has(`${next}/governors-budget`) ? next : null;
}

/** Relpaths whose content differs between two trees (or that only one has), sorted. */
export function differingFiles(a: Map<string, { sha: string }>, b: Map<string, { sha: string }>) {
	return [...new Set([...a.keys(), ...b.keys()])]
		.sort()
		.filter((f) => a.get(f)?.sha !== b.get(f)?.sha);
}

// ───────────────────────────── files & hashes ─────────────────────────────

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Sorted relpaths -> {sha, bytes} of every file under `dir`, plus one hash over all of them. */
function tree(dir: string, filter: (rel: string) => boolean = () => true) {
	const files = new Map<string, { sha: string; bytes: number }>();
	if (fs.existsSync(dir))
		for (const rel of (fs.readdirSync(dir, { recursive: true }) as string[]).sort()) {
			const full = path.join(dir, rel);
			if (!filter(rel) || !fs.statSync(full).isFile()) continue;
			const buf = fs.readFileSync(full);
			files.set(rel.split(path.sep).join('/'), { sha: sha256(buf), bytes: buf.length });
		}
	const hash = sha256([...files].map(([rel, f]) => `${rel}\0${f.sha}\n`).join(''));
	return { files, hash };
}

const tmpFile = (name: string) => (fs.mkdirSync(WORK, { recursive: true }), path.join(WORK, name));

/** Everything that decides the output besides the raw downloads. */
function codeHash() {
	const ts = (rel: string) => rel.endsWith('.ts');
	return sha256(
		tree('scripts/etl', ts).hash +
			tree('src/lib/data', ts).hash +
			sha256(fs.readFileSync('package-lock.json'))
	);
}

/** Run every step; without `refresh` they may only read the raw cache (ETL_OFFLINE). */
function runSteps(fy: string, pit: string, out: string, refresh: boolean) {
	const driftFile = path.resolve(tmpFile('format-drift.txt'));
	for (const [step, raw, fetches] of STEPS) {
		console.log(`\n── ${step} ${fy}/${pit}${refresh ? ' (refresh)' : ''} → ${out}`);
		fs.rmSync(driftFile, { force: true });
		try {
			execFileSync(
				process.execPath,
				[
					`scripts/etl/${step}.ts`,
					'--fiscal-year',
					fy,
					'--point-in-time',
					pit,
					'--out',
					out,
					...(raw ? ['--raw', RAW] : []),
					...(refresh && fetches ? ['--refresh'] : [])
				],
				{
					stdio: 'inherit',
					env: {
						...process.env,
						FORMAT_DRIFT_FILE: driftFile,
						...(refresh ? {} : { ETL_OFFLINE: '1' })
					}
				}
			);
		} catch (e) {
			if (!fs.existsSync(driftFile)) throw e;
			throw new FormatDriftError(`format drift in ${step}: ${fs.readFileSync(driftFile, 'utf8')}`);
		}
	}
}

// ───────────────────────────── run bookkeeping ─────────────────────────────

const env = process.env;
const TRIGGER = env.GITHUB_EVENT_NAME ?? 'manual';
const LOG_URL = env.GITHUB_RUN_ID
	? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
	: null;
const now = () => new Date().toISOString();

async function startRun(
	s: Store,
	fy: string | null,
	pit: string | null,
	outcome: string,
	more: { inputs?: string; output?: string } = {}
) {
	const [row] = await s.d1<{
		id: number;
	}>(sql`INSERT INTO runs (started_at, finished_at, trigger, git_sha, log_url, fiscal_year, point_in_time, outcome, inputs_hash, output_hash)
		VALUES (${now()}, ${outcome === 'uploading' ? null : now()}, ${TRIGGER}, ${env.GITHUB_SHA ?? null}, ${LOG_URL}, ${fy}, ${pit}, ${outcome}, ${more.inputs ?? null}, ${more.output ?? null}) RETURNING id`);
	return row.id;
}

const upsertDataset = (
	fy: string,
	pit: string,
	status: string,
	hash: string,
	publication: string
) =>
	sql`INSERT INTO datasets (fiscal_year, point_in_time, status, version_hash, publication, updated_at) VALUES (${fy}, ${pit}, ${status}, ${hash}, ${publication}, ${now()})
		ON CONFLICT (fiscal_year, point_in_time, status) DO UPDATE SET version_hash = excluded.version_hash, publication = excluded.publication,
			-- "last updated" on the site: when the served data last changed, not when it was last rebuilt
			updated_at = CASE WHEN datasets.version_hash = excluded.version_hash THEN datasets.updated_at ELSE excluded.updated_at END`;

// ───────────────────────────── commands ─────────────────────────────

async function build(
	s: Store,
	fy: string,
	pit: string,
	opts: { force?: boolean; stage?: boolean }
) {
	const id = await startRun(s, fy, pit, 'uploading');
	try {
		const out1 = path.join(WORK, 'out1'),
			out2 = path.join(WORK, 'out2');
		for (const d of [RAW, out1, out2]) fs.rmSync(d, { recursive: true, force: true });
		runSteps(fy, pit, out1, true);

		const raw = tree(RAW);
		const inputsHash = sha256(raw.hash + codeHash()).slice(0, 16);
		await s.d1(sql`UPDATE runs SET inputs_hash = ${inputsHash} WHERE id = ${id}`);
		const [last] = await s.d1<{ inputs_hash: string }>(sql`SELECT inputs_hash FROM runs
			WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND outcome IN ('published', 'staged') ORDER BY id DESC LIMIT 1`);
		if (!opts.force && last?.inputs_hash === inputsHash) {
			console.log(`${fy}/${pit}: inputs ${inputsHash} unchanged since the last build — noop`);
			await s.d1(sql`UPDATE runs SET outcome = 'noop', finished_at = ${now()} WHERE id = ${id}`);
			return 'noop';
		}

		// determinism gate: rebuild offline from the same raw cache, outputs must be byte-identical
		runSteps(fy, pit, out2, false);
		const a = tree(path.join(out1, fy, pit)),
			b = tree(path.join(out2, fy, pit));
		if (a.hash !== b.hash) {
			const [first] = differingFiles(a.files, b.files);
			throw new Error(
				`output is not deterministic: ${first} differs between two runs on the same inputs`
			);
		}
		const outputHash = a.hash.slice(0, 16);

		// regression gate: no fewer passing reconciliation checks than the live version
		const recon = JSON.parse(
			fs.readFileSync(path.join(out1, fy, pit, 'reconciliation.json'), 'utf8')
		) as { checks: { status: string }[] };
		const pass = recon.checks.filter((c) => c.status !== 'differs').length;
		const [prev] = await s.d1<{
			checks_pass: number;
		}>(sql`SELECT r.checks_pass FROM datasets d JOIN runs r
			ON r.fiscal_year = d.fiscal_year AND r.point_in_time = d.point_in_time AND r.output_hash = d.version_hash
			WHERE d.fiscal_year = ${fy} AND d.point_in_time = ${pit} AND d.status = 'live' AND r.outcome IN ('published', 'staged') ORDER BY r.id DESC LIMIT 1`);
		console.log(
			`reconciliation: ${pass}/${recon.checks.length} checks pass (live version: ${prev?.checks_pass ?? 'none'})`
		);
		await s.d1(
			sql`UPDATE runs SET output_hash = ${outputHash}, checks_pass = ${pass}, checks_total = ${recon.checks.length} WHERE id = ${id}`
		);
		if (prev && pass < prev.checks_pass)
			throw new Error(
				`reconciliation regressed: ${pass} checks pass, live version had ${prev.checks_pass}`
			);

		// upload: file list first (prune needs it to find partial uploads), then files, then raw
		const base = `data/${fy}/${pit}/${outputHash}`;
		const list = tmpFile('_files.json');
		fs.writeFileSync(list, JSON.stringify([...a.files.keys()]));
		await s.r2Put(`${base}/_files.json`, list, 'application/json');
		let done = 0;
		await mapLimit([...a.files.keys()], s.parallel, async (rel) => {
			await s.r2Put(`${base}/${rel}`, path.join(out1, fy, pit, rel), 'application/json');
			if (++done % 50 === 0) console.log(`  uploaded ${done}/${a.files.size}`);
		});
		const tarball = tmpFile('raw.tar.gz');
		execFileSync('tar', ['-czf', tarball, '-C', RAW, '.']);
		await s.r2Put(`raw/${fy}/${pit}/${inputsHash}.tar.gz`, tarball, 'application/gzip');
		const values = [...raw.files].map(
			([rel, f]) => sql`(${inputsHash}, ${rel}, ${f.sha}, ${f.bytes})`
		);
		for (let i = 0; i < values.length;) {
			let chunk =
				'INSERT OR IGNORE INTO raw_files (inputs_hash, path, sha256, bytes) VALUES ' + values[i++];
			while (i < values.length && chunk.length + values[i].length < 90_000)
				chunk += ',' + values[i++]; // D1: 100 KB per statement
			await s.d1(chunk);
		}

		// pointer switch, last. A new fiscal year's first dataset waits for human review.
		const publication = (
			JSON.parse(fs.readFileSync(path.join(out1, fy, pit, 'meta.json'), 'utf8')) as {
				publication: string;
			}
		).publication;
		const live = await s.d1<{ point_in_time: string }>(
			sql`SELECT point_in_time FROM datasets WHERE fiscal_year = ${fy} AND status = 'live'`
		);
		const differs = recon.checks.length - pass;
		// without its year file a year builds but lacks the hand-entered inputs: a person adds them
		const noYearFile = !fs.existsSync(`scripts/etl/years/${fy}.ts`);
		if (noYearFile) console.log(`${fy}/${pit}: no scripts/etl/years/${fy}.ts — staging for review`);
		const status = publishStatus({
			stage: opts.stage || noYearFile,
			fiscalYearLive: live.length > 0,
			datasetLive: live.some((r) => r.point_in_time === pit),
			differs
		});
		await s.d1(
			upsertDataset(fy, pit, status, outputHash, publication) +
				(status === 'live'
					? sql`; DELETE FROM datasets WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND status = 'staged'`
					: '')
		);
		const outcome = status === 'live' ? 'published' : 'staged';
		await s.d1(sql`UPDATE runs SET outcome = ${outcome}, finished_at = ${now()} WHERE id = ${id}`);
		console.log(
			`${fy}/${pit}: ${outcome} ${outputHash} (${a.files.size} files, inputs ${inputsHash})`
		);
		if (status === 'staged')
			await ensureIssue(
				'pipeline:staged-review',
				'Data pipeline: staged dataset needs review',
				`**${fy}/${pit}** (${publication}) was built and staged as \`${outputHash}\`, not published` +
					(differs
						? ` (${differs} reconciliation checks differ: the publication may still be uploading)`
						: '') +
					`.\n\n` +
					(noYearFile
						? `**No \`scripts/etl/years/${fy}.ts\`:** the build has no chart transcriptions or year notes. Copy \`scripts/etl/years/2026-27.ts\` to \`years/${fy}.ts\`, update the transcriptions, merge, and rebuild with \`-f force=true\`.\n\n`
						: '') +
					`Review it locally:\n\n    npm run data:pull -- --staged ${fy}/${pit}\n    npm run dev\n\n` +
					`Then publish it:\n\n    gh workflow run data.yml -f command=promote -f fiscal_year=${fy} -f point_in_time=${pit}\n\n${LOG_URL ?? ''}`
			);
		return outcome;
	} catch (e) {
		await s
			.d1(sql`UPDATE runs SET outcome = 'failed', finished_at = ${now()} WHERE id = ${id}`)
			.catch((e2) => console.error('could not mark run failed:', e2));
		throw e;
	}
}

async function promote(s: Store, fy: string, pit: string, version?: string) {
	let hash: string, publication: string;
	if (!version) {
		const [st] = await s.d1<DatasetRow>(
			sql`SELECT * FROM datasets WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND status = 'staged'`
		);
		if (!st) throw new Error(`nothing staged for ${fy}/${pit}`);
		({ version_hash: hash, publication } = st);
	} else {
		const runs =
			await s.d1(sql`SELECT 1 FROM runs WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND output_hash = ${version}
			AND outcome IN ('published', 'staged', 'promoted') LIMIT 1`);
		if (!runs.length) throw new Error(`no published or staged build ${version} for ${fy}/${pit}`);
		const meta = tmpFile('meta.json');
		if (!(await s.r2Get(`data/${fy}/${pit}/${version}/meta.json`, meta)))
			throw new Error(`files of ${version} are gone from R2 (pruned?)`);
		hash = version;
		// the label shown for the dataset; fall back to the current one if that meta.json lacks it
		const [cur] = await s.d1<DatasetRow>(
			sql`SELECT publication FROM datasets WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND status = 'live'`
		);
		publication = JSON.parse(fs.readFileSync(meta, 'utf8')).publication ?? cur?.publication;
		if (!publication) throw new Error(`meta.json of ${version} has no publication name`);
	}
	await s.d1(
		upsertDataset(fy, pit, 'live', hash, publication) +
			sql`; DELETE FROM datasets WHERE fiscal_year = ${fy} AND point_in_time = ${pit} AND status = 'staged' AND version_hash = ${hash}`
	);
	await startRun(s, fy, pit, 'promoted', { output: hash });
	console.log(`${fy}/${pit}: live is now ${hash} (${publication})`);
	if (!(await s.d1(`SELECT 1 FROM datasets WHERE status = 'staged' LIMIT 1`)).length)
		await closeIssue('pipeline:staged-review');
}

/**
 * The revenue step parses DOF's Summary Schedule 8. ebudget publishes the summary schedules with
 * the Governor's Budget and the Enacted budget but not with the May Revision, so a publication
 * without them is recorded as unsupported instead of failing its build every day.
 */
async function hasSummarySchedules(fy: string, pit: PointInTime): Promise<boolean> {
	// same folder rule as EBudget.pdfRoot, which needs appInfo to know it
	const folder = { 'governors-budget': '', 'may-revision': 'Revised/', enacted: 'Enacted/' }[pit];
	const url = `${EBUDGET_ORIGIN}/${fy}/pdf/${folder}BudgetSummary/BS_SCH8.pdf`;
	const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(60_000) });
	if (r.ok) return true;
	if (r.status === 404) return false;
	throw new Error(`HTTP ${r.status} for ${url}`);
}

async function probe(
	s: Store,
	all: boolean
): Promise<{ todo: [string, PointInTime][]; unsupported: string[] }> {
	const datasets = await s.d1<DatasetRow>('SELECT * FROM datasets');
	const have = new Set(datasets.map((d) => `${d.fiscal_year}/${d.point_in_time}`));
	const todo: [string, PointInTime][] = [];
	const unsupported: string[] = [];
	// ebudget's own list of budgets; appInfo answers even for publications that don't exist yet
	const links = await fetch(`${EBUDGET_ORIGIN}/api/home/getLink`, {
		signal: AbortSignal.timeout(60_000)
	})
		.then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
		.then((p) => JSON.parse(Array.isArray(p) ? p.join('') : JSON.stringify(p)) as EbudgetLink[])
		.catch((e) => {
			// an ebudget outage is not our failure: build nothing new today (overdue alerts backstop)
			console.log(
				`ebudget list of budgets unavailable (${(e as Error).message}); skipping new builds`
			);
			return [] as EbudgetLink[];
		});
	const start = fyStart(new Date());
	for (const fy of [fyName(start), fyName(start + 1)])
		for (const pit of POINTS_IN_TIME) {
			if (have.has(`${fy}/${pit}`)) continue;
			if (!isListed(links, fy, pit)) {
				console.log(`${fy}/${pit}: not published`);
				continue;
			}
			const ok = await hasSummarySchedules(fy, pit).catch((e) => {
				console.log(
					`${fy}/${pit}: published, check failed (${(e as Error).message}); retry tomorrow`
				);
				return null;
			});
			if (ok === false) {
				console.log(`${fy}/${pit}: published without summary schedules — not supported yet`);
				unsupported.push(`${fy}/${pit}`);
			} else if (ok) {
				console.log(`${fy}/${pit}: published — will build`);
				todo.push([fy, pit]);
			}
		}
	if (all || new Date().getUTCDay() === 0)
		for (const d of datasets)
			if (
				d.status === 'live' &&
				!todo.some(([fy, pit]) => fy === d.fiscal_year && pit === d.point_in_time)
			)
				todo.push([d.fiscal_year, d.point_in_time as PointInTime]);
	if (!todo.length) await startRun(s, null, null, 'heartbeat');
	console.log(`to build: ${todo.map((t) => t.join('/')).join(', ') || 'nothing'}`);
	return { todo, unsupported };
}

async function prune(s: Store, dryRun: boolean) {
	const runs = await s.d1<RunRow>('SELECT * FROM runs');
	const datasets = await s.d1<DatasetRow>('SELECT * FROM datasets');
	const plan = prunePlan(runs, datasets, new Date());
	console.log(
		`prune plan: delete ${plan.deleteOutputs.length} versions, ${plan.deleteInputs.length} raw snapshots`
	);
	for (const o of plan.deleteOutputs) console.log(`  version  ${o}`);
	for (const i of plan.deleteInputs) console.log(`  raw      ${i}`);
	if (plan.unsafe) throw new Error(`prune aborted: ${plan.unsafe}`);
	if (dryRun) return console.log('dry run: nothing deleted');
	for (const o of plan.deleteOutputs) {
		const [fy, pit, hash] = o.split('/');
		const base = `data/${fy}/${pit}/${hash}`;
		const list = tmpFile('_files.json');
		if (await s.r2Get(`${base}/_files.json`, list)) {
			await mapLimit(JSON.parse(fs.readFileSync(list, 'utf8')) as string[], s.parallel, (rel) =>
				s.r2Delete(`${base}/${rel}`)
			);
			await s.r2Delete(`${base}/_files.json`);
		}
		await startRun(s, fy, pit, 'pruned', { output: hash });
	}
	for (const i of plan.deleteInputs) {
		const [fy, pit, hash] = i.split('/');
		await s.r2Delete(`raw/${fy}/${pit}/${hash}.tar.gz`);
		await s.d1(sql`DELETE FROM raw_files WHERE inputs_hash = ${hash}`);
		await startRun(s, fy, pit, 'pruned', { inputs: hash });
	}
	console.log('prune done');
}

/** Download the files of dataset version `d` into `dir` (emptied first); returns their relpaths. */
async function download(s: Store, d: DatasetRow, dir: string) {
	const base = `data/${d.fiscal_year}/${d.point_in_time}/${d.version_hash}`;
	const list = tmpFile('_files.json');
	if (!(await s.r2Get(`${base}/_files.json`, list))) throw new Error(`${base}/_files.json missing`);
	const files = JSON.parse(fs.readFileSync(list, 'utf8')) as string[];
	fs.rmSync(dir, { recursive: true, force: true });
	for (const rel of files) fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
	await mapLimit(files, s.parallel, async (rel) => {
		if (!(await s.r2Get(`${base}/${rel}`, path.join(dir, rel))))
			throw new Error(`${base}/${rel} missing`);
	});
	return files;
}

/**
 * Regression test for ETL code changes: rebuild each live dataset (or the one given) offline from
 * its archived raw snapshot with this checkout's code. The output must hash to the live version.
 */
async function replay(s: Store, only?: [string, string]) {
	const live = (await s.d1<DatasetRow>(`SELECT * FROM datasets WHERE status = 'live'`))
		.filter((d) => !only || (d.fiscal_year === only[0] && d.point_in_time === only[1]))
		.sort((a, b) =>
			`${a.fiscal_year}/${a.point_in_time}`.localeCompare(`${b.fiscal_year}/${b.point_in_time}`)
		);
	if (!live.length) throw new Error(`no live dataset ${only?.join('/') ?? ''} to replay`);
	const failed: string[] = [];
	for (const d of live) {
		const ds = `${d.fiscal_year}/${d.point_in_time}`;
		try {
			// the build that produced the live version (a promote run has no inputs)
			const [run] = await s.d1<{ inputs_hash: string }>(sql`SELECT inputs_hash FROM runs
				WHERE fiscal_year = ${d.fiscal_year} AND point_in_time = ${d.point_in_time} AND output_hash = ${d.version_hash}
				AND inputs_hash IS NOT NULL AND outcome IN ('published', 'staged') ORDER BY id DESC LIMIT 1`);
			const tarball = tmpFile('raw.tar.gz');
			if (!run || !(await s.r2Get(`raw/${ds}/${run.inputs_hash}.tar.gz`, tarball)))
				throw new Error(`no raw snapshot for live version ${d.version_hash}`);
			fs.rmSync(RAW, { recursive: true, force: true });
			fs.mkdirSync(RAW, { recursive: true });
			execFileSync('tar', ['-xzf', tarball, '-C', RAW]);
			const out = path.join(WORK, 'replay');
			fs.rmSync(out, { recursive: true, force: true });
			runSteps(d.fiscal_year, d.point_in_time, out, false);
			const got = tree(path.join(out, ds));
			if (got.hash.slice(0, 16) === d.version_hash) {
				console.log(`${ds}: replay of inputs ${run.inputs_hash} matches live ${d.version_hash}`);
				continue;
			}
			const want = path.join(WORK, 'replay-live');
			await download(s, d, want);
			const exp = tree(want);
			const differ = differingFiles(exp.files, got.files);
			failed.push(
				`${ds}: output ${got.hash.slice(0, 16)} ≠ live ${d.version_hash}; ${differ.length} files differ: ${differ.slice(0, 20).join(', ')}${differ.length > 20 ? ', …' : ''}`
			);
		} catch (e) {
			failed.push(`${ds}: ${(e as Error).message}`);
		}
	}
	if (failed.length) {
		console.error(`\nreplay failed:\n${failed.map((f) => `- ${f}`).join('\n')}`);
		process.exitCode = 1;
	} else console.log(`replay: ${live.length} dataset(s) unchanged`);
}

async function pull(s: Store, staged?: string) {
	const datasets = await s.d1<DatasetRow>('SELECT * FROM datasets');
	let rows = datasets.filter((d) => d.status === 'live');
	if (staged) {
		const st = datasets.find(
			(d) => d.status === 'staged' && `${d.fiscal_year}/${d.point_in_time}` === staged
		);
		if (!st) throw new Error(`nothing staged for ${staged}`);
		rows = rows
			.filter((d) => d.fiscal_year !== st.fiscal_year || d.point_in_time !== st.point_in_time)
			.concat(st);
	}
	if (!rows.length) throw new Error('no live datasets in D1');
	for (const d of rows) {
		const dir = path.join('static/data', d.fiscal_year, d.point_in_time);
		const files = await download(s, d, dir);
		console.log(
			`${d.fiscal_year}/${d.point_in_time}: ${d.status} ${d.version_hash}, ${files.length} files → ${dir}`
		);
	}
	fs.writeFileSync(
		'static/data/manifest.json',
		JSON.stringify(toManifest(rows), null, '\t') + '\n'
	);
}

// ───────────────────────────── alerts (GitHub issues) ─────────────────────────────

const exec = promisify(execFile);
const gh = async (...args: string[]) => (await exec('gh', args)).stdout.trim();
const onActions = env.GITHUB_ACTIONS === 'true';

/** Open an issue with `label`, or (if `comment`) comment on the one already open. */
async function ensureIssue(label: string, title: string, body: string, comment = true) {
	if (!onActions) return console.log(`[alert ${label}] ${title}\n${body}`);
	const open = await gh(
		'issue',
		'list',
		'--label',
		label,
		'--state',
		'open',
		'--json',
		'number',
		'--jq',
		'.[0].number // empty'
	);
	if (open) {
		if (comment) await gh('issue', 'comment', open, '--body', body);
		return;
	}
	await gh('label', 'create', label, '--force');
	await gh('issue', 'create', '--title', title, '--body', body, '--label', label);
}

async function closeIssue(label: string) {
	if (!onActions) return;
	const open = await gh(
		'issue',
		'list',
		'--label',
		label,
		'--state',
		'open',
		'--json',
		'number',
		'--jq',
		'.[].number'
	);
	for (const n of open.split('\n').filter(Boolean))
		await gh(
			'issue',
			'close',
			n,
			'--comment',
			'Resolved: the data pipeline no longer sees this condition.'
		);
}

async function alerts(s: Store, unsupported: string[] = []) {
	const today = new Date();
	// unsupported publications have their own issue; don't also call them overdue
	const have = new Set([
		...unsupported,
		...(await s.d1<DatasetRow>('SELECT * FROM datasets')).map(
			(d) => `${d.fiscal_year}/${d.point_in_time}`
		)
	]);

	if (!(await s.d1(`SELECT 1 FROM datasets WHERE status = 'staged' LIMIT 1`)).length)
		await closeIssue('pipeline:staged-review');

	const late = overdue(today, have);
	if (late.length)
		await ensureIssue(
			'pipeline:publication-overdue',
			'Data pipeline: expected publication is overdue',
			`More than a week past the usual date (Jan 10 Governor's Budget, May 14 May Revision, Jul 1 Enacted), these datasets are neither live nor staged:\n\n${late.map((l) => `- ${l}`).join('\n')}\n\nCheck ebudget.ca.gov and the latest scheduled run of data.yml.`,
			false
		);
	else await closeIssue('pipeline:publication-overdue');

	const prep = prepFiscalYear(today, have);
	if (prep)
		await ensureIssue(
			'pipeline:prep-new-fiscal-year',
			`Data pipeline: prepare for ${prep}`,
			`The ${prep} Governor's Budget is due around January 10. Its first build will be staged, not published.\n\n` +
				`- [ ] Copy \`scripts/etl/years/2026-27.ts\` to \`years/${prep}.ts\` and update the transcriptions (and the other year-specific entries) for ${prep}\n` +
				`- [ ] When the staged build appears, review it locally: \`npm run data:pull -- --staged ${prep}/governors-budget\` then \`npm run dev\`\n` +
				`- [ ] Promote it: \`gh workflow run data.yml -f command=promote -f fiscal_year=${prep} -f point_in_time=governors-budget\``,
			false
		);
	else await closeIssue('pipeline:prep-new-fiscal-year');

	const token = env.CLOUDFLARE_API_TOKEN;
	if (token) {
		const res = (await (
			await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
				headers: { Authorization: `Bearer ${token}` }
			})
		).json()) as { result?: { expires_on?: string } };
		const exp = res.result?.expires_on;
		if (exp && Date.parse(exp) - today.getTime() < 30 * DAY)
			await ensureIssue(
				'pipeline:token-expiring',
				'Data pipeline: Cloudflare API token expires soon',
				`CLOUDFLARE_API_TOKEN expires on ${exp}. Rotate it:\n\n1. Cloudflare dashboard → My Profile → API Tokens → roll the token (or create one with D1 Edit + R2 Edit on this account)\n2. \`gh secret set CLOUDFLARE_API_TOKEN\` and paste the new value\n3. \`gh workflow run data.yml -f command=probe\` to check it works`,
				false
			);
		else await closeIssue('pipeline:token-expiring');
	}
}

async function scheduled(s: Store, all: boolean) {
	const failed: string[] = [];
	const drifted: string[] = [];
	const { todo, unsupported } = await probe(s, all);
	for (const [fy, pit] of todo)
		try {
			await build(s, fy, pit, {});
		} catch (e) {
			console.error(`${fy}/${pit}: build failed:`, e);
			(e instanceof FormatDriftError ? drifted : failed).push(
				`- ${fy}/${pit}: ${(e as Error).message}`
			);
		}
	if (drifted.length)
		await ensureIssue(
			'pipeline:format-drift',
			'Data pipeline: a source changed format',
			`A source no longer looks the way the parsers expect, so the build stopped instead of guessing (the site keeps the previous version):\n\n${drifted.join('\n')}\n\n` +
				`Open the named file, compare it with the expectation, update the parser (or the check) in \`scripts/etl/\`, and re-run the build.\n\n${LOG_URL ?? ''}`
		);
	else if (todo.length) await closeIssue('pipeline:format-drift');
	if (failed.length)
		await ensureIssue(
			'pipeline:build-failed',
			'Data pipeline: build failed',
			`${failed.join('\n')}\n\n${LOG_URL ?? ''}`
		);
	else if (todo.length) await closeIssue('pipeline:build-failed');
	if (new Date().getUTCDay() === 0)
		await prune(s, false).catch(
			(e) => (console.error(e), failed.push(`- prune: ${(e as Error).message}`))
		);
	// a run killed mid-upload (timeout, cancel) never marks itself failed
	await s.d1(
		sql`UPDATE runs SET outcome = 'failed', finished_at = ${now()} WHERE outcome = 'uploading' AND started_at < ${new Date(Date.now() - DAY).toISOString()};
			DELETE FROM runs WHERE outcome IN ('heartbeat', 'noop') AND started_at < ${new Date(Date.now() - 90 * DAY).toISOString()}`
	);
	if (unsupported.length)
		await ensureIssue(
			'pipeline:unsupported-publication',
			'Data pipeline: publication not supported yet',
			`ebudget has published these, but without DOF's Summary Schedules (Schedule 8), which the revenue step needs:\n\n${unsupported.map((u) => `- ${u}`).join('\n')}\n\n` +
				`The site keeps showing the other publications. Supporting them needs a revenue source other than Schedule 8 (Phase 2 source adapters). The pipeline checks again daily and builds them if the schedules appear.`,
			false
		);
	else await closeIssue('pipeline:unsupported-publication');
	await alerts(s, unsupported).catch(
		(e) => (console.error('alerts failed:', e), failed.push('- alerts'))
	);
	if (failed.length || drifted.length) process.exitCode = 1;
}

// ───────────────────────────── CLI ─────────────────────────────

const USAGE = `usage: node scripts/etl/run.ts <build|promote|probe|scheduled|prune|pull|replay> [--local|--remote]
  [--fiscal-year 2026-27 --point-in-time ${POINTS_IN_TIME.join('|')}] [--force] [--stage] [--version HASH] [--dry-run] [--all] [--staged FY/PIT]`;

async function main() {
	const { values: a, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			local: { type: 'boolean' },
			remote: { type: 'boolean' },
			'fiscal-year': { type: 'string' },
			'point-in-time': { type: 'string' },
			force: { type: 'boolean' },
			stage: { type: 'boolean' },
			version: { type: 'string' },
			'dry-run': { type: 'boolean' },
			all: { type: 'boolean' },
			staged: { type: 'string' },
			help: { type: 'boolean', short: 'h' }
		}
	});
	const [cmd] = positionals;
	if (a.help || !cmd) return console.log(USAGE);
	const s = store(a.local ? 'local' : 'remote');
	const dataset = (): [string, PointInTime] => {
		const fy = a['fiscal-year'] ?? '',
			pit = a['point-in-time'] as PointInTime;
		if (!/^\d{4}-\d{2}$/.test(fy) || !POINTS_IN_TIME.includes(pit))
			throw new Error(
				`need --fiscal-year yyyy-yy and --point-in-time ${POINTS_IN_TIME.join('|')}\n${USAGE}`
			);
		return [fy, pit];
	};
	if (a.version && !/^[0-9a-f]{16}$/.test(a.version))
		throw new Error('--version must be a 16-hex-digit version hash');
	if (a.staged && !/^\d{4}-\d{2}\/[a-z-]+$/.test(a.staged))
		throw new Error('--staged must look like 2027-28/governors-budget');

	if (cmd === 'build') await build(s, ...dataset(), { force: a.force, stage: a.stage });
	else if (cmd === 'promote') await promote(s, ...dataset(), a.version);
	else if (cmd === 'probe') await probe(s, !!a.all);
	else if (cmd === 'scheduled') await scheduled(s, !!a.all);
	else if (cmd === 'prune') await prune(s, !!a['dry-run']);
	else if (cmd === 'pull') await pull(s, a.staged);
	else if (cmd === 'replay') await replay(s, a['fiscal-year'] ? dataset() : undefined);
	else throw new Error(`unknown command ${cmd}\n${USAGE}`);
}

if (import.meta.main)
	main().catch((e) => {
		console.error(e instanceof Error ? e.message : e);
		process.exit(1);
	});
