<script lang="ts">
	import { Upload, FileJson, AlertCircle } from 'lucide-svelte';

	type Format = 'vikunja' | 'todoist' | 'csv';

	let format = $state<Format>('vikunja');
	let file = $state<File | null>(null);
	let submitted = $state(false);

	const formats: { value: Format; label: string; description: string }[] = [
		{ value: 'vikunja', label: 'Vikunja JSON', description: 'Exported JSON from Vikunja' },
		{ value: 'todoist', label: 'Todoist CSV', description: 'File exported from Todoist settings' },
		{ value: 'csv',     label: 'Generic CSV', description: 'title,project,due_date columns' },
	];

	function handleFile(e: Event) {
		file = (e.target as HTMLInputElement).files?.[0] ?? null;
	}

	function handleSubmit() {
		submitted = true;
	}
</script>

<svelte:head>
	<title>Import — Jotty</title>
</svelte:head>

<div class="space-y-8 max-w-2xl">
	<div>
		<h1 class="text-2xl font-bold">Import from Other Services</h1>
		<p class="text-sm text-muted-foreground mt-1">Bring your tasks and projects from another service.</p>
	</div>

	{#if submitted}
		<div class="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-5">
			<AlertCircle class="h-5 w-5 text-amber-400 mt-0.5 flex-shrink-0" />
			<div>
				<p class="font-semibold text-amber-300 text-sm">Import processing coming soon</p>
				<p class="text-sm text-muted-foreground mt-1">We've received your file selection. Automatic import processing will be available in a future update. You can manually copy task data from the JSON below.</p>
			</div>
		</div>
	{:else}
		<section class="rounded-xl border border-border p-6 space-y-6">
			<!-- Format picker -->
			<div class="space-y-2">
				<label class="text-sm font-medium">Source Format</label>
				<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
					{#each formats as f}
						<button
							onclick={() => format = f.value}
							class="flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors
								{format === f.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border hover:bg-muted/40 text-muted-foreground'}"
						>
							<span class="text-sm font-medium">{f.label}</span>
							<span class="text-xs">{f.description}</span>
						</button>
					{/each}
				</div>
			</div>

			<!-- File drop zone -->
			<div class="space-y-2">
				<label class="text-sm font-medium" for="import-file">Upload File</label>
				<label
					for="import-file"
					class="flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 bg-muted/20 hover:bg-muted/40 p-10 cursor-pointer transition-colors"
				>
					{#if file}
						<FileJson class="h-8 w-8 text-primary" />
						<span class="text-sm font-medium">{file.name}</span>
						<span class="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</span>
					{:else}
						<Upload class="h-8 w-8 text-muted-foreground" />
						<span class="text-sm text-muted-foreground">Drop your file here, or <span class="text-primary font-medium">browse</span></span>
						<span class="text-xs text-muted-foreground">{format === 'csv' ? 'CSV files' : 'JSON files'} supported</span>
					{/if}
					<input id="import-file" type="file" accept={format === 'csv' ? '.csv' : '.json'} class="sr-only" onchange={handleFile} />
				</label>
			</div>

			<button
				onclick={handleSubmit}
				disabled={!file}
				class="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
			>
				Import
			</button>
		</section>
	{/if}
</div>
