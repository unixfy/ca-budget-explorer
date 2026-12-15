/**
 * Hand-entered inputs that change every fiscal year, one file per year (years/2026-27.ts).
 * A year without a file still builds (without these inputs); run.ts stages its datasets for
 * review so someone adds the file. To start a year: copy the latest file to years/<fy>.ts and
 * update the transcriptions from that year's Summary Charts.
 */
import fs from 'node:fs';
import type { CheckExplanationItem, YearKey } from '../../../src/lib/data/reconciliation.ts';
import type { SourceRef } from '../../../src/lib/data/schema.ts';
import type { PointInTime } from '../lib/ebudget.ts';
import type { DeptDifference, SourceHelpers } from '../lib/recon-explained.ts';

export interface YearData {
	/**
	 * Figures printed only as images in the Budget Summary "Summary Charts" chapter, transcribed
	 * by hand (dollars in millions). Each is cross-checked against the parsed schedules.
	 */
	chartTranscriptions: {
		enacted?: {
			page: number;
			gfSummary: Record<'cy' | 'by', Record<string, number>>;
			revenueSourcesPage: number;
			gfRevenueSubtotal: Record<'cy' | 'by', number>;
			bsaTransfer: Record<'cy' | 'by', number>;
		};
		'may-revision'?: { page: number; by: Record<string, number> };
	};
	/** Documented explorer-vs-Schedule 9 department differences (see lib/recon-explained.ts). */
	departmentDifferences: Partial<
		Record<PointInTime, (h: SourceHelpers) => Omit<DeptDifference, 'label'>[]>
	>;
	/** Explanation of the narrative's "withdrawn from the BSA" figure vs. the BSA FCS. */
	bsaWithdrawn?: (c: {
		Y: Record<YearKey, string>;
		withdrawals: Record<'py' | 'cy', number>;
		bsaFcsSrc: SourceRef;
		fmtB: (t: number) => string;
	}) => { summary: string; items: CheckExplanationItem[] };
	/** Extra reconciliation.json notes. */
	notes: Partial<Record<PointInTime, string[]>>;
	/** The year-dependent external links in sources-catalog.static.ts were checked for this year. */
	externalLinksVerified: boolean;
}

/** years/{fy}.ts, or null when the year has no file yet. */
export async function loadYear(fy: string): Promise<YearData | null> {
	const file = new URL(`./${fy}.ts`, import.meta.url);
	return fs.existsSync(file) ? ((await import(file.href)).default as YearData) : null;
}
