/**
 * Documented differences between official sources, used by the reconciliation ETL to mark a check
 * "explained" instead of "differs". The entries are per fiscal year, in scripts/etl/years/{fy}.ts.
 *
 * Rules (so this never hides a real problem):
 *   - an entry explains one exact amount (thousands) for one department / fund type / year; the
 *     reconciliation recomputes every difference from the data and only matches an entry when the
 *     recomputed amount equals `amount` (±1);
 *   - a check is "explained" only when matched entries account for the whole difference;
 *   - every entry cites the exact source pages on both sides.
 * Anything new or changed in the data therefore shows up as an unexplained difference again.
 */
import type { SourceRef } from '../../../src/lib/data/schema.ts';

export type ExpFundType = 'general' | 'special' | 'bond' | 'federal';
export type Yr = 'py' | 'cy' | 'by';

export interface SourceHelpers {
	/** DOF Summary Schedule 9 */
	s9: (page: number) => SourceRef;
	/** department budget detail PDF ({agency}/{org}.pdf) */
	dept: (agencyCd: string, orgCd: string, page: number, what?: string) => SourceRef;
	/** fund condition statements PDF ({agency}/{org}FCS.pdf) */
	fcs: (agencyCd: string, orgCd: string, page: number, what?: string) => SourceRef;
	/** ebudget API endpoint */
	api: (p: string) => SourceRef;
}

/** Explorer department detail (expenditures.json) minus Schedule 9, for one department. */
export interface DeptDifference {
	orgCd: string;
	fundType: ExpFundType;
	year: Yr;
	/** explorer − Schedule 9, thousands */
	amount: number;
	label: string;
	cause: string;
	sources: SourceRef[];
}
