<script lang="ts">
	import { onMount } from 'svelte';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import MicIcon from '@lucide/svelte/icons/mic';
	import SquareIcon from '@lucide/svelte/icons/square';
	import { parseQuickAdd } from '$lib/quick-add-parser';

	type Project = {
		id: number;
		name: string;
		description?: string | null;
		prompt?: string | null;
		is_persistent: boolean;
		created_at: string;
	};

	type DraftTask = {
		content: string;
		project_name?: string | null;
		tags: string[];
		priority?: number | null;
		assignees: string[];
		due_at?: string | null;
		repeat_rule?: string | null;
		selected: boolean;
	};

	type DraftResponse = {
		tasks: Array<Omit<DraftTask, 'selected'>>;
		summary?: string | null;
	};

	let taskInput = '';
	let projects: Project[] = [];
	let isLoadingProjects = true;
	let isSubmitting = false;
	let errorMessage: string | null = null;
	let successMessage: string | null = null;

	let draftTasks: DraftTask[] = [];
	let draftSummary: string | null = null;
	let hasDraftOutput = false;

	let isRecording = false;
	let isProcessingAudio = false;
	let mediaRecorder: MediaRecorder | null = null;
	let audioChunks: Blob[] = [];

	let openCreateProjectDialog = false;
	let pendingProjectName: string | null = null;
	let projectDialogResolver: ((projectId: number | null) => void) | null = null;

	onMount(async () => {
		await loadProjects();
	});

	$: hasDraftOutput = draftTasks.length > 0 || Boolean(draftSummary);

	const normalizeStringArray = (value: unknown): string[] => {
		if (!Array.isArray(value)) {
			return [];
		}

		const seen = new Set<string>();
		const out: string[] = [];

		for (const item of value) {
			const cleaned = String(item ?? '').trim();
			if (!cleaned) {
				continue;
			}

			const key = cleaned.toLowerCase();
			if (seen.has(key)) {
				continue;
			}

			seen.add(key);
			out.push(cleaned);
		}

		return out;
	};

	const projectMatches = (project: Project, name: string): boolean =>
		project.name.trim().toLowerCase() === name.trim().toLowerCase();

	const findProjectByName = (name: string): Project | undefined =>
		projects.find((project) => projectMatches(project, name));

	const normalizeDraftTask = (rawTask: Record<string, unknown>): DraftTask | null => {
		const content = String(rawTask.content ?? '').trim();
		if (!content) {
			return null;
		}

		return {
			content,
			project_name: rawTask.project_name ? String(rawTask.project_name).trim() : null,
			tags: normalizeStringArray(rawTask.tags),
			priority: rawTask.priority == null ? null : Number(rawTask.priority),
			assignees: normalizeStringArray(rawTask.assignees),
			due_at: rawTask.due_at ? String(rawTask.due_at) : null,
			repeat_rule: rawTask.repeat_rule ? String(rawTask.repeat_rule) : null,
			selected: true
		};
	};

	async function loadProjects(): Promise<void> {
		isLoadingProjects = true;
		try {
			const response = await fetch('/v1/projects');
			if (!response.ok) {
				throw new Error(`Failed to load projects (${response.status})`);
			}

			projects = await response.json();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to load projects';
		} finally {
			isLoadingProjects = false;
		}
	}

	function applyDraftResponse(response: DraftResponse): void {
		draftTasks = (response.tasks ?? [])
			.map((rawTask) => normalizeDraftTask(rawTask as unknown as Record<string, unknown>))
			.filter((task): task is DraftTask => task !== null);
		draftSummary = response.summary?.trim() || null;

		if (!draftTasks.length && !draftSummary) {
			draftSummary = 'No actionable tasks were parsed. You can try again with clearer wording.';
		}
	}

	async function requestProjectCreation(projectName: string): Promise<number | null> {
		pendingProjectName = projectName;
		openCreateProjectDialog = true;

		return new Promise<number | null>((resolve) => {
			projectDialogResolver = resolve;
		});
	}

	function resolveProjectDialog(projectId: number | null): void {
		openCreateProjectDialog = false;
		pendingProjectName = null;
		const resolver = projectDialogResolver;
		projectDialogResolver = null;
		resolver?.(projectId);
	}

	async function handleCreateProjectFromDialog(): Promise<void> {
		if (!pendingProjectName) {
			resolveProjectDialog(null);
			return;
		}

		isSubmitting = true;
		try {
			const response = await fetch('/v1/projects', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					name: pendingProjectName
				})
			});

			if (!response.ok) {
				throw new Error(`Failed to create project (${response.status})`);
			}

			const createdProject: Project = await response.json();
			projects = [createdProject, ...projects.filter((project) => project.id !== createdProject.id)];
			resolveProjectDialog(createdProject.id);
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Unable to create project';
			resolveProjectDialog(null);
		} finally {
			isSubmitting = false;
		}
	}

	async function resolveProjectId(projectName?: string | null): Promise<number | undefined> {
		if (!projectName) {
			return undefined;
		}

		const existing = findProjectByName(projectName);
		if (existing) {
			return existing.id;
		}

		const createdId = await requestProjectCreation(projectName);
		if (createdId == null) {
			throw new Error(`Task creation cancelled because project "${projectName}" was not created.`);
		}

		return createdId;
	}

	async function createTaskEntry(input: {
		content: string;
		projectName?: string | null;
		tags?: string[];
	}): Promise<void> {
		const content = input.content.trim();
		if (!content) {
			throw new Error('Task content is required.');
		}

		const projectId = await resolveProjectId(input.projectName ?? null);
		const payload = {
			content,
			status: 'pending',
			project_id: projectId,
			tags: normalizeStringArray(input.tags)
		};

		const response = await fetch('/v1/tasks', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			throw new Error(`Failed to create task (${response.status})`);
		}
	}

	async function handleDirectAdd(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		errorMessage = null;
		successMessage = null;

		const raw = taskInput.trim();
		if (!raw) {
			errorMessage = 'Please enter a task.';
			return;
		}

		const parsed = parseQuickAdd(raw);
		if (!parsed.cleanContent) {
			errorMessage = 'Task content is empty after parsing quick add tokens.';
			return;
		}

		isSubmitting = true;
		try {
			await createTaskEntry({
				content: parsed.cleanContent,
				projectName: parsed.projectName,
				tags: parsed.labels
			});
			taskInput = '';
			successMessage = 'Task added successfully.';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to create task';
		} finally {
			isSubmitting = false;
		}
	}

	async function handleAiMagic(): Promise<void> {
		errorMessage = null;
		successMessage = null;

		const text = taskInput.trim();
		if (!text) {
			errorMessage = 'Enter text before using AI Magic.';
			return;
		}

		isSubmitting = true;
		try {
			const response = await fetch('/v1/ingest/text', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({ text })
			});

			if (!response.ok) {
				throw new Error(`AI Magic failed (${response.status})`);
			}

			const draft = (await response.json()) as DraftResponse;
			applyDraftResponse(draft);
			successMessage = 'AI draft created. Review and commit below.';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'AI Magic failed';
		} finally {
			isSubmitting = false;
		}
	}

	async function startRecording(): Promise<void> {
		errorMessage = null;
		successMessage = null;

		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			mediaRecorder = new MediaRecorder(stream);
			audioChunks = [];

			mediaRecorder.ondataavailable = (event: BlobEvent) => {
				if (event.data.size > 0) {
					audioChunks.push(event.data);
				}
			};

			mediaRecorder.onstop = async () => {
				isProcessingAudio = true;
				const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
				await sendAudioToBackend(audioBlob);
				stream.getTracks().forEach((track) => track.stop());
			};

			mediaRecorder.start();
			isRecording = true;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Could not access microphone.';
		}
	}

	function stopRecording(): void {
		if (mediaRecorder && mediaRecorder.state !== 'inactive') {
			mediaRecorder.stop();
		}
		isRecording = false;
	}

	async function toggleRecording(): Promise<void> {
		if (isRecording) {
			stopRecording();
			return;
		}

		await startRecording();
	}

	async function sendAudioToBackend(audioBlob: Blob): Promise<void> {
		if (audioBlob.size === 0) {
			errorMessage = 'Recording was empty. Please record at least a short voice note.';
			isProcessingAudio = false;
			return;
		}

		const formData = new FormData();
		formData.append('file', audioBlob, 'braindump.webm');

		try {
			const response = await fetch('/v1/ingest/voice', {
				method: 'POST',
				body: formData
			});

			if (!response.ok) {
				throw new Error(`Voice ingest failed (${response.status})`);
			}

			const draft = (await response.json()) as DraftResponse;
			applyDraftResponse(draft);
			successMessage = draftTasks.length
				? 'Voice draft created. Review and commit below.'
				: 'Voice processed. No actionable tasks detected yet.';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Voice ingest failed';
		} finally {
			isProcessingAudio = false;
		}
	}

	function clearDrafts(): void {
		draftTasks = [];
		draftSummary = null;
	}

	function setAllDraftSelections(selected: boolean): void {
		draftTasks = draftTasks.map((draft) => ({ ...draft, selected }));
	}

	function updateDraftContent(index: number, content: string): void {
		draftTasks = draftTasks.map((draft, idx) => (idx === index ? { ...draft, content } : draft));
	}

	function updateDraftSelection(index: number, selected: boolean): void {
		draftTasks = draftTasks.map((draft, idx) => (idx === index ? { ...draft, selected } : draft));
	}

	async function commitDrafts(mode: 'selected' | 'all'): Promise<void> {
		errorMessage = null;
		successMessage = null;

		const toCommit =
			mode === 'all' ? draftTasks : draftTasks.filter((draft) => draft.selected);

		if (!toCommit.length) {
			errorMessage = 'No drafts selected to commit.';
			return;
		}

		isSubmitting = true;
		try {
			for (const draft of toCommit) {
				await createTaskEntry({
					content: draft.content,
					projectName: draft.project_name,
					tags: draft.tags
				});
			}

			if (mode === 'all') {
				clearDrafts();
			} else {
				draftTasks = draftTasks.filter((draft) => !draft.selected);
				if (!draftTasks.length) {
					draftSummary = null;
				}
			}

			taskInput = '';
			successMessage = `${toCommit.length} draft task(s) committed.`;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to commit drafts';
		} finally {
			isSubmitting = false;
		}
	}
</script>

<section class="space-y-4">
	<Card.Root>
		<Card.Header>
			<Card.Title>Overview</Card.Title>
			<Card.Description>
				Direct Add, AI Magic, and Record all feed into one draft review + commit flow.
			</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			<form class="space-y-3" onsubmit={handleDirectAdd}>
				<div class="flex flex-col gap-3 sm:flex-row">
					<Input
						placeholder='Add a task... eg: Buy milk +Home *errands !3 tomorrow at 6pm'
						bind:value={taskInput}
						disabled={isSubmitting || isProcessingAudio}
					/>
					<Button type="submit" disabled={isSubmitting || isProcessingAudio}>
						{isSubmitting ? 'Working...' : 'Add'}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="icon"
						aria-label="AI Magic"
						title="AI Magic"
						disabled={isSubmitting || isProcessingAudio}
						onclick={handleAiMagic}
					>
						<SparklesIcon class="size-4" />
						<span class="sr-only">AI Magic</span>
					</Button>
				</div>
			</form>

			<div class="flex justify-center">
				<Button
					type="button"
					variant={isRecording ? 'destructive' : 'secondary'}
					size="icon-lg"
					aria-label={isRecording ? 'Stop recording' : 'Start recording'}
					title={isRecording ? 'Stop recording' : 'Start recording'}
					class={isRecording ? 'animate-pulse' : ''}
					disabled={isSubmitting || isProcessingAudio}
					onclick={toggleRecording}
				>
					{#if isProcessingAudio}
						<Spinner class="size-5" />
						<span class="sr-only">Processing recording</span>
					{:else if isRecording}
						<SquareIcon class="size-4" />
						<span class="sr-only">Stop recording</span>
					{:else}
						<MicIcon class="size-5" />
						<span class="sr-only">Start recording</span>
					{/if}
				</Button>
			</div>

			<div class="text-muted-foreground text-center text-xs">
				{#if isProcessingAudio}
					Processing recording...
				{:else if isRecording}
					Recording in progress...
				{:else}
					Tap mic to record voice input
				{/if}
			</div>

			<div class="text-muted-foreground text-xs">
				Quick Add: <code>+project</code> <code>*label</code> <code>@assignee</code>{' '}
				<code>!1..5</code> dates and <code>every ...</code>
			</div>

			{#if isLoadingProjects}
				<p class="text-muted-foreground text-sm">Loading projects...</p>
			{/if}

			{#if errorMessage}
				<p class="text-sm text-red-600">{errorMessage}</p>
			{/if}

			{#if successMessage}
				<p class="text-sm text-green-600">{successMessage}</p>
			{/if}
		</Card.Content>
	</Card.Root>

	{#if hasDraftOutput}
		<Card.Root>
			<Card.Header>
				<Card.Title>Draft Review</Card.Title>
				<Card.Description>
					Review draft tasks from AI Magic or Record before committing.
				</Card.Description>
			</Card.Header>
			<Card.Content class="space-y-4">
				{#if draftSummary}
					<p class="text-muted-foreground text-sm">{draftSummary}</p>
				{/if}

				<div class="flex flex-wrap items-center gap-2">
					<Button type="button" variant="outline" onclick={() => setAllDraftSelections(true)}>
						Select All
					</Button>
					<Button type="button" variant="outline" onclick={() => setAllDraftSelections(false)}>
						Clear Selection
					</Button>
					<Button
						type="button"
						disabled={isSubmitting || draftTasks.length === 0}
						onclick={() => commitDrafts('selected')}
					>
						Commit Selected
					</Button>
					<Button
						type="button"
						disabled={isSubmitting || draftTasks.length === 0}
						onclick={() => commitDrafts('all')}
					>
						Commit All
					</Button>
					<Button type="button" variant="ghost" disabled={isSubmitting} onclick={clearDrafts}>
						Clear Drafts
					</Button>
				</div>

				{#if draftTasks.length === 0}
					<p class="text-muted-foreground text-sm">
						No actionable draft tasks yet. You can retry AI/voice input or add directly.
					</p>
				{:else}
					<div class="space-y-3">
						{#each draftTasks as draft, idx}
							<div class="space-y-2 rounded-md border p-3">
								<div class="flex items-center gap-2">
									<input
										type="checkbox"
										checked={draft.selected}
										onchange={(event) =>
											updateDraftSelection(idx, (event.currentTarget as HTMLInputElement).checked)}
									/>
									<span class="text-xs font-medium">Draft {idx + 1}</span>
									{#if draft.project_name}
										<Badge variant="outline">+{draft.project_name}</Badge>
									{/if}
									{#if draft.priority}
										<Badge variant="secondary">!{draft.priority}</Badge>
									{/if}
								</div>

								<Input
									value={draft.content}
									oninput={(event) =>
										updateDraftContent(idx, (event.currentTarget as HTMLInputElement).value)}
								/>

								<div class="flex flex-wrap items-center gap-2 text-xs">
									{#each draft.tags as tag}
										<Badge variant="outline">*{tag}</Badge>
									{/each}
									{#each draft.assignees as assignee}
										<Badge variant="outline">@{assignee}</Badge>
									{/each}
									{#if draft.repeat_rule}
										<Badge variant="secondary">{draft.repeat_rule}</Badge>
									{/if}
									{#if draft.due_at}
										<Badge variant="secondary">{new Date(draft.due_at).toLocaleString()}</Badge>
									{/if}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	{/if}
</section>

<Dialog.Root bind:open={openCreateProjectDialog}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Create missing project?</Dialog.Title>
			<Dialog.Description>
				Project "{pendingProjectName}" does not exist. Create it and continue?
			</Dialog.Description>
		</Dialog.Header>

		<Dialog.Footer>
			<Button type="button" variant="outline" disabled={isSubmitting} onclick={() => resolveProjectDialog(null)}>
				Cancel
			</Button>
			<Button type="button" disabled={isSubmitting} onclick={handleCreateProjectFromDialog}>
				{isSubmitting ? 'Creating...' : 'Create & Continue'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
