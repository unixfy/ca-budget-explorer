<script lang="ts">
	/** A revenue view (revenue tree, money flow) of a publication without a revenue statement. */
	import type { Dataset } from '#lib/data/load.ts';
	import PageTab from '#lib/components/atlas/PageTab.svelte';
	import NoRevenueNote from '#lib/components/NoRevenueNote.svelte';

	let { ds, tab, title }: { ds: Dataset; tab: string; title: string } = $props();
</script>

<svelte:head><title>{title} · California Budget Explorer</title></svelte:head>

<PageTab label={tab} />
<h1 class="mt-3 text-4xl font-bold tracking-tight text-balance md:text-5xl">{title}</h1>
<NoRevenueNote {ds} class="mt-3" />
