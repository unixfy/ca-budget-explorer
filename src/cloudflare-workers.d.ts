// Only what hooks.server.ts and lib/server/data.ts use. Including the full Workers types
// (worker-configuration.d.ts) would replace the DOM types app-wide, e.g. Response.json() would
// return unknown. All optional: none of these bindings exist under `vite dev`.
declare module 'cloudflare:workers' {
	export const env: {
		ASSETS?: { fetch: typeof fetch };
		/** R2 bucket with the published data files. */
		DATA?: { get(key: string): Promise<{ body: ReadableStream; httpEtag: string } | null> };
		/** D1 database saying which version of each dataset is live. */
		META?: {
			prepare(sql: string): {
				bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> };
			};
		};
	};
}
