/**
 * Thin wrapper over the wrangler CLI for the data pipeline: D1 (`cabudget-meta`) and
 * R2 (`cabudget-data`), both from wrangler.jsonc. `mode` picks --local (miniflare state in
 * .wrangler/) or --remote (Cloudflare, needs CLOUDFLARE_API_TOKEN).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export type Mode = 'local' | 'remote';
const DB = 'cabudget-meta';
const BUCKET = 'cabudget-data';

/** Render a value as a SQL literal. Values are hashes, dates and fixed strings, but escape anyway. */
export function lit(v: string | number | null | undefined): string {
	if (v === null || v === undefined) return 'NULL';
	if (typeof v === 'number') {
		if (!Number.isFinite(v)) throw new Error(`bad SQL number: ${v}`);
		return String(v);
	}
	return `'${String(v).replaceAll("'", "''")}'`;
}

/** sql`select * from t where a = ${x}` -> string with every value rendered by lit(). */
export function sql(
	strings: TemplateStringsArray,
	...vals: (string | number | null | undefined)[]
) {
	return strings[0] + vals.map((v, i) => lit(v) + strings[i + 1]).join('');
}

const NOT_FOUND = /not found|does not exist|NoSuchKey|10007/i;
const errText = (e: unknown) => {
	const err = e as { stderr?: string; stdout?: string; message?: string };
	return `${err.stderr}${err.stdout}${err.message}`;
};

/** One wrangler call; network blips are retried (3 tries), a missing object is not. */
async function wrangler(args: string[]): Promise<string> {
	for (let attempt = 1; ; attempt++) {
		try {
			const { stdout } = await exec('npx', ['wrangler', ...args], {
				maxBuffer: 256 * 1024 * 1024,
				env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
			});
			return stdout;
		} catch (e) {
			if (attempt === 3 || NOT_FOUND.test(errText(e))) throw e;
			await new Promise((r) => setTimeout(r, 2000 * 4 ** (attempt - 1)));
		}
	}
}

export function store(mode: Mode) {
	const m = `--${mode}`;
	return {
		/** Parallel R2 calls: local state is one sqlite file that fails under concurrent writers. */
		parallel: mode === 'local' ? 1 : 8,
		/** Run one or more `;`-separated statements; returns the rows of all of them. */
		async d1<T = Record<string, unknown>>(query: string): Promise<T[]> {
			const out = await wrangler(['d1', 'execute', DB, m, '--json', '--yes', '--command', query]);
			const res = JSON.parse(out) as { results?: T[] }[];
			return res.flatMap((r) => r.results ?? []);
		},
		async r2Put(key: string, file: string, contentType: string) {
			await wrangler([
				'r2',
				'object',
				'put',
				`${BUCKET}/${key}`,
				m,
				'--file',
				file,
				'--content-type',
				contentType
			]);
		},
		/** Download to `file`; false if the object does not exist. */
		async r2Get(key: string, file: string): Promise<boolean> {
			try {
				await wrangler(['r2', 'object', 'get', `${BUCKET}/${key}`, m, '--file', file]);
				return true;
			} catch (e) {
				if (NOT_FOUND.test(errText(e))) return false;
				throw e;
			}
		},
		async r2Delete(key: string) {
			await wrangler(['r2', 'object', 'delete', `${BUCKET}/${key}`, m]);
		}
	};
}
export type Store = ReturnType<typeof store>;
