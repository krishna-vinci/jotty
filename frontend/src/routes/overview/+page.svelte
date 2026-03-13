<script lang="ts">
	import TaskInput from "$lib/components/TaskInput.svelte";
	import ProjectCard from "$lib/components/ProjectCard.svelte";
	import * as Card from "$lib/components/ui/card/index.js";
	import { Star, Check } from "lucide-svelte";
	import type { ParsedTask } from "$lib/quick-add-parser";
	import type { PageData } from "./$types";
	import { authInit } from "$lib/auth-fetch";

	let { data }: { data: PageData } = $props();

	let projects = $derived(data.projects || []);
	let tasks = $state(data.tasks || []);
	let hoveredTaskId = $state<number | null>(null);

	$effect(() => {
		tasks = data.tasks || [];
	});

	let sortedTasks = $derived([...tasks].sort((a, b) => {
		const aCompleted = a.status === 'completed';
		const bCompleted = b.status === 'completed';
		if (aCompleted && !bCompleted) return 1;
		if (!aCompleted && bCompleted) return -1;
		return 0;
	}));

	async function handleTaskAdd(task: ParsedTask) {
		try {
			let projectId = null;
			if (task.project) {
				const p = projects.find((p: any) => p.name.toLowerCase() === task.project?.toLowerCase());
				if (p) projectId = p.id;
			}

			const res = await fetch("/v1/tasks", authInit({
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					content: task.title,
					project_id: projectId,
				})
			}));

			if (res.ok) {
				const newTask = await res.json();
				tasks = [newTask, ...tasks];
			} else {
				console.error("Failed to add task", await res.text());
			}
		} catch (error) {
			console.error("Error creating task:", error);
		}
	}

	async function handleTaskCheck(taskId: number, checked: boolean) {
		const idx = tasks.findIndex((t: any) => t.id === taskId);
		if (idx === -1) return;

		const originalStatus = tasks[idx].status;
		const newStatus = checked ? 'completed' : 'pending';

		tasks = tasks.map((t: any) =>
			t.id === taskId ? { ...t, status: newStatus } : t
		);

		try {
			const res = await fetch(`/v1/tasks/${taskId}`, authInit({
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: newStatus })
			}));
			if (!res.ok) {
				tasks = tasks.map((t: any) =>
					t.id === taskId ? { ...t, status: originalStatus } : t
				);
			}
		} catch (e) {
			tasks = tasks.map((t: any) =>
				t.id === taskId ? { ...t, status: originalStatus } : t
			);
		}
	}

	async function handleFavorite(taskId: number, fav: boolean) {
		tasks = tasks.map((t: any) =>
			t.id === taskId ? { ...t, is_favorite: fav } : t
		);
		await fetch(`/v1/tasks/${taskId}`, authInit({
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ is_favorite: fav })
		}));
	}
</script>

<svelte:head>
	<title>Overview - Jotty</title>
</svelte:head>

<div class="space-y-8">
	<!-- Add Task Input -->
	<Card.Root class="w-full border-none shadow-none bg-card/40">
		<Card.Content class="p-2 pb-2">
			<TaskInput onAdd={handleTaskAdd} />
		</Card.Content>
	</Card.Root>

	<!-- Current Tasks -->
	<section>
		<Card.Root class="w-full border-none shadow-sm dark:shadow-[0_2px_8px_rgba(0,0,0,0.2)] bg-card/60">
			<Card.Content class="p-5 pb-4">
				<h2 class="text-[15px] font-semibold text-card-foreground mb-3 ml-1">
					Current Tasks
				</h2>

				<ul class="max-h-[440px] overflow-y-auto flex flex-col gap-0.5 m-0 p-0 list-none">
					{#each sortedTasks as task (task.id)}
						{@const projectName = task.project_id
							? projects.find((p: any) => p.id === task.project_id)?.name ?? "Inbox"
							: "Inbox"}
						{@const isCompleted = task.status === 'completed'}
						{@const isStarred = task.is_favorite ?? false}
						{@const isHovered = hoveredTaskId === task.id}

						<li
							onmouseenter={() => hoveredTaskId = task.id}
							onmouseleave={() => hoveredTaskId = null}
							class="group flex items-center gap-3 px-3.5 py-2.5 rounded-lg transition-all duration-150 cursor-default
								{isCompleted ? 'opacity-50' : 'opacity-100'}
								{isHovered ? 'bg-accent/80 shadow-[0_1px_8px_rgba(0,0,0,0.08)] z-10' : 'bg-transparent shadow-none z-0'} relative"
						>
							<!-- Checkbox (Using pure tailwind classes to avoid inline style variable issues) -->
							<button
								onclick={() => handleTaskCheck(task.id, !isCompleted)}
								aria-label="Toggle task"
								class="shrink-0 flex items-center justify-center w-4 h-4 rounded-[4px] border-[1.5px] transition-all duration-150
									{isCompleted 
										? 'bg-primary border-primary text-primary-foreground' 
										: 'bg-transparent border-muted-foreground/50 hover:border-muted-foreground'}"
							>
								{#if isCompleted}
									<Check size={10} strokeWidth={3} class="text-primary-foreground w-2.5 h-2.5" />
								{/if}
							</button>

							<!-- Badge -->
							<span class="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md border 
								{isCompleted 
									? 'border-amber-500/20 text-amber-600/50 bg-amber-500/10' 
									: 'border-amber-500/40 text-amber-700 dark:text-amber-500 bg-amber-500/15'}">
								{projectName}
							</span>

							<!-- Task text -->
							<span class="flex-1 text-[13.5px] leading-relaxed
								{isCompleted ? 'text-muted-foreground line-through' : 'text-card-foreground'}">
								{task.content}
							</span>

							<!-- Star -->
							<button
								onclick={() => handleFavorite(task.id, !isStarred)}
								aria-label="Toggle star"
								class="shrink-0 flex items-center p-0.5 border-none bg-transparent cursor-pointer transition-all duration-150
									{isStarred ? 'text-amber-500 opacity-100' : 'text-muted-foreground/60 opacity-0 group-hover:opacity-100'}"
							>
								<Star size={14} fill={isStarred ? "currentColor" : "none"} strokeWidth={1.8} />
							</button>
						</li>
					{/each}

					{#if tasks.length === 0}
						<li class="py-10 text-center text-muted-foreground text-sm">
							No tasks yet. Enjoy your day!
						</li>
					{/if}
				</ul>
			</Card.Content>
		</Card.Root>
	</section>

	<!-- Last Viewed Projects -->
	<section>
		<h2 class="text-base font-semibold mb-3 text-foreground tracking-wide">Last viewed</h2>
		<div class="grid grid-cols-2 gap-4">
			<ProjectCard name="Inbox" isFavorite={true} isActive={false} />
			{#if projects.length > 0}
				<ProjectCard name={projects[0].name} isFavorite={false} isActive={false} />
			{:else}
				<Card.Root class="h-32 flex items-end p-4">
					<p class="text-muted-foreground text-sm">No projects yet</p>
				</Card.Root>
			{/if}
		</div>
	</section>

	<!-- All Projects -->
	<section>
		<h2 class="text-base font-semibold mb-3 text-foreground tracking-wide">Projects</h2>
		<div class="grid grid-cols-2 gap-4">
			{#each projects.slice(0, 4) as project}
				<ProjectCard name={project.name} isFavorite={false} isActive={false} />
			{/each}
			{#if projects.length === 0}
				<Card.Root class="h-32 col-span-2 flex items-center justify-center">
					<p class="text-muted-foreground text-sm">Create a project to get started</p>
				</Card.Root>
			{/if}
		</div>
	</section>
</div>
