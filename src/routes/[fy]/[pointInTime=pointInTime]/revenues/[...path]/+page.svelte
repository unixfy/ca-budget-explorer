<script lang="ts">
	import type { PageProps } from './$types';
	import TreePage from '#lib/components/TreePage.svelte';
	import NoRevenuePage from '#lib/components/NoRevenuePage.svelte';
	let { data }: PageProps = $props();
</script>

{#if data.trail}
	<TreePage ds={data.ds} tree="revenues" trail={data.trail} detail={data.detail} />
{:else}
	<NoRevenuePage ds={data.ds} tab="Revenue" title="Where the money comes from" />
{/if}
