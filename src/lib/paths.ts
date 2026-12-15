/** App-internal URL helpers (base-path aware via $app/paths.resolve). */
import { resolve } from '$app/paths';
import type { TreeName } from './data/load';

const res = resolve as unknown as (p: string) => string;

/** Resolve an app path like "/2026-27/enacted/flows". */
export const href = (p: string) => res(p.replace(/^\/+/, ''));

const enc = (segs: string[]) => (segs.length ? '/' + segs.map(encodeURIComponent).join('/') : '');

export const routes = {
	home: (fy: string, pit: string) => href(`/${fy}/${pit}`),
	tree: (fy: string, pit: string, tree: TreeName, segs: string[] = []) =>
		href(`/${fy}/${pit}/${tree}${enc(segs)}`),
	department: (fy: string, pit: string, org: string, focus?: string) =>
		href(
			`/${fy}/${pit}/department/${encodeURIComponent(org)}${focus ? `?focus=${encodeURIComponent(focus)}` : ''}`
		),
	flows: (fy: string, pit: string) => href(`/${fy}/${pit}/flows`),
	reconciliation: (fy: string, pit: string) => href(`/${fy}/${pit}/reconciliation`),
	/** Tree of every data source behind (and around) the budget. */
	sources: (fy: string, pit: string, product?: string) =>
		href(`/${fy}/${pit}/sources${product ? `?product=${encodeURIComponent(product)}` : ''}`),
	sourceNotes: (fy: string, pit: string) => href(`/${fy}/${pit}/sources/notes`),
	search: (fy: string, pit: string, q = '') =>
		href(`/${fy}/${pit}/search${q ? `?q=${encodeURIComponent(q)}` : ''}`)
};
