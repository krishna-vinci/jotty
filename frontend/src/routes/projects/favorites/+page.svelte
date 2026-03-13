<script lang="ts">
	import TaskRow from '$lib/components/TaskRow.svelte';
	import { authInit } from '$lib/auth-fetch';
	import { onMount } from 'svelte';
	import { Star } from 'lucide-svelte';

	let tasks = $state<any[]>([]);
	let projects = $state<any[]>([]);
	let loading = $state(true);

	onMount(async () => {
		const [tr, pr] = await Promise.all([
			fetch('/v1/tasks?favorite=true', authInit()),
			fetch('/v1/projects', authInit()),
		]);
		if (tr.ok) tasks = await tr.json();
		if (pr.ok) projects = await pr.json();
		loading = false;
	});

	async function handleTaskCheck(task: any, checked: boolean) {
		task.status = checked ? 'completed' : 'pending';
		tasks = [...tasks];
		await fetch(`/v1/tasks/${task.id}`, authInit({
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ status: task.status }),
		}));
	}

	async function handleFavorite(task: any, fav: boolean) {
		task.is_favorite = fav;
		if (!fav) tasks = tasks.filter(t => t.id !== task.id);
		else tasks = [...tasks];
		await fetch(`/v1/tasks/${task.id}`, authInit({
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ is_favorite: fav }),
		}));
	}
</script>

<svelte:head>
	<title>Favorites — Jotty</title>
</svelte:head>

<div class="space-y-6">
	<div class="flex items-center gap-3">
		<Star class="h-6 w-6 text-orange-400 fill-orange-400" />
		<h1 class="text-2xl font-bold">Favorites</h1>
	</div>

	{#if loading}
		<div class="text-muted-foreground text-sm py-8 text-center">Loading…</div>
	{:else if tasks.length === 0}
		<div class="py-16 text-center text-muted-foreground border border-dashed rounded-xl">
			<Star class="h-8 w-8 mx-auto mb-3 opacity-30" />
			<p class="font-medium">No favorites yet</p>
			<p class="text-sm mt-1">Star a task to pin it here.</p>
		</div>
	{:else}
		<div class="divide-y divide-border/50 rounded-xl border border-border overflow-hidden">
			{#each tasks as task}
				<TaskRow
					title={task.content}
					projectName={task.project_id ? projects.find((p: any) => p.id === task.project_id)?.name : 'Inbox'}
					isFavorite={task.is_favorite}
					dueDateStr={null}
					isRecurring={false}
					projectColor={task.project_id ? 'bg-yellow-400' : 'bg-slate-400'}
					checked={task.status === 'completed'}
					onCheckedChange={(v) => handleTaskCheck(task, v)}
					onFavorite={(v) => handleFavorite(task, v)}
				/>
			{/each}
		</div>
	{/if}
</div>
