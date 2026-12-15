import type { Handle, HandleFetch } from '@sveltejs/kit/hooks';
import { env } from 'cloudflare:workers';
import { setServerRead } from '#lib/data/load.ts';
import { readData } from '#lib/server/data.ts';

// Large /data files bypass SvelteKit's fetch so they are not copied into every page's HTML.
// dataUrl() may be page-relative ("../../data/…"); against the root it resolves to /data/….
if (!import.meta.env.DEV && env.ASSETS)
	setServerRead((url) => readData(dataPath(new URL(url, 'http://assets/'))));

const dataPath = (url: URL) => decodeURIComponent(url.pathname.slice('/data/'.length));

// SvelteKit fetches static/ files during SSR over the network (the worker calling its own URL),
// which 404s on deployed Workers. Serve /data/* straight from R2 / the assets binding instead.
export const handleFetch: HandleFetch = ({ event, request, fetch }) => {
	const url = new URL(request.url);
	if (
		!import.meta.env.DEV &&
		env.ASSETS &&
		url.origin === event.url.origin &&
		url.pathname.startsWith('/data/')
	)
		return readData(dataPath(url));
	return fetch(request);
};

// Links from before point-in-time names were spelled out: /2026-27/e/flows -> /2026-27/enacted/flows
const OLD: Record<string, string> = { p: 'governors-budget', m: 'may-revision', e: 'enacted' };
export const handle: Handle = ({ event, resolve }) => {
	const m = /^\/(\d{4}-\d{2})\/([pme])(\/.*)?$/.exec(event.url.pathname);
	if (m)
		return new Response(null, {
			status: 301,
			headers: { location: `/${m[1]}/${OLD[m[2]]}${m[3] ?? ''}${event.url.search}` }
		});
	return resolve(event);
};
