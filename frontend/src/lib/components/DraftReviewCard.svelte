<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Check, Pencil, Trash2, CheckCheck } from 'lucide-svelte';
	import type { ParsedTask } from '$lib/quick-add-parser';

	interface DraftTask {
		content: string;
		project_name: string | null;
		tags: string[];
		priority: number | null;
		selected: boolean;
		editing: boolean;
	}

	let {
		summary = null,
		tasks = [],
		onConfirm = (_tasks: ParsedTask[]) => {},
		onCancel = () => {},
	}: {
		summary?: string | null;
		tasks: Array<{
			content: string;
			project_name?: string | null;
			tags?: string[];
			priority?: number | null;
		}>;
		onConfirm: (tasks: ParsedTask[]) => void;
		onCancel: () => void;
	} = $props();

	let drafts = $state<DraftTask[]>([]);

	// Re-build drafts whenever tasks prop changes
	$effect(() => {
		drafts = tasks.map((t) => ({
			content: t.content,
			project_name: t.project_name ?? null,
			tags: t.tags ?? [],
			priority: t.priority ?? null,
			selected: true,
			editing: false,
		}));
	});

	function toggleAll() {
		const allSelected = drafts.every((d) => d.selected);
		drafts = drafts.map((d) => ({ ...d, selected: !allSelected }));
	}

	function toggleDraft(index: number) {
		drafts[index].selected = !drafts[index].selected;
		drafts = [...drafts];
	}

	function startEdit(index: number) {
		drafts[index].editing = true;
		drafts = [...drafts];
	}

	function stopEdit(index: number) {
		drafts[index].editing = false;
		drafts = [...drafts];
	}

	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}

	function removeDraft(index: number) {
		drafts = drafts.filter((_, i) => i !== index);
	}

	function handleConfirm() {
		const selected = drafts
			.filter((d) => d.selected && d.content.trim())
			.map((d) => ({
				title: d.content,
				project: d.project_name,
				labels: d.tags,
				priority: d.priority,
				assignees: [],
				dueDate: null,
				repeatRule: null,
				recurring: null
			}));
		onConfirm(selected);
	}

	let selectedCount = $derived(drafts.filter((d) => d.selected).length);
</script>

<Card.Root class="w-full mt-4 border-primary/20 shadow-sm bg-card/80 backdrop-blur-sm">
	<Card.Header class="pb-3">
		<Card.Title class="text-lg flex items-center gap-2">
			<span class="bg-primary/10 text-primary p-1 rounded">
				<CheckCheck class="h-4 w-4" />
			</span>
			Review AI Drafts
		</Card.Title>
		<Card.Description>
			{#if summary}
				{summary}
			{:else}
				Select the tasks you want to add. Click a task to edit it.
			{/if}
		</Card.Description>
	</Card.Header>

	<Card.Content class="grid gap-2 pt-0 pb-4 max-h-[50vh] overflow-y-auto">
		{#if drafts.length === 0}
			<div class="text-center text-muted-foreground py-8 text-sm border rounded-md border-dashed">No tasks were generated.</div>
		{:else}
			{#each drafts as draft, i}
				<div class="flex items-start gap-3 group rounded-lg px-3 py-2.5 border transition-colors {draft.selected ? 'bg-card border-border shadow-sm' : 'bg-muted/30 border-transparent opacity-60'}">
					<!-- Checkbox -->
					<button
						onclick={() => toggleDraft(i)}
						class="mt-0.5 flex-shrink-0 h-5 w-5 rounded border border-input flex items-center justify-center transition-colors {draft.selected ? 'bg-primary border-primary text-primary-foreground' : 'bg-background hover:border-primary/50'}"
					>
						{#if draft.selected}
							<Check class="h-3.5 w-3.5" />
						{/if}
					</button>

					<!-- Content -->
					<div class="flex-1 min-w-0">
						{#if draft.editing}
							<input
								type="text"
								bind:value={drafts[i].content}
								onblur={() => stopEdit(i)}
								onkeydown={(e) => { if (e.key === 'Enter') stopEdit(i); }}
								class="w-full bg-background border border-input rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
								use:focusOnMount
							/>
						{:else}
							<button
								onclick={() => startEdit(i)}
								class="text-left text-sm font-medium w-full truncate leading-relaxed"
							>
								{draft.content}
							</button>
						{/if}

						{#if draft.project_name || draft.tags.length > 0}
							<div class="flex items-center gap-1.5 mt-1.5 flex-wrap">
								{#if draft.project_name}
									<span class="text-[11px] font-medium bg-blue-500/15 text-blue-500 px-1.5 py-0.5 rounded-sm line-clamp-1 max-w-[120px]" title={draft.project_name}>{draft.project_name}</span>
								{/if}
								{#each draft.tags as tag}
									<span class="text-[11px] font-medium bg-muted px-1.5 py-0.5 rounded-sm text-muted-foreground line-clamp-1 max-w-[100px]" title={tag}>{tag}</span>
								{/each}
							</div>
						{/if}
					</div>

					<!-- Actions -->
					<div class="flex flex-col sm:flex-row items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
						{#if !draft.editing}
							<button onclick={() => startEdit(i)} class="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md transition-colors" title="Edit task">
								<Pencil class="h-4 w-4" />
							</button>
						{/if}
						<button onclick={() => removeDraft(i)} class="p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md transition-colors" title="Remove task">
							<Trash2 class="h-4 w-4" />
						</button>
					</div>
				</div>
			{/each}
		{/if}
	</Card.Content>

	<Card.Footer class="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t bg-muted/20">
		<button
			onclick={toggleAll}
			class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded"
		>
			<CheckCheck class="h-4 w-4" />
			{drafts.every((d) => d.selected) ? 'Deselect All' : 'Select All'}
		</button>

		<div class="flex items-center gap-2 w-full sm:w-auto">
			<button onclick={onCancel}
				class="px-4 py-2 text-sm font-medium rounded-md border border-input bg-background hover:bg-accent hover:text-accent-foreground transition-colors w-full sm:w-auto">
				Cancel
			</button>
			<button
				onclick={handleConfirm}
				disabled={selectedCount === 0}
				class="px-4 py-2 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors w-full sm:w-auto shadow-sm"
			>
				Add {selectedCount} task{selectedCount !== 1 ? 's' : ''}
			</button>
		</div>
	</Card.Footer>
</Card.Root>
