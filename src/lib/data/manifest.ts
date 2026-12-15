/** The manifest from D1 `datasets` rows: the Worker serves it, `run.ts pull` writes it for dev. */
import type { Manifest, PointInTime } from './schema.ts';

export interface DatasetRow {
	fiscal_year: string;
	point_in_time: string;
	publication: string;
	updated_at?: string;
}

// default dataset: newest fiscal year, then latest publication within it
const ORDER: PointInTime[] = ['governors-budget', 'may-revision', 'enacted'];
const rank = (r: DatasetRow) => r.fiscal_year + ORDER.indexOf(r.point_in_time as PointInTime); // "2026-272"

export function toManifest(rows: DatasetRow[]): Manifest {
	const best = rows.reduce((a, b) => (rank(b) > rank(a) ? b : a));
	return {
		defaultYear: best.fiscal_year,
		defaultPointInTime: best.point_in_time as PointInTime,
		datasets: rows.map((r) => ({
			fiscalYear: r.fiscal_year,
			pointInTime: r.point_in_time as PointInTime,
			publication: r.publication,
			path: `${r.fiscal_year}/${r.point_in_time}`,
			...(r.updated_at && { updatedAt: r.updated_at })
		}))
	};
}

/** Datasets of fiscal year `fy` that publish a revenue statement (the May Revision doesn't), in publication order. */
export const withRevenueStatement = (m: Manifest, fy: string) =>
	m.datasets
		.filter((d) => d.fiscalYear === fy && d.pointInTime !== 'may-revision')
		.sort((a, b) => ORDER.indexOf(a.pointInTime) - ORDER.indexOf(b.pointInTime));
