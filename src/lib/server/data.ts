/**
 * Server side of /data/**: files live in R2 under data/{fy}/{pointInTime}/{version}/…, and D1
 * says which version of each dataset is live (written by the publish pipeline).
 * Bodies are streamed, never parsed: the Workers free plan allows 10 ms CPU per request.
 */
import { env } from 'cloudflare:workers';
import type { Manifest, PointInTime } from '#lib/data/schema.ts';

type Row = {
	fiscal_year: string;
	point_in_time: PointInTime;
	publication: string;
	version_hash: string;
};

const CACHE = 'public, max-age=300';
// default dataset: newest fiscal year, then latest publication within it
const ORDER: PointInTime[] = ['governors-budget', 'may-revision', 'enacted'];

// One D1 query per isolate per minute.
let live: { at: number; rows: Promise<Row[]> } | undefined;
function liveRows(db: NonNullable<typeof env.META>): Promise<Row[]> {
	if (!live || Date.now() - live.at > 60_000) {
		const rows = db
			.prepare(
				"SELECT fiscal_year, point_in_time, publication, version_hash FROM datasets WHERE status = 'live'"
			)
			.bind()
			.all<Row>()
			.then((r) => r.results)
			// e.g. migrations not applied yet: serve the bundled files rather than fail every page
			.catch((e) => (console.error('D1 datasets query failed', e), [] as Row[]));
		live = { at: Date.now(), rows };
	}
	return live.rows;
}

/** The bundled static/data files: used until a dataset is published to R2, and in previews. */
const fromAssets = (path: string) =>
	env.ASSETS?.fetch(new URL('/data/' + path, 'http://assets/')) ??
	Promise.resolve(new Response('Not found', { status: 404 }));

/** `path` is the part of the URL after /data/, e.g. "2026-27/enacted/meta.json". */
export async function readData(path: string): Promise<Response> {
	// shortcut: no Cache API / immutable URLs; every request is one tiny D1-cached lookup + one R2
	// read (Class B ops, 10M/month free). Upgrade: hashed public URLs or a custom domain on the
	// bucket if traffic nears the 100k req/day Worker limit.
	if (!env.META || !env.DATA) return fromAssets(path);
	const rows = await liveRows(env.META);

	if (path === 'manifest.json') {
		if (!rows.length) return fromAssets(path);
		const rank = (r: Row) => r.fiscal_year + ORDER.indexOf(r.point_in_time); // "2026-272"
		const best = rows.reduce((a, b) => (rank(b) > rank(a) ? b : a));
		const manifest: Manifest = {
			defaultYear: best.fiscal_year,
			defaultPointInTime: best.point_in_time,
			datasets: rows.map((r) => ({
				fiscalYear: r.fiscal_year,
				pointInTime: r.point_in_time,
				publication: r.publication,
				path: `${r.fiscal_year}/${r.point_in_time}`
			}))
		};
		return Response.json(manifest, { headers: { 'Cache-Control': CACHE } });
	}

	const [fy, pit, ...rest] = path.split('/');
	const row = rows.find((r) => r.fiscal_year === fy && r.point_in_time === pit);
	if (!row || !rest.length) return fromAssets(path);
	const obj = await env.DATA.get(`data/${fy}/${pit}/${row.version_hash}/${rest.join('/')}`);
	if (!obj) return new Response('Not found', { status: 404 });
	return new Response(obj.body, {
		headers: { 'Content-Type': 'application/json', ETag: obj.httpEtag, 'Cache-Control': CACHE }
	});
}
