import { loadTreePage } from '#lib/treePage.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, params, fetch }) => {
	const { ds } = await parent();
	// no revenues.json: the page explains why instead
	if (ds.meta.noRevenueStatement) return { trail: null, detail: null };
	return loadTreePage(ds, 'revenues', params.path, fetch);
};
