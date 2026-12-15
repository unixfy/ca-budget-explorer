import { redirect } from '@sveltejs/kit';
import { routes } from '#lib/paths.ts';
import type { PageLoad } from './$types';

// Old address of the sources page, kept so shared links still work.
export const load: PageLoad = ({ params, url }) => {
	redirect(
		308,
		routes.sources(params.fy, params.pointInTime, url.searchParams.get('product') ?? undefined)
	);
};
