import { error, redirect } from '@sveltejs/kit';
import { getManifest, defaultDataset } from '#lib/data/load.ts';
import { routes } from '#lib/paths.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
	// 503: the overview link on the error page would only lead back here
	const m = await getManifest(fetch).catch(() =>
		error(503, 'The list of published budgets didn’t load.')
	);
	if (!m.datasets.length) error(503, 'No budget has been published here yet.');
	const { fy, pit } = defaultDataset(m);
	redirect(307, routes.home(fy, pit));
};
