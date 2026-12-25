<script lang="ts">
	/** Shown where revenue would be, for a publication without a revenue statement (the May Revision). */
	import type { Dataset } from '#lib/data/load.ts';
	import { withRevenueStatement } from '#lib/data/manifest.ts';
	import { POINT_IN_TIME_LABELS } from '#lib/data/schema.ts';
	import { routes } from '#lib/paths.ts';

	let { ds, class: klass = '' }: { ds: Dataset; class?: string } = $props();
	const others = $derived(withRevenueStatement(ds.manifest, ds.fy));
</script>

<div class="max-w-prose {klass}">
	<p class="text-base-content/80">
		The May Revision doesn’t include a revenue statement, the Department of Finance’s table of where
		the State’s money comes from. It updates the Governor’s Budget spending plan; revenue figures
		are published with the Governor’s Budget and the enacted budget.
	</p>
	{#if others.length}
		<ul class="mt-3 space-y-1">
			{#each others as d (d.pointInTime)}
				<li>
					<a class="text-primary" href={routes.tree(d.fiscalYear, d.pointInTime, 'revenues')}
						>Revenue in the {d.fiscalYear} {POINT_IN_TIME_LABELS[d.pointInTime]}</a
					>
				</li>
			{/each}
		</ul>
	{/if}
</div>
