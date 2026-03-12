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

<div class="flex items-start justify-between py-3 px-4 hover:bg-muted/30 transition-colors group/row rounded-md gap-3">
	<div class="flex items-start gap-3 min-w-0 flex-1">
		<div class="pt-0.5 flex-shrink-0">
			<Checkbox checked={checked} onCheckedChange={handleCheckedChange} class="h-5 w-5 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground border-muted-foreground/30" />
		</div>
		
		<div class="flex flex-col gap-1 min-w-0 flex-1">
			<p class="text-foreground text-sm font-medium leading-snug break-words whitespace-normal {checked ? 'line-through text-muted-foreground' : ''}">
				{title}
			</p>
			
			<div class="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
				{#if projectName}
					<span class="flex items-center gap-1.5 bg-muted/50 px-1.5 py-0.5 rounded-sm whitespace-nowrap">
						<span class="w-2 h-2 rounded-full flex-shrink-0 {projectColor}"></span>
						<span class="truncate max-w-[120px]">{projectName}</span>
					</span>
				{/if}
				
				{#if isRecurring}
					<span class="flex items-center gap-1 bg-muted/30 px-1 py-0.5 rounded-sm" title="Recurring task">
						<RefreshCw class="h-3 w-3" />
					</span>
				{/if}
				
				{#if dueDateStr}
					<span class="flex-shrink-0 text-red-500 font-medium">Due {dueDateStr}</span>
				{/if}
			</div>
		</div>
	</div>

	<!-- Favorite icon toggle on the right -->
	<button onclick={toggleFavorite} class="focus:outline-none {isFavorite ? 'text-orange-400' : 'text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-orange-400'}">
		<Star class="h-4 w-4" fill={isFavorite ? "currentColor" : "none"} />
	</button>
</div>
