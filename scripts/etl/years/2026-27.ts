/** Hand-entered inputs for 2026-27 (see years/index.ts). */
import { EBUDGET_ORIGIN as EBUDGET } from '../lib/ebudget.ts';
import type { SourceRef } from '../../../src/lib/data/schema.ts';
import type { YearData } from './index.ts';

export default {
	chartTranscriptions: {
		enacted: {
			page: 2,
			gfSummary: {
				cy: {
					begin: 56707,
					revenues: 245817,
					nonProp98: 157557,
					prop98: 87746,
					expenditures: 245303,
					end: 57221,
					encumbrances: 27998,
					sfeu: 29223,
					psssa: 9195,
					safetyNet: 0,
					bsa: 11496
				},
				by: {
					begin: 57221,
					revenues: 226754,
					nonProp98: 158546,
					prop98: 92931,
					expenditures: 251477,
					end: 32498,
					encumbrances: 27998,
					sfeu: 4500,
					psssa: 9195,
					safetyNet: 0,
					bsa: 15070
				}
			},
			revenueSourcesPage: 4,
			gfRevenueSubtotal: { cy: 238717, by: 230328 },
			bsaTransfer: { cy: 7100, by: -3574 }
		},
		'may-revision': {
			page: 2,
			by: {
				begin: 56190,
				revenues: 222874,
				expenditures: 246566,
				end: 32498,
				encumbrances: 27998,
				sfeu: 4500,
				psssa: 10325,
				safetyNet: 0,
				bsa: 15075
			}
		}
	},
	departmentDifferences: {
		enacted: (h) => [
			{
				orgCd: '1996',
				fundType: 'general',
				year: 'cy',
				amount: 3_048,
				cause:
					'General obligation bond debt service (Business and Consumer Services) is a statewide item with no department page. ebudget’s expenditures-by-fund (rwaCntl/support/1996) and program list (orgProgram/1996, program 1620 “GO Bonds - Debt Service - BCS”) report 2025-26 General Fund spending of $202,890K; Schedule 9 (p. 4, “Totals,1996-General Obligation Bonds-BCS”) reports $199,842K. No other official document reconciles the two; the explorer keeps the department-level figure.',
				sources: [h.api('rwaCntl/support/1996'), h.api('orgProgram/1996'), h.s9(4)]
			},
			{
				orgCd: '2665',
				fundType: 'special',
				year: 'cy',
				amount: 14_000,
				cause:
					'High-Speed Rail Authority capital outlay from the Greenhouse Gas Reduction Fund (3228), 2025-26: the department’s Summary of Projects and Detail of Appropriations (2665 PDF p. 5, Phase 1 Blended System; “TOTALS, EXPENDITURES $4,432,744” after a −$8,000K “2025-26 Cap-and-Invest Auction Proceeds Adjustment”) and rwaCntl report $4,432,744K. The fund’s own condition statement (3900 Air Resources Board FCS p. 3, “2665 High-Speed Rail Authority (Capital Outlay) 4,418,744”) and Schedule 9 (p. 5, capital outlay) report $4,418,744K — $14,000K less.',
				sources: [
					h.dept('2500', '2665', 5, 'Summary of Projects / Detail of Appropriations'),
					h.fcs('3890', '3900', 3, 'Greenhouse Gas Reduction Fund condition statement'),
					h.s9(5)
				]
			},
			{
				orgCd: '3340',
				fundType: 'general',
				year: 'cy',
				amount: -6_396,
				cause:
					'California Conservation Corps, 2025-26 capital outlay: the department’s Summary of Projects (3340 PDF p. 7) lists $6,396K for project 0003516 “Residential Center, Greenwood: New Residential Center”, but the FUNDING block under it and the Detail of Appropriations (pp. 7–8; General Fund capital outlay “TOTALS, EXPENDITURES –”) attribute no fund to it, so ebudget’s capital outlay by fund (rwaCntl/capOutlay/3340) and the explorer’s department funding total omit it. Schedule 9 (p. 6, 3340 capital outlay) counts it as General Fund. The explorer’s 3340 program tree shows the project amount as an unreconciled infrastructure line.',
				sources: [
					h.dept('3000', '3340', 7, 'Summary of Projects'),
					h.api('rwaCntl/capOutlay/3340'),
					h.s9(6)
				]
			},
			{
				orgCd: '8570',
				fundType: 'general',
				year: 'cy',
				amount: -983,
				cause:
					'Department of Food and Agriculture, 2025-26 General Fund capital outlay: the department’s Summary of Projects (8570 PDF p. 15, project 0014655 Meadowview Biological Control Office, preliminary plans) and Detail of Appropriations (p. 16, item 301 “$595”) and rwaCntl report $595K; Schedule 9 (p. 14, 8570 capital outlay, General Fund) reports $1,578K.',
				sources: [
					h.dept('8000', '8570', 15, 'Summary of Projects'),
					h.dept('8000', '8570', 16, 'Detail of Appropriations — capital outlay'),
					h.s9(14)
				]
			}
		]
	},
	bsaWithdrawn: ({ Y, withdrawals, bsaFcsSrc, fmtB }) => {
		// Documented: the $12.2B is the 2024 Budget Act's authorization ($5.1B + $7.1B).
		const AUTH = { py: 5_100_000, cy: 7_100_000 };
		const intro = (fy: string, page: number): SourceRef => ({
			label: `California State Budget ${fy} (Enacted Budget Summary) — Introduction`,
			url: `${EBUDGET}/${fy}/pdf/Enacted/BudgetSummary/Introduction.pdf`,
			page
		});
		return {
			summary: `The narrative’s “approximately $12.2 billion” is the 2024 Budget Act’s authorization — $5.1 billion in ${Y.py} and $7.1 billion in ${Y.cy} (2024-25 Enacted Budget Summary, Introduction p. 3; restated in the 2025-26 Enacted Budget Summary, Introduction p. 3). The amounts booked as withdrawals in the BSA fund condition statement are ${fmtB(-withdrawals.py)} and ${fmtB(-withdrawals.cy)}. (The rest of the gap to Schedule 10’s net figure is the 2024-25 true-up deposits, which Schedule 10 nets against the withdrawals — see the “BSA net transfers” check.)`,
			items: [
				{
					label: `${Y.py} BSA withdrawal: booked vs. authorized`,
					amount: -withdrawals.py - AUTH.py,
					cause: `The 2024 Budget Act summary describes a $5.1 billion ${Y.py} withdrawal; every BSA fund condition statement since the 2024 Budget Act books it at ${(-withdrawals.py).toLocaleString('en-US')}K (2024-25 Enacted 9658 FCS p. 1, “(BSA Withdrawal) … -4,926,000”; 2026-27 Enacted 9658 FCS p. 1). The narrative carries the rounded authorization forward.`,
					sources: [
						intro('2024-25', 3),
						intro('2025-26', 3),
						{
							label:
								'9658 Budget Stabilization Account — Fund Condition Statement (2024 Budget Act)',
							url: `${EBUDGET}/2024-25/pdf/Enacted/GovernorsBudget/8000/9658FCS.pdf`,
							page: 1
						},
						bsaFcsSrc
					]
				},
				{
					label: `${Y.cy} BSA withdrawal: booked vs. authorized`,
					amount: -withdrawals.cy - AUTH.cy,
					cause: `Booked at the authorized $7.1 billion.`,
					sources: [intro('2025-26', 3), bsaFcsSrc]
				}
			].filter((i) => i.amount !== 0 || i.label.startsWith(Y.py))
		};
	},
	notes: {
		enacted: [
			'Explorer spending excludes fund 0201 Medical Providers Interim Payment Fund (Health Care Services; ebudget class “federal”): it is financed by General Fund / Federal Trust Fund loans and its expenditures are moved to the regular Budget Act items (Gov. Code 16531.1; DOF Manual of State Funds, fund 0201), and Schedule 9 does not count it. Where ebudget’s expenditures-by-fund API differs from a department’s printed Detail of Appropriations (2026-27 Enacted: 9889 PSSSA, 2025-26 −$3,370,962K in the API vs. −$3,870,962K printed, which matches Schedule 9), the explorer uses the printed figure.'
		]
	},
	externalLinksVerified: true
} satisfies YearData;
