<script lang="ts">
	/**
	 * How the data is made: every ETL step from the official downloads to this website,
	 * drawn as one cased road with numbered stops (md and up) and written out step by step
	 * so a reader could repeat it by hand. Copy is authored here; URLs come from the dataset.
	 */
	import { CATEGORICAL, CASING, INK } from '#lib/viz/palette.ts';
	import { settings } from '#lib/settings.svelte.ts';

	interface Props {
		/** e.g. https://ebudget.ca.gov/api/budget/e/2026-27 */
		apiBase: string;
		/** e.g. https://ebudget.ca.gov/2026-27/pdf/Enacted/ */
		pdfRoot: string;
		checkCount: number;
	}
	let { apiBase, pdfRoot, checkCount }: Props = $props();

	const tint = $derived(CATEGORICAL[settings.mode]);
	const ink = $derived(INK[settings.mode]);
	const casing = $derived(CASING[settings.mode]);

	type SourceId = 'api' | 'pdf' | 'sched' | 'summary';
	interface Source {
		id: SourceId;
		name: string;
		sub: string;
		x: number;
		w: number;
		about: string;
		links: { label: string; url: string }[];
	}
	const SCHED = (n: number) => `${pdfRoot}BudgetSummary/BS_SCH${n}.pdf`;
	const SOURCES: Source[] = $derived([
		{
			id: 'api',
			name: 'ebudget data service',
			sub: 'one data file per department',
			x: 30,
			w: 230,
			about: `The Department of Finance’s budget site also serves its figures as data you can open in a browser. Every address starts with ${apiBase}/ and ends with a name such as statistics or orgProgram/{org code}. For budgets before 2026-27, the address says “publication” where this one says “budget”.`,
			links: [{ label: 'Agency totals (statistics)', url: `${apiBase}/statistics` }]
		},
		{
			id: 'pdf',
			name: 'Department PDFs',
			sub: 'budget detail, fund statements',
			x: 280,
			w: 200,
			about:
				'Each department has a PDF with its programs, funds and appropriations. Departments that run special funds also publish a second PDF of fund condition statements. For another department, replace the agency and department codes in the address.',
			links: [
				{
					label: 'Department of Education budget detail',
					url: `${pdfRoot}GovernorsBudget/6000/6100.pdf`
				},
				{
					label: 'State Controller fund condition statements',
					url: `${pdfRoot}GovernorsBudget/0010/0840FCS.pdf`
				}
			]
		},
		{
			id: 'sched',
			name: 'Summary schedules',
			sub: 'Schedules 1, 6, 8, 9 and 10',
			x: 500,
			w: 230,
			about: 'The Department of Finance’s summary tables for the whole budget, one PDF each.',
			links: [
				{ label: 'Schedule 1: General Budget Summary', url: SCHED(1) },
				{ label: 'Schedule 6: Population, Employees and Expenditures', url: SCHED(6) },
				{ label: 'Schedule 8: Revenues', url: SCHED(8) },
				{ label: 'Schedule 9: Expenditures', url: SCHED(9) },
				{ label: 'Schedule 10: Fund Condition Statements', url: SCHED(10) }
			]
		},
		{
			id: 'summary',
			name: 'Budget Summary',
			sub: 'chapters and charts',
			x: 750,
			w: 220,
			about:
				'The Governor’s written explanation of the budget. The introduction chapter describes the budget problem and the reserves; the charts PDF has the summary charts.',
			links: [
				{ label: 'Introduction chapter', url: `${pdfRoot}BudgetSummary/Introduction.pdf` },
				{ label: 'Summary charts', url: `${pdfRoot}BudgetSummary/SummaryCharts.pdf` }
			]
		}
	]);
	const tintOf = (id: SourceId) => tint[SOURCES.findIndex((s) => s.id === id)];

	interface Stop {
		name: string;
		short: string;
		x: number;
		reads: SourceId[];
		writes: string[];
		summary: string;
		steps: string[];
		check: string;
	}

	/** Step text markup: `code` and <https://url>. Split into parts so no HTML strings are rendered. */
	const code = (s: string) => '`' + s + '`';
	const link = (url: string) => `<${url}>`;
	const parts = (t: string) =>
		t
			.split(/(`[^`]+`|<https?:[^>]+>)/)
			.filter(Boolean)
			.map((x) =>
				x.startsWith('`')
					? { k: 'code', v: x.slice(1, -1) }
					: x.startsWith('<')
						? { k: 'link', v: x.slice(1, -1) }
						: { k: 'text', v: x }
			);

	const stops: Stop[] = $derived([
		{
			name: 'Spending, department by department',
			short: 'Spending',
			x: 120,
			reads: ['api', 'pdf'],
			writes: [
				'Spending tree',
				'Department pages',
				'Fund balances',
				'Search index',
				'Budget totals'
			],
			summary:
				'Builds the spending tree: agencies, then departments, then programs, then the funds that pay for each program. This is the longest step, because it reads every department on its own.',
			steps: [
				`Open ${link(`${apiBase}/statistics`)}. It lists every agency with its totals. For each agency, open ${code('statistics/{agency code}')} to get its departments. The list also has statewide items with no department page, such as bond debt service; keep them.`,
				`For each department, open ${code('rwaCntl/support/{org code}')} and ${code('rwaCntl/capOutlay/{org code}')}. Together they give the department’s spending by fund. Each fund carries a class letter: G is the General Fund, S a special fund, B a bond fund, F federal, R reimbursements and N nongovernmental cost funds. Fund 0201 is the one exception: it is marked F, but its money is loans that get charged to other items later, so treat it separately.`,
				`Download the department’s PDF from ${code(`${pdfRoot}GovernorsBudget/{agency}/{org}.pdf`)} and find the table “Detail of Appropriations and Adjustments”. If its fund total differs from the data service’s, use the printed figure and write down the difference.`,
				`Build the department’s program tree from ${code('orgProgram/{org code}')} and the PDF’s “Detailed Expenditures by Program”: program, subprogram, element, then one row per fund. If the rows don’t add up to the fund total, add a row for the remainder so the tree still sums.`,
				'Take reimbursements, nongovernmental cost funds and fund 0201 out of every total. Reimbursements are one department paying another, so the money was already counted where it started. Nongovernmental cost funds are money the State holds for others, like university fees or pension trust funds. Keep these amounts beside the tree, marked as excluded, so they stay visible.',
				'Add departments into agencies and agencies into the statewide total. Every amount is in thousands of dollars, for three years: the year just finished, the current year and the budget year.'
			],
			check:
				'We compare the sum of departments with the agency totals from statistics, for the General Fund, special funds, bond funds and all funds.'
		},
		{
			name: 'Revenue, and where it flows',
			short: 'Revenue and flows',
			x: 270,
			reads: ['sched', 'pdf', 'api'],
			writes: ['Revenue tree', 'Money-flow chart'],
			summary:
				'Builds the revenue tree from the Department of Finance’s revenue schedule, splits special-fund revenue by fund, and draws the flow from taxes to funds to agencies.',
			steps: [
				`Download Schedule 8, “Comparative Statement of Revenues”: ${link(`${pdfRoot}BudgetSummary/BS_SCH8.pdf`)}. Each line is one revenue source with an official code, and General Fund, special fund and total columns for each of the three years. Lines are grouped as major taxes, minor revenues, and transfers and loans.`,
				'Start two branches, one for the General Fund and one for special funds. Under each, put the groups from Schedule 8, then each source with its amount from that branch’s column. Skip a source that is zero in all three years.',
				`Schedule 10 (“Summary of Fund Condition Statements”, ${code('BS_SCH10.pdf')}) lists every special fund. A fund condition statement is a fund’s own balance sheet: starting balance, revenue by code, spending, ending balance. Each department that runs funds publishes them in ${code('{agency}/{org}FCS.pdf')}. Match each revenue code in those statements to the Schedule 8 line with the same code, and list the funds under that line. Whatever the statements don’t account for goes in a row called “Other / not itemized by fund”.`,
				'For the flow chart, connect revenue sources to the General Fund and special funds (Schedule 8), then fund types to agencies (Schedule 9, “Comparative Statement of Expenditures”). When a fund spends more than it takes in, the gap is a draw from its balance, taken from Schedule 1 and Schedule 10.'
			],
			check:
				'For every special fund, we compare the statement’s “Total Revenues, Transfers, and Other Adjustments” with that fund’s line in Schedule 10.'
		},
		{
			name: 'Merge revenue into the summary',
			short: 'Merge',
			x: 420,
			reads: [],
			writes: ['Revenue added to', 'totals and search'],
			summary:
				'Step 1 produces the budget totals shown across the site and the search index, but only for spending. This step adds revenue to both. It downloads nothing.',
			steps: [
				'Copy the revenue tree’s total, and its split by fund type, into the budget totals.',
				'Add the revenue sources and notes to the summary, skipping any source already listed.',
				'In the search index, delete every revenue entry and add one entry for each revenue line, so running it twice gives the same result.'
			],
			check: 'It stops with an error if the revenue step hasn’t run.'
		},
		{
			name: 'Spending by what it pays for',
			short: 'By type',
			x: 570,
			reads: ['sched'],
			writes: ['Spending by type'],
			summary:
				'The budget has no official “type of payment” field, so this step sorts every fund row from step 1 into 17 plain-language groups (K-12 schools, health care, pensions and so on) using a written list of rules.',
			steps: [
				`Start from the written rule list: 102 rules, in order. A rule names one or more department codes, and can also name a pattern in the program’s name and whether the money is state operations, local assistance or capital outlay.`,
				'Take each fund row from every department’s program tree. Go down the rules and stop at the first one that matches. The last rules are catch-alls by agency, so every row lands somewhere, and only once.',
				'Write down which rule placed each row, so anyone can audit a placement later.',
				'Arrange the rows as group, then type of payment, then department, then program, and add them up.'
			],
			check:
				'The total must equal the spending total from step 1 exactly. We also compare the split into state operations, local assistance and capital outlay with Schedule 9.'
		},
		{
			name: 'Check it all against the State’s tables',
			short: 'Checks',
			x: 720,
			reads: ['sched', 'summary', 'api'],
			writes: ['Checks on this page'],
			summary: `Runs the ${checkCount} checks listed on this page and writes the General Fund bridge, reserves and the budget-problem story that appear above.`,
			steps: [
				`Download Schedule 1, “General Budget Summary” (${code('BS_SCH1.pdf')}). For the General Fund in each year it gives the starting balance, revenues and transfers, spending, and the ending balance, split into reserves.`,
				'Do the arithmetic for each year: starting balance plus revenues and transfers, minus spending, should equal the ending balance. The ending balance should equal the encumbrance reserve plus the SFEU, the General Fund’s rainy-day cushion for the year. Each year’s ending balance should be the next year’s starting balance.',
				'Compare across tables: Schedule 1’s General Fund revenue with Schedule 8’s total, Schedule 1’s spending with Schedule 9’s, and the special-fund and reserve balances with Schedule 10.',
				`Compare this explorer’s own totals (General, special, bond and federal spending) with Schedule 9, and the official “all funds” total from ${code('statistics')} with state, federal and excluded funds added together.`,
				`Read the Budget Summary’s introduction chapter (listed by ${code('budgetSummaryChapter')}) and quote its figures for reserves and the budget problem word for word. Compare each with the tables. A few figures exist only as images in ${code('SummaryCharts.pdf')}; we typed those in by hand and mark them that way.`,
				'For every check, record the expected figure, the figure found, and the difference. A difference within the rounding of the printed figure is a match. A larger difference counts as explained only when documented causes account for all of it; otherwise it’s reported as unexplained. Nothing is adjusted to make a check pass.'
			],
			check:
				'This step is the check. Its results are the list under “Every check”, higher up this page.'
		},
		{
			name: 'List every source',
			short: 'Source list',
			x: 860,
			reads: [],
			writes: ['Data sources page'],
			summary:
				'Builds the data sources page: every publication behind this dataset, how many figures cite it, and how large it is. It downloads nothing.',
			steps: [
				'Go through everything the steps above produced and collect each “source” link attached to a figure. Count how many figures cite each one.',
				'Go through the saved downloads and count files, bytes and PDF pages for each source.',
				'Add the official publications this explorer does not use, from a hand-written list, so the page also shows what was left out.'
			],
			check: 'It stops with an error if the other steps haven’t run.'
		}
	]);

	// Overview geometry (viewBox units)
	const ROAD_Y = 170;
	const SRC_Y = 26;
	const SRC_H = 54;
	/** Feeder roads: one per (source, stop) pair, spread along the source block's bottom edge. */
	const feeders = $derived(
		SOURCES.flatMap((s) => {
			const to = stops.filter((st) => st.reads.includes(s.id));
			return to.map((st, i) => {
				const sx = s.x + (s.w * (i + 1)) / (to.length + 1);
				const y0 = SRC_Y + SRC_H;
				const y1 = ROAD_Y - 16;
				return {
					key: `${s.id}-${st.x}`,
					id: s.id,
					d: `M${sx} ${y0} C${sx} ${y0 + 45} ${st.x} ${y1 - 45} ${st.x} ${y1}`
				};
			});
		})
	);
</script>

{#snippet rich(t: string)}
	{#each parts(t) as x, i (i)}
		{#if x.k === 'code'}<code>{x.v}</code>{:else if x.k === 'link'}<a
				class="break-all text-primary"
				href={x.v}
				target="_blank"
				rel="noopener noreferrer">{x.v}</a
			>{:else}{x.v}{/if}
	{/each}
{/snippet}

<section id="how-made" class="mt-12 border-t border-base-content pt-6" aria-labelledby="how-h">
	<h2 id="how-h" class="text-2xl font-bold">How these numbers are made</h2>
	<p class="mt-2 max-w-[68ch] leading-relaxed text-base-content/85">
		Every figure in this explorer comes out of six steps, run in order. Each step reads official
		publications or what the earlier steps built, and saves its results as data files the website
		reads. Each step is written out below in enough detail that you could repeat it with a browser,
		a PDF reader and a spreadsheet.
	</p>

	<!-- Overview: sources feed numbered steps along one road to the website (wide screens) -->
	<figure class="mt-6 hidden md:block">
		<svg
			viewBox="0 0 1000 306"
			class="w-full"
			role="img"
			aria-labelledby="how-svg-t"
			style="font-family: var(--font-map)"
		>
			<title id="how-svg-t">
				Four kinds of official publication feed six numbered steps, which run in order and end at
				the website.
			</title>

			<!-- feeders: cased tinted lines, under everything -->
			{#each feeders as f (f.key)}
				<path d={f.d} fill="none" stroke="var(--color-base-content)" stroke-width="7" />
				<path d={f.d} fill="none" stroke={tintOf(f.id)} stroke-width="4" />
			{/each}

			<!-- sources as tinted, cased blocks; each links to its entry in the list below -->
			<text
				x="30"
				y="15"
				font-size="12"
				font-weight="700"
				fill={ink.secondary}
				style="text-transform: uppercase; letter-spacing: 0.06em"
				>Sources, all published on ebudget.ca.gov</text
			>
			{#each SOURCES as s, i (s.id)}
				<a href="#how-src-{s.id}" class="how-src">
					<rect
						x={s.x}
						y={SRC_Y}
						width={s.w}
						height={SRC_H}
						fill={tint[i]}
						stroke={casing}
						stroke-width="2"
					/>
					<text
						x={s.x + 10}
						y={SRC_Y + 22}
						fill={ink.primary}
						font-size="14"
						font-weight="700"
						style="text-transform: uppercase; letter-spacing: 0.05em">{s.name}</text
					>
					<text x={s.x + 10} y={SRC_Y + 41} fill={ink.primary} font-size="12.5">{s.sub}</text>
				</a>
			{/each}

			<!-- the main road: one cased street from the first step to the website -->
			<line
				x1="40"
				y1={ROAD_Y}
				x2="905"
				y2={ROAD_Y}
				stroke="var(--color-base-content)"
				stroke-width="16"
			/>
			<line x1="40" y1={ROAD_Y} x2="905" y2={ROAD_Y} stroke={ink.surface} stroke-width="10" />

			<!-- terminus -->
			<rect x="905" y={ROAD_Y - 20} width="80" height="40" fill="var(--color-base-content)" />
			<text
				x="945"
				y={ROAD_Y + 5}
				text-anchor="middle"
				fill="var(--color-base-100)"
				font-size="13"
				font-weight="700"
				style="text-transform: uppercase; letter-spacing: 0.06em">Website</text
			>

			<!-- stops -->
			{#each stops as st, i (st.x)}
				<a href="#how-step-{i + 1}" class="how-stop">
					<circle
						cx={st.x}
						cy={ROAD_Y}
						r="16"
						stroke="var(--color-base-content)"
						stroke-width="2.5"
					/>
					<text
						x={st.x}
						y={ROAD_Y + 5.5}
						text-anchor="middle"
						font-size="15"
						font-weight="700"
						fill={ink.primary}
						class="tabular-nums">{i + 1}</text
					>
					<text
						x={st.x}
						y={ROAD_Y + 38}
						text-anchor="middle"
						font-size="13"
						font-weight="700"
						fill={ink.primary}
						style="text-transform: uppercase; letter-spacing: 0.05em">{st.short}</text
					>
				</a>
				{#each st.writes as w, j (w)}
					<text
						x={st.x}
						y={ROAD_Y + 58 + j * 15}
						text-anchor="middle"
						font-size="12"
						fill={ink.secondary}>{w}</text
					>
				{/each}
			{/each}
		</svg>
		<figcaption class="mt-2 text-xs text-base-content/75">
			Each colored box is a source; select one to see links to the originals. The colored lines show
			which sources each step reads, and the words under each number say what that step produces.
			Select a number to jump to its instructions.
		</figcaption>
	</figure>

	<!-- The sources, each with links to the public originals (all widths) -->
	<section class="atlas-inset mt-6 p-4 text-sm leading-relaxed" aria-labelledby="how-src-h">
		<h3 id="how-src-h" class="font-semibold">Where the data comes from</h3>
		<p class="mt-1 max-w-[68ch]">
			Everything is public on {@render rich(link('https://ebudget.ca.gov'))}, the Department of
			Finance’s budget site. There are four kinds of source. Amounts are in thousands of dollars
			throughout.
		</p>
		<ul class="mt-3 grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
			{#each SOURCES as s (s.id)}
				<li id="how-src-{s.id}" class="how-src-item scroll-mt-24">
					<h4 class="flex items-center gap-2 font-semibold">
						<svg aria-hidden="true" viewBox="0 0 24 14" class="h-3.5 w-6 shrink-0">
							<rect
								x="1"
								y="1"
								width="22"
								height="12"
								fill={tintOf(s.id)}
								stroke="currentColor"
								stroke-width="2"
							/>
						</svg>
						Source: {s.name}
					</h4>
					<p class="mt-1 text-base-content/85">{s.about}</p>
					<ul class="mt-1.5 space-y-1">
						{#each s.links as l (l.url)}
							<li>
								<a class="text-primary" href={l.url} target="_blank" rel="noopener noreferrer"
									>{l.label}</a
								>
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ul>
	</section>

	<ol class="mt-8 max-w-4xl">
		{#each stops as st, i (st.x)}
			<li id="how-step-{i + 1}" class="how-step relative grid grid-cols-[2.5rem_1fr] gap-x-4 pb-8">
				<span class="how-road" aria-hidden="true"></span>
				<span
					class="map-label relative z-10 flex size-10 items-center justify-center rounded-full border-[2.5px] border-base-content bg-base-100 font-bold tabular-nums"
					aria-hidden="true">{i + 1}</span
				>
				<div class="min-w-0 pt-1.5">
					<h3 class="text-lg leading-snug font-bold">
						<span class="sr-only">Step {i + 1}: </span>{st.name}
					</h3>
					<p class="mt-1 max-w-[68ch] leading-relaxed text-base-content/85">{st.summary}</p>
					<ol class="mt-3 max-w-[68ch] list-decimal space-y-2 pl-5 text-sm leading-relaxed">
						{#each st.steps as s, j (j)}<li>{@render rich(s)}</li>{/each}
					</ol>
					<p class="mt-3 max-w-[68ch] text-sm leading-relaxed">
						<span class="font-semibold">How it’s checked:</span>
						{st.check}
					</p>
				</div>
			</li>
		{/each}
		<li class="how-step relative grid grid-cols-[2.5rem_1fr] gap-x-4">
			<span
				class="map-label relative z-10 flex h-10 w-10 items-center justify-center bg-base-content text-xs text-base-100"
				aria-hidden="true">Site</span
			>
			<div class="min-w-0 pt-1.5">
				<h3 class="text-lg leading-snug font-bold">The website reads the files</h3>
				<p class="mt-1 max-w-[68ch] leading-relaxed text-base-content/85">
					The site keeps one set of data files for each budget. When you open a page, the site
					fetches only the files that page needs and keeps them for the rest of your visit. It does
					no budget arithmetic of its own beyond adding up what the files contain.
				</p>
			</div>
		</li>
	</ol>
</section>

<style>
	/* The vertical road joining the numbered steps: a cased street, like the overview's. */
	.how-road {
		position: absolute;
		top: 1.25rem;
		bottom: -1.25rem;
		left: calc(1.25rem - 6px);
		width: 12px;
		background: var(--color-base-100);
		border-inline: 2.5px solid var(--color-base-content);
	}
	.how-stop circle {
		fill: var(--color-base-100);
	}
	.how-stop:hover circle,
	.how-stop:focus-visible circle {
		fill: var(--color-secondary);
	}
	.how-stop:focus-visible,
	.how-src:focus-visible {
		outline: none;
	}
	.how-src:hover rect,
	.how-src:focus-visible rect {
		stroke-width: 4;
	}
	.how-src-item:target h4 {
		background: var(--color-secondary);
		color: var(--color-secondary-content);
	}
	.how-step:target > span:nth-child(2) {
		background: var(--color-secondary);
		color: var(--color-secondary-content);
	}
	code {
		font-size: 0.85em;
		overflow-wrap: anywhere;
	}
</style>
