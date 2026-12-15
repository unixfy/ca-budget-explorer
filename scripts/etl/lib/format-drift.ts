/**
 * A source no longer looks the way the parsers expect (renamed header, missing JSON field, empty
 * list). Thrown instead of producing plausible wrong numbers; run.ts files it as
 * `pipeline:format-drift` rather than a generic build failure.
 */
import fs from 'node:fs';

let drift: string | null = null;

export class FormatDriftError extends Error {
	/** Name the file or URL (and page), then what was expected and what was found. */
	constructor(message: string) {
		super(message);
		this.name = 'FormatDriftError';
		drift = message;
	}
}

// ETL steps run as child processes of run.ts: tell it (FORMAT_DRIFT_FILE) why the step died
process.on('exit', (code) => {
	const file = process.env.FORMAT_DRIFT_FILE;
	if (code && drift && file) fs.writeFileSync(file, drift);
});

type Type = 'string' | 'number' | 'object' | 'array';
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/**
 * Check API JSON: `rows` (an object or an array of them) has each of `fields`, of that type or
 * null. A renamed or dropped field is undefined and fails.
 */
export function expectShape(where: string, rows: unknown, fields: Record<string, Type>) {
	for (const [i, r] of (Array.isArray(rows) ? rows : [rows]).entries())
		for (const [k, t] of Object.entries(fields)) {
			const got = typeOf((r as Record<string, unknown> | null)?.[k]);
			if (got !== t && got !== 'null')
				throw new FormatDriftError(
					`${where}: expected "${k}" to be a ${t}, found ${typeOf(r) === 'object' ? got : typeOf(r)} (row ${i})`
				);
		}
}
