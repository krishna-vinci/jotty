<script lang="ts">
	import { Star } from "lucide-svelte";
	
	let {
		id = null,
		name,
		isFavorite = false,
		isActive = false,
		href = `/projects/${name}`,
		onToggleFavorite = null
	}: {
		id?: number | null;
		name: string;
		isFavorite?: boolean;
		isActive?: boolean;
		href?: string;
		onToggleFavorite?: ((id: number, fav: boolean) => void) | null;
	} = $props();

	function handleFavoriteClick(e: MouseEvent) {
		e.preventDefault(); // Prevent navigating to href
		e.stopPropagation();
		if (id !== null && onToggleFavorite) {
			onToggleFavorite(id, !isFavorite);
		}
	}
</script>

<a {href} class="relative block h-32 rounded-lg bg-card transition-colors hover:bg-card/80 border-none overflow-hidden group">
	<!-- Active indicator (yellow left border) -->
	{#if isActive}
		<div class="absolute left-0 top-0 bottom-0 w-1 bg-yellow-400"></div>
	{/if}

	<!-- Favorite icon -->
	<button
		onclick={handleFavoriteClick}
		aria-label="Toggle favorite"
		class="absolute top-3 right-3 cursor-pointer p-1 transition-all duration-150 {isFavorite ? 'text-yellow-500 opacity-100' : 'text-muted-foreground/40 opacity-0 group-hover:opacity-100 hover:text-yellow-500'}"
	>
		<Star class="h-5 w-5" fill={isFavorite ? "currentColor" : "none"} strokeWidth={1.8} />
	</button>

	<!-- Project Name -->
	<div class="absolute bottom-4 left-4">
		<h3 class="text-xl text-foreground font-medium">{name}</h3>
	</div>
</a>
