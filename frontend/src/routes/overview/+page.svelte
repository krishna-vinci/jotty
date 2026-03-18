<script lang="ts">
	import TaskInput from "$lib/components/TaskInput.svelte";
	import ProjectCard from "$lib/components/ProjectCard.svelte";
	import * as Card from "$lib/components/ui/card/index.js";
	import { Star } from "lucide-svelte";
	import { Checkbox } from "$lib/components/ui/checkbox";
	import type { ParsedTask } from "$lib/quick-add-parser";
	import type { PageData } from "./$types";
	import TaskDetails from "$lib/components/TaskDetails/TaskDetails.svelte";
	import * as Dialog from "$lib/components/ui/dialog/index.js";
	import { authInit } from "$lib/auth-fetch";

	let { data }: { data: PageData } = $props();

	let projects = $state<any[]>(data.projects || []);
	let tasks = $state<any[]>(data.tasks || []);
	
	$effect(() => {
		projects = data.projects || [];
		if (data.tasks) {
			tasks = data.tasks;
		}
	});
	let hoveredTaskId = $state<number | null>(null);

	let selectedTask = $state<any>(null);
	let isTaskDetailsOpen = $state(false);
	let allLabels = $state<any[]>([]);
	let allUsers = $state<any[]>([]);

	// Function to fetch labels and users for the task details
	async function loadMetadata() {
		try {
			const [labelsRes, usersRes] = await Promise.all([
				fetch("/v1/labels", authInit()),
				fetch("/v1/users", authInit())
			]);
			if (labelsRes.ok) allLabels = await labelsRes.json();
			if (usersRes.ok) allUsers = await usersRes.json();
		} catch (e) {
			console.error("Failed to load metadata", e);
		}
	}

	$effect(() => {
		if (isTaskDetailsOpen && allLabels.length === 0) {
			loadMetadata();
		}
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

	async function handleTaskUpdate(updatedTask: any) {
		// Only send editable task fields for the main task update
		const { id, content, status, project_id, tags, is_favorite, priority, due_date, start_date, end_date, description } = updatedTask;
		const payload = { content, status, project_id, tags, is_favorite, priority, due_date, start_date, end_date, description };
		
		try {
			const res = await fetch(`/v1/tasks/${id}`, authInit({
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload)
			}));
			if (res.ok) {
				const savedTask = await res.json();
				// Keep existing nested objects since backend PATCH might not return them
				savedTask.labels = updatedTask.labels;
				savedTask.assignees = updatedTask.assignees;
				savedTask.reminders = updatedTask.reminders;
				
				// Update in list
				const idx = tasks.findIndex((t: any) => t.id === savedTask.id);
				if (idx !== -1) {
					tasks[idx] = savedTask;
					tasks = [...tasks];
				}
				// Update selected task if open
				if (selectedTask && selectedTask.id === savedTask.id) {
					selectedTask = savedTask;
				}
			}
		} catch (e) {
			console.error("Error updating task", e);
		}
	}

	async function handleAddLabel(e: CustomEvent) {
		const { labelId } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/tasks/${selectedTask.id}/labels?label_id=${labelId}`, authInit({ 
				method: "POST" 
			}));
			if (res.ok) {
				const updatedTask = await res.json();
				selectedTask = { ...selectedTask, labels: updatedTask.labels };
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error adding label", e);
		}
	}

	async function handleRemoveLabel(e: CustomEvent) {
		const { labelId } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/tasks/${selectedTask.id}/labels/${labelId}`, authInit({ method: "DELETE" }));
			if (res.ok) {
				selectedTask = { 
					...selectedTask, 
					labels: selectedTask.labels.filter((l: any) => l.id !== labelId) 
				};
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error removing label", e);
		}
	}

	async function handleAddAssignee(e: CustomEvent) {
		const { userId } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/tasks/${selectedTask.id}/assignees`, authInit({
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ user_id: userId })
			}));
			if (res.ok) {
				const newAssignee = await res.json();
				selectedTask = { 
					...selectedTask, 
					assignees: [...(selectedTask.assignees || []), newAssignee] 
				};
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error adding assignee", e);
		}
	}

	async function handleRemoveAssignee(e: CustomEvent) {
		const { userId } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/tasks/${selectedTask.id}/assignees/${userId}`, authInit({ method: "DELETE" }));
			if (res.ok) {
				selectedTask = { 
					...selectedTask, 
					assignees: selectedTask.assignees.filter((a: any) => a.user_id !== userId) 
				};
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error removing assignee", e);
		}
	}

	async function handleAddReminder(e: CustomEvent) {
		const { reminder } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/tasks/${selectedTask.id}/reminders`, authInit({
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ reminder })
			}));
			if (res.ok) {
				const newReminder = await res.json();
				selectedTask = { 
					...selectedTask, 
					reminders: [...(selectedTask.reminders || []), newReminder] 
				};
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error adding reminder", e);
		}
	}

	async function handleRemoveReminder(e: CustomEvent) {
		const { reminderId } = e.detail;
		if (!selectedTask) return;
		try {
			const res = await fetch(`/v1/reminders/${reminderId}`, authInit({ method: "DELETE" }));
			if (res.ok) {
				selectedTask = { 
					...selectedTask, 
					reminders: selectedTask.reminders.filter((r: any) => r.id !== reminderId) 
				};
				const idx = tasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					tasks[idx] = selectedTask;
					tasks = [...tasks];
				}
			}
		} catch (e) {
			console.error("Error removing reminder", e);
		}
	}

	async function handleTaskDelete(taskId: number) {
		try {
			const res = await fetch(`/v1/tasks/${taskId}`, authInit({ method: "DELETE" }));
			if (res.ok) {
				tasks = tasks.filter((t: any) => t.id !== taskId);
			}
		} catch (e) {
			console.error("Error deleting task", e);
		}
	}

	async function handleProjectFavorite(projectId: number, fav: boolean) {
		projects = projects.map((p: any) =>
			p.id === projectId ? { ...p, is_favorite: fav } : p
		);
		await fetch(`/v1/projects/${projectId}`, authInit({
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ is_favorite: fav })
		}));
	}

	function openTaskDetails(task: any) {
		selectedTask = task;
		isTaskDetailsOpen = true;
	}

	function handleTaskRowClick(event: MouseEvent, task: any) {
		const target = event.target as HTMLElement;
		if (target.closest('button, [role="checkbox"], a, input, label')) {
			return;
		}
		openTaskDetails(task);
	}

	function handleTaskRowKeydown(event: KeyboardEvent, task: any) {
		if (event.key !== 'Enter') return;
		openTaskDetails(task);
	}

	function handleTaskToggleClick(event: MouseEvent, taskId: number, checked: boolean) {
		event.stopPropagation();
		handleTaskCheck(taskId, checked);
	}

	function handleTaskFavoriteClick(event: MouseEvent, taskId: number, fav: boolean) {
		event.stopPropagation();
		handleFavorite(taskId, fav);
	}

	function stopKeyPropagation(event: KeyboardEvent) {
		event.stopPropagation();
	}

	// Sort projects so favorites are on top
	let sortedProjects = $derived([...projects].sort((a: any, b: any) => {
		if (a.is_favorite && !b.is_favorite) return -1;
		if (!a.is_favorite && b.is_favorite) return 1;
		// Maintain a stable secondary sort (e.g. by id or created_at)
		return b.id - a.id; 
	}));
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

<Dialog.Root bind:open={isTaskDetailsOpen}>
	<Dialog.Content class="max-w-[600px] p-0 gap-0">
		<Dialog.Title class="sr-only">{selectedTask?.content ?? 'Task details'}</Dialog.Title>
		{#if selectedTask}
				<TaskDetails
					task={selectedTask}
					{allLabels}
					{allUsers}
					onUpdate={handleTaskUpdate}
					onAddLabel={(detail) => handleAddLabel(new CustomEvent('addLabel', { detail }))}
					onRemoveLabel={(detail) => handleRemoveLabel(new CustomEvent('removeLabel', { detail }))}
					onAddAssignee={(detail) => handleAddAssignee(new CustomEvent('addAssignee', { detail }))}
					onRemoveAssignee={(detail) => handleRemoveAssignee(new CustomEvent('removeAssignee', { detail }))}
					onAddReminder={(detail) => handleAddReminder(new CustomEvent('addReminder', { detail }))}
					onRemoveReminder={(detail) => handleRemoveReminder(new CustomEvent('removeReminder', { detail }))}
					onClose={() => isTaskDetailsOpen = false}
					onDelete={() => {
						handleTaskDelete(selectedTask.id);
						isTaskDetailsOpen = false;
					}}
				/>
		{/if}
	</Dialog.Content>
</Dialog.Root>

	<!-- Current Tasks -->
	<section>
		<Card.Root class="w-full border-none shadow-sm dark:shadow-[0_2px_8px_rgba(0,0,0,0.2)] bg-card">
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
							class="group flex items-center gap-3 px-3.5 py-2.5 rounded-lg transition-all duration-150 cursor-pointer
								{isCompleted ? 'opacity-50' : 'opacity-100'}
								{isHovered ? 'bg-accent/80 shadow-[0_1px_8px_rgba(0,0,0,0.08)] z-10' : 'bg-transparent shadow-none z-0'} relative"
						>
							<div
								onclick={(e) => handleTaskRowClick(e, task)}
								onkeydown={(e) => handleTaskRowKeydown(e, task)}
								tabindex="0"
								role="button"
								class="flex w-full items-center gap-3"
							>
							<!-- Checkbox -->
							<div class="shrink-0 flex items-center justify-center" onclick={(e) => e.stopPropagation()} onkeydown={stopKeyPropagation} role="presentation">
								<Checkbox 
									checked={isCompleted}
									onCheckedChange={(v) => handleTaskToggleClick(new MouseEvent('click') as unknown as MouseEvent, task.id, !!v)}
									aria-label="Toggle task"
								/>
							</div>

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
								type="button"
								onclick={(e) => handleTaskFavoriteClick(e, task.id, !isStarred)}
								onkeydown={stopKeyPropagation}
								aria-label="Toggle star"
								class="shrink-0 flex items-center p-0.5 border-none bg-transparent cursor-pointer transition-all duration-150
									{isStarred ? 'text-amber-500 opacity-100' : 'text-muted-foreground/60 opacity-0 group-hover:opacity-100'}"
							>
								<Star size={14} fill={isStarred ? "currentColor" : "none"} strokeWidth={1.8} />
							</button>
							</div>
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

	<!-- Projects Grid -->
	<section>
		<h2 class="text-base font-semibold mb-3 text-foreground tracking-wide">Projects</h2>
		<div class="grid grid-cols-2 gap-4">
			<!-- Show up to 4 projects, prioritizing favorites via sortedProjects -->
			{#each sortedProjects.slice(0, 4) as project (project.id)}
				<ProjectCard 
					id={project.id}
					name={project.name} 
					isFavorite={project.is_favorite ?? false} 
					isActive={false} 
					onToggleFavorite={handleProjectFavorite}
				/>
			{/each}
			
			{#if projects.length === 0}
				<Card.Root class="h-32 col-span-2 flex items-center justify-center">
					<p class="text-muted-foreground text-sm">Create a project to get started</p>
				</Card.Root>
			{/if}
		</div>
	</section>
</div>
