<script lang="ts">
	import { onMount } from 'svelte';
	import { authInit } from '$lib/auth-fetch';
	import { Download, RefreshCw, Plus, Clock } from 'lucide-svelte';

	interface Snapshot {
		id: number;
		created_at: string;
	}

	let snapshots = $state<Snapshot[]>([]);
	let loading = $state(false);
	let creating = $state(false);
	let downloading = $state(false);
	let msg = $state('');
	let error = $state('');

	onMount(async () => {
		await loadSnapshots();
	});

	async function loadSnapshots() {
		loading = true;
		try {
			const res = await fetch('/v1/export/backups', authInit());
			if (res.ok) snapshots = await res.json();
		} catch {
			// silently ignore
		} finally {
			loading = false;
		}
	}

	async function exportAll() {
		downloading = true;
		try {
			const res = await fetch('/v1/export/json', authInit());
			if (!res.ok) throw new Error('Export failed');
			const blob = await res.blob();
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `jotty-export-${new Date().toISOString().split('T')[0]}.json`;
			a.click();
			URL.revokeObjectURL(url);
		} catch (e: unknown) {
			error = e instanceof Error ? e.message : 'Export failed';
		} finally {
			downloading = false;
		}
	}

	async function createSnapshot() {
		creating = true;
		msg = '';
		error = '';
		try {
			const res = await fetch('/v1/export/backups', authInit({ method: 'POST' }));
			if (!res.ok) throw new Error('Backup failed');
			msg = 'Snapshot created!';
			await loadSnapshots();
		} catch (e: unknown) {
			error = e instanceof Error ? e.message : 'Backup failed';
		} finally {
			creating = false;
		}
	}

	async function downloadSnapshot(id: number, createdAt: string) {
		const res = await fetch(`/v1/export/backups/${id}`, authInit());
		if (!res.ok) return;
		const blob = await res.blob();
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `jotty-backup-${createdAt.split('T')[0]}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	function formatDate(iso: string) {
		return new Date(iso).toLocaleString();
	}
</script>

<svelte:head>
	<title>Export & Backups — Jotty</title>
</svelte:head>

<div class="space-y-8 max-w-2xl">
	<div>
		<h1 class="text-2xl font-bold">Export & Backups</h1>
		<p class="text-sm text-muted-foreground mt-1">Download your data or manage weekly snapshots.</p>
	</div>

	{#if msg}
		<div class="text-sm text-green-400 bg-green-500/10 border border-green-500/20 rounded-md px-4 py-2">{msg}</div>
	{/if}
	{#if error}
		<div class="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-4 py-2">{error}</div>
	{/if}

	<!-- Export All -->
	<section class="rounded-xl border border-border p-6 space-y-4">
		<div>
			<h2 class="font-semibold text-base">Export Data</h2>
			<p class="text-sm text-muted-foreground">Download all your projects and tasks as a single JSON file.</p>
		</div>
		<button
			onclick={exportAll}
			disabled={downloading}
			class="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
		>
			<Download class="h-4 w-4" />
			{downloading ? 'Preparing download…' : 'Download JSON Export'}
		</button>
	</section>

	<!-- Backups -->
	<section class="rounded-xl border border-border p-6 space-y-4">
		<div class="flex items-center justify-between">
			<div>
				<h2 class="font-semibold text-base">Backup Snapshots</h2>
				<p class="text-sm text-muted-foreground">Up to 7 snapshots kept — oldest auto-deleted.</p>
			</div>
			<button
				onclick={createSnapshot}
				disabled={creating}
				class="flex items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground disabled:opacity-50 transition-colors"
			>
				<Plus class="h-4 w-4" />
				{creating ? 'Creating…' : 'Create Now'}
			</button>
		</div>

		{#if loading}
			<div class="flex items-center gap-2 text-sm text-muted-foreground py-4">
				<RefreshCw class="h-4 w-4 animate-spin" /> Loading snapshots…
			</div>
		{:else if snapshots.length === 0}
			<div class="py-8 text-center text-sm text-muted-foreground border border-dashed rounded-lg">
				No snapshots yet. Click "Create Now" to create your first backup.
			</div>
		{:else}
			<ul class="divide-y divide-border">
				{#each snapshots as snapshot}
					<li class="flex items-center justify-between py-3 gap-4">
						<div class="flex items-center gap-2 text-sm">
							<Clock class="h-4 w-4 text-muted-foreground flex-shrink-0" />
							<span>{formatDate(snapshot.created_at)}</span>
						</div>
						<button
							onclick={() => downloadSnapshot(snapshot.id, snapshot.created_at)}
							class="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border rounded px-2.5 py-1.5 hover:bg-muted/50 transition-colors flex-shrink-0"
						>
							<Download class="h-3.5 w-3.5" /> Restore
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
