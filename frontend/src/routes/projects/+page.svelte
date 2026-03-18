<script lang="ts">
	import ProjectCard from "$lib/components/ProjectCard.svelte";
	import { Checkbox } from "$lib/components/ui/checkbox";
	import { Button } from "$lib/components/ui/button";
	import { Filter, Plus } from "lucide-svelte";
	import type { PageData } from "./$types";

	let { data }: { data: PageData } = $props();

	let showArchived = $state(false);
	let allProjects = $derived(data.projects || []);
</script>

<svelte:head>
	<title>Projects - Jotty</title>
</svelte:head>

<div class="space-y-6">
	<div class="flex items-center justify-between">
		<div class="flex items-center gap-2">
			<Checkbox id="showArchived" bind:checked={showArchived} />
			<label for="showArchived" class="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 text-foreground cursor-pointer">
				Show Archived
			</label>
		</div>

		<div class="flex items-center gap-3">
			<Button variant="default" class="bg-blue-600 hover:bg-blue-700 text-white gap-2">
				<Filter class="h-4 w-4" /> NEW SAVED FILTER
			</Button>
			<Button variant="default" class="bg-blue-600 hover:bg-blue-700 text-white gap-2">
				<Plus class="h-4 w-4" /> NEW PROJECT
			</Button>
		</div>
	</div>

	<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
		<ProjectCard 
			name="Inbox"
			isFavorite={true}
			isActive={false}
		/>
		{#each allProjects as project}
			<ProjectCard 
				name={project.name}
				isFavorite={false}
				isActive={false}
			/>
		{/each}
	</div>
</div>
