/** Shared load() for the URL-driven tree explorers (/expenditures/..., /revenues/..., /bytype/...). */
import { error, redirect } from '@sveltejs/kit';
import { getTree, findNodeByPath, pathSegments, type Dataset, type TreeName } from './data/load';
import { routes } from './paths';

/** Plain names for the top of each tree; the data files use the state's document titles. */
const ROOT_NAME: Record<TreeName, string> = {
	expenditures: 'Total spending',
	revenues: 'State revenue',
	bytype: 'Spending by purpose'
};

export async function loadTreePage(ds: Dataset, tree: TreeName, path: string, f: typeof fetch) {
	let root;
	try {
		root = await getTree(ds.dir, tree, f);
		root.name = ROOT_NAME[tree];
	} catch (e) {
		error(404, `The ${tree} tree is not available for ${ds.fy}: ${(e as Error).message}`);
	}
	const segments = path.split('/').filter(Boolean).map(decodeURIComponent);
	const { trail, detail, complete } = await findNodeByPath(ds.dir, root, segments, f);
	// unknown deep link (e.g. after switching year): go to the deepest level that exists
	if (!complete) redirect(307, routes.tree(ds.fy, ds.pit, tree, pathSegments(trail)));
	return { tree, trail, detail };
}
