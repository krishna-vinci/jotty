<script lang="ts">
	import { Checkbox } from "$lib/components/ui/checkbox";
	import { Star, RefreshCw } from "lucide-svelte";
	
	let {
		title,
		projectName = null,
		isFavorite = false,
		dueDateStr = null,
		isRecurring = false,
		projectColor = "bg-yellow-400",
		checked = false,
		onCheckedChange = undefined,
		onFavorite = undefined,
	}: {
		title: string;
		projectName?: string | null;
		isFavorite?: boolean;
		dueDateStr?: string | null;
		isRecurring?: boolean;
		projectColor?: string;
		checked?: boolean;
		onCheckedChange?: (v: boolean) => void;
		onFavorite?: (v: boolean) => void;
	} = $props();

	function toggleFavorite() {
		if (onFavorite) onFavorite(!isFavorite);
	}

	function handleFavoriteClick(event: MouseEvent) {
		event.stopPropagation();
		toggleFavorite();
	}
	
	function handleCheckedChange(v: boolean) {
		if (onCheckedChange) onCheckedChange(v);
	}

	function stopEventPropagation(event: MouseEvent) {
		event.stopPropagation();
	}

	function stopKeyboardPropagation(event: KeyboardEvent) {
		event.stopPropagation();
	}
</script>

<div class="flex items-center gap-3 py-1.5 px-3 hover:bg-muted/30 transition-colors group/row">
	<Checkbox
		checked={checked}
		onCheckedChange={handleCheckedChange}
		onclick={stopEventPropagation}
		onkeydown={stopKeyboardPropagation}
		class="h-4 w-4 flex-shrink-0 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground border-muted-foreground/40 rounded-sm"
	/>

	<div class="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
		{#if projectName}
			<span class="flex items-center gap-1 text-xs text-muted-foreground flex-shrink-0 font-medium">
				<span class="w-2 h-2 rounded-full flex-shrink-0 {projectColor}"></span>
				<span class="max-w-[80px] truncate">{projectName}</span>
			</span>
		{/if}

		<span class="text-foreground text-sm leading-relaxed min-w-0 truncate {checked ? 'line-through text-muted-foreground' : ''}">
			{title}
		</span>

		{#if isRecurring}
			<RefreshCw class="h-3 w-3 text-muted-foreground flex-shrink-0" />
		{/if}

		{#if dueDateStr}
			<span class="text-red-500 text-xs flex-shrink-0 font-medium italic">- {dueDateStr}</span>
		{/if}
	</div>

	<button
		onclick={handleFavoriteClick}
		onkeydown={stopKeyboardPropagation}
		class="flex-shrink-0 focus:outline-none transition-colors {isFavorite ? 'text-orange-400' : 'text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-orange-400'}"
	>
		<Star class="h-4 w-4" fill={isFavorite ? "currentColor" : "none"} />
	</button>
</div>
