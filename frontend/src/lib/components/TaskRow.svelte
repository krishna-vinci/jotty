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
		checked = $bindable(false),
		onCheckedChange = undefined
	}: {
		title: string;
		projectName?: string | null;
		isFavorite?: boolean;
		dueDateStr?: string | null;
		isRecurring?: boolean;
		projectColor?: string;
		checked?: boolean;
		onCheckedChange?: (v: boolean) => void;
	} = $props();

	function toggleFavorite() {
		isFavorite = !isFavorite;
	}
	
	function handleCheckedChange(v: boolean) {
		checked = v;
		if (onCheckedChange) onCheckedChange(v);
	}
</script>

<div class="flex items-center justify-between py-3 px-4 hover:bg-muted/30 transition-colors group/row rounded-md">
	<div class="flex items-center gap-4">
		<Checkbox checked={checked} onCheckedChange={handleCheckedChange} class="h-5 w-5 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground border-muted-foreground/30" />
		
		<div class="flex items-center gap-2">
			{#if projectName}
				<div class="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/50 px-1.5 py-0.5 rounded-sm">
					<span class="w-2 h-2 rounded-full {projectColor}"></span>
					{projectName}
				</div>
			{/if}
			
			<span class="text-foreground text-sm font-medium {checked ? 'line-through text-muted-foreground' : ''}">
				{title}
			</span>
			
			{#if isRecurring}
				<RefreshCw class="h-3.5 w-3.5 text-muted-foreground" />
			{/if}
			
			{#if dueDateStr}
				<span class="text-red-500 text-xs italic ml-1">- Due {dueDateStr}</span>
			{/if}
		</div>
	</div>

	<!-- Favorite icon toggle on the right -->
	<button onclick={toggleFavorite} class="focus:outline-none {isFavorite ? 'text-orange-400' : 'text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-orange-400'}">
		<Star class="h-4 w-4" fill={isFavorite ? "currentColor" : "none"} />
	</button>
</div>
