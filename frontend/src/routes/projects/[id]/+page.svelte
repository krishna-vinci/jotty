<script lang="ts">
	import { page } from "$app/stores";
	import TaskInput from "$lib/components/TaskInput.svelte";
	import TaskRow from "$lib/components/TaskRow.svelte";
	import TaskDetails from "$lib/components/TaskDetails/TaskDetails.svelte";
	import * as Dialog from "$lib/components/ui/dialog/index.js";
	import { Button } from "$lib/components/ui/button";
	import * as Card from "$lib/components/ui/card/index.js";
	import { Filter, MoreHorizontal } from "lucide-svelte";
	import type { ParsedTask } from "$lib/quick-add-parser";
	import type { PageData } from "./$types";
	import { authInit } from "$lib/auth-fetch";

	let { data }: { data: PageData } = $props();

	let projectId = $derived(data.projectId);
	let project = $derived(data.project);
	let projectTasks = $state<any[]>(data.tasks || []);

	$effect(() => {
		projectTasks = data.tasks || [];
	});

	let currentView = $state("List");
	const views = ["List", "Gantt", "Table", "Kanban"];
	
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

	async function handleTaskAdd(task: ParsedTask) {
		try {
			const res = await fetch("/v1/tasks", authInit({
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					content: task.title,
					project_id: project ? (project as any).id : null,
				})
			}));

			if (res.ok) {
				const newTask = await res.json();
				projectTasks = [newTask, ...projectTasks];
			} else {
				console.error("Failed to add task", await res.text());
			}
		} catch (error) {
			console.error("Error creating task:", error);
		}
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
				const idx = projectTasks.findIndex((t: any) => t.id === savedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = savedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				const idx = projectTasks.findIndex((t: any) => t.id === selectedTask.id);
				if (idx !== -1) {
					projectTasks[idx] = selectedTask;
					projectTasks = [...projectTasks];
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
				projectTasks = projectTasks.filter((t: any) => t.id !== taskId);
			}
		} catch (e) {
			console.error("Error deleting task", e);
		}
	}

	async function handleTaskCheck(task: any, checked: boolean) {
		const originalStatus = task.status;
		task.status = checked ? 'completed' : 'pending';
		projectTasks = [...projectTasks];

		try {
			const res = await fetch(`/v1/tasks/${task.id}`, authInit({
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ status: task.status })
			}));
			if (!res.ok) {
				task.status = originalStatus;
				projectTasks = [...projectTasks];
			}
		} catch (e) {
			task.status = originalStatus;
			projectTasks = [...projectTasks];
		}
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
</script>

<Dialog.Root bind:open={isTaskDetailsOpen}>
	<Dialog.Content class="max-w-[560px] p-0 gap-0">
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

<svelte:head>
	<title>{projectId} - Jotty</title>
</svelte:head>

<div class="space-y-6 flex flex-col items-center">
	
	<!-- Add Task Input -->
	<Card.Root class="w-full border-none shadow-none bg-transparent">
		<Card.Content class="p-2 pb-2">
			<TaskInput onAdd={handleTaskAdd} />
		</Card.Content>
	</Card.Root>

	<!-- Title Header -->
	<div class="flex items-center justify-center gap-2 mb-4">
		<h1 class="text-3xl font-semibold text-foreground tracking-tight">{projectId}</h1>
		<button class="text-muted-foreground hover:text-foreground">
			<MoreHorizontal class="h-6 w-6" />
		</button>
	</div>

	<!-- Top Toolbar -->
	<div class="w-full flex items-center justify-between bg-card p-1 rounded-md mb-2">
		<!-- View Toggles -->
		<div class="flex items-center gap-1">
			{#each views as view}
				<button 
					onclick={() => currentView = view}
					class="px-4 py-1.5 text-sm rounded-md transition-colors {currentView === view ? 'bg-blue-600 text-white font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}"
				>
					{view}
				</button>
			{/each}
		</div>

		<!-- Filters -->
		<Button variant="outline" class="gap-2 border-border">
			<Filter class="h-4 w-4" /> FILTERS
		</Button>
	</div>

	<!-- Main Task Area -->
	<Card.Root class="w-full min-h-[300px] overflow-hidden border-none shadow-none bg-transparent">
		<Card.Content class="p-2 pb-2">
			<div class="flex flex-col gap-0.5">
				{#each projectTasks as task}
					<div onclick={(e) => handleTaskRowClick(e, task)} onkeydown={(e) => handleTaskRowKeydown(e, task)} class="cursor-pointer" role="button" tabindex="0">
						<TaskRow
							title={task.content}
							projectName={null}
							isFavorite={false}
							dueDateStr={null}
							isRecurring={false}
							checked={task.status === 'completed'}
							onCheckedChange={(v) => handleTaskCheck(task, v)}
						/>
					</div>
				{/each}
				
				{#if projectTasks.length === 0}
					<div class="py-10 text-center text-muted-foreground">
						No tasks yet in {projectId}!
					</div>
				{/if}
			</div>
		</Card.Content>
	</Card.Root>
</div>
