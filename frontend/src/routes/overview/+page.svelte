<script lang="ts">
	import TaskInput from "$lib/components/TaskInput.svelte";
	import ProjectCard from "$lib/components/ProjectCard.svelte";
	import TaskRow from "$lib/components/TaskRow.svelte";
	import * as Card from "$lib/components/ui/card/index.js";
	import type { ParsedTask } from "$lib/quick-add-parser";
	import type { PageData } from "./$types";
	import { authInit } from "$lib/auth-fetch";

	let { data }: { data: PageData } = $props();

	let projects = $derived(data.projects || []);
	let tasks = $state(data.tasks || []);

	$effect(() => {
		tasks = data.tasks || [];
	});

	let sortedTasks = $derived([...tasks].sort((a, b) => {
		const aCompleted = a.status === 'completed';
		const bCompleted = b.status === 'completed';
		if (aCompleted && !bCompleted) return 1;
		if (!aCompleted && bCompleted) return -1;
		// Keep original order for same status
		return 0;
	}));

	async function handleTaskAdd(task: ParsedTask) {
		try {
			// Find project id if mentioned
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

	async function handleTaskCheck(task: any, checked: boolean) {
		const originalStatus = task.status;
		task.status = checked ? 'completed' : 'pending';
		tasks = [...tasks]; // trigger reactivity

		try {
			const res = await fetch(`/v1/tasks/${task.id}`, authInit({
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: task.status })
			}));
			if (!res.ok) {
				task.status = originalStatus;
				tasks = [...tasks];
			}
		} catch (e) {
			task.status = originalStatus;
			tasks = [...tasks];
		}
	}
</script>

<svelte:head>
	<title>Overview - Jotty</title>
</svelte:head>

<div class="space-y-10">
	<!-- Add Task Input -->
	<Card.Root class="w-full border-none shadow-none bg-card/40">
		<Card.Content class="p-2 pb-2">
			<TaskInput onAdd={handleTaskAdd} />
		</Card.Content>
	</Card.Root>

	<!-- Current Tasks -->
	<section>
		<h2 class="text-2xl font-semibold mb-4 text-foreground">Current Tasks</h2>
		<Card.Root class="w-full min-h-[300px] overflow-hidden border-none shadow-none bg-card/40">
			<Card.Content class="p-2 pb-2">
				<div class="flex flex-col gap-0.5">
					{#each sortedTasks as task}
						<TaskRow
							title={task.content}
							projectName={task.project_id ? projects.find((p: any) => p.id === task.project_id)?.name : "Inbox"}
							isFavorite={false}
							dueDateStr={null}
							isRecurring={false}
							projectColor={task.project_id ? "bg-yellow-400" : "bg-slate-400"}
							checked={task.status === 'completed'}
							onCheckedChange={(v) => handleTaskCheck(task, v)}
						/>
					{/each}
				</div>
				
				{#if tasks.length === 0}
					<div class="py-10 text-center text-muted-foreground">
						No tasks yet. Enjoy your day!
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	</section>

	<!-- Last viewed projects -->
	<section>
		<h2 class="text-2xl font-semibold mb-4 text-foreground">Last viewed</h2>
		<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
			<ProjectCard 
				name="Inbox"
				isFavorite={true}
				isActive={false}
			/>
			{#each projects.slice(0, 4) as project}
				<ProjectCard 
					name={project.name}
					isFavorite={false}
					isActive={false}
				/>
			{/each}
		</div>
	</section>
</div>
