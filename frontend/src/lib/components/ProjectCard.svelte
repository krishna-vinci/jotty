<script lang="ts">
	import { Star } from "lucide-svelte";
	
	export let name: string;
	export let isFavorite: boolean = false;
	export let isActive: boolean = false;
	export let href: string = `/projects/${name}`;
</script>

<a {href} class="relative block h-32 rounded-lg bg-card transition-colors hover:bg-card/80 border-none overflow-hidden">
	<!-- Active indicator (yellow left border) -->
	{#if isActive}
		<div class="absolute left-0 top-0 bottom-0 w-1 bg-yellow-400"></div>
	{/if}

	<!-- Favorite icon -->
	{#if isFavorite}
		<div class="absolute top-3 right-3 text-muted-foreground hover:text-yellow-400">
			<Star class="h-5 w-5" fill="none" />
		</div>
	{/if}

	<!-- Project Name -->
	<div class="absolute bottom-4 left-4">
		<h3 class="text-xl text-foreground font-medium">{name}</h3>
	</div>
</a>
