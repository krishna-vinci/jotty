<script lang="ts">
	import { HelpCircle, Plus, Wand2, Mic, Loader2 } from 'lucide-svelte';
	import { parseQuickAdd, type ParsedTask } from '$lib/quick-add-parser';
	import { authInit } from '$lib/auth-fetch';
	import DraftReviewCard from './DraftReviewCard.svelte';

	let { onAdd = (_task: ParsedTask) => {} }: { onAdd: (task: ParsedTask) => void } = $props();

	let inputValue = $state('');
	let isRecording = $state(false);
	let aiLoading = $state(false);
	let mediaRecorder: MediaRecorder | null = null;
	let audioChunks: Blob[] = [];

	// Draft review state
	let hasDrafts = $state(false);
	let draftSummary = $state<string | null>(null);
	let draftTasks = $state<Array<{ content: string; project_name?: string | null; tags?: string[]; priority?: number | null }>>([]);

	function handleAdd() {
		if (!inputValue.trim()) return;
		const parsed = parseQuickAdd(inputValue);
		onAdd(parsed);
		inputValue = '';
	}

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			handleAdd();
		}
	}

	// Show AI-generated drafts in the review card
	function showDrafts(data: { tasks?: any[]; summary?: string | null }) {
		if (data.tasks && data.tasks.length > 0) {
			draftTasks = data.tasks;
			draftSummary = data.summary ?? null;
			hasDrafts = true;
		}
	}

	// When user confirms selected drafts from the card
	function handleDraftsConfirmed(tasks: ParsedTask[]) {
		for (const task of tasks) {
			onAdd(task);
		}
		inputValue = '';
		hasDrafts = false;
	}

	function handleDraftsCancelled() {
		hasDrafts = false;
		draftTasks = [];
	}

	// AI Magic: send text to the AI ingest endpoint
	async function handleAIMagic() {
		const text = inputValue.trim();
		if (!text) return;

		aiLoading = true;
		try {
			const res = await fetch('/v1/ingest/text', authInit({
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text }),
			}));

			if (res.ok) {
				const data = await res.json();
				showDrafts(data);
			} else {
				console.error('AI Magic failed:', await res.text());
			}
		} catch (err) {
			console.error('AI Magic error:', err);
		} finally {
			aiLoading = false;
		}
	}

	// Voice recording: capture audio and send to ingest/voice
	async function toggleRecording() {
		if (isRecording && mediaRecorder) {
			mediaRecorder.stop();
			isRecording = false;
			return;
		}

		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			audioChunks = [];
			mediaRecorder = new MediaRecorder(stream);

			mediaRecorder.ondataavailable = (e) => {
				if (e.data.size > 0) audioChunks.push(e.data);
			};

			mediaRecorder.onstop = async () => {
				stream.getTracks().forEach((t) => t.stop());
				const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
				await sendVoiceRecording(audioBlob);
			};

			mediaRecorder.start();
			isRecording = true;
		} catch (err) {
			console.error('Microphone access denied:', err);
		}
	}

	async function sendVoiceRecording(blob: Blob) {
		aiLoading = true;
		try {
			const formData = new FormData();
			formData.append('file', blob, 'recording.webm');

			const token = localStorage.getItem('jotty_token');
			const headers: Record<string, string> = {};
			if (token) headers['Authorization'] = `Bearer ${token}`;

			const res = await fetch('/v1/ingest/voice', {
				method: 'POST',
				headers,
				body: formData,
			});

			if (res.ok) {
				const data = await res.json();
				showDrafts(data);
			} else {
				console.error('Voice ingest failed:', await res.text());
			}
		} catch (err) {
			console.error('Voice ingest error:', err);
		} finally {
			aiLoading = false;
		}
	}
</script>

<div class="flex flex-col gap-4">
	<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
		<div class="relative flex-1 group">
			<div class="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-muted-foreground">
				<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-list-todo"><rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>
			</div>
			
			<input
				type="text"
				class="flex h-10 w-full rounded-md border border-input bg-background text-foreground px-3 py-2 pl-10 pr-10 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
				placeholder="Add a task... (Try: 'Buy milk tomorrow @home #errands p1')"
				bind:value={inputValue}
				onkeydown={handleKeyDown}
				disabled={hasDrafts}
			/>

			<button class="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground">
				<HelpCircle class="h-4 w-4" />
			</button>
		</div>

		<div class="flex items-center gap-2">
			<button 
				onclick={handleAdd}
				disabled={hasDrafts}
				class="flex-1 sm:flex-none inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-blue-600 text-white hover:bg-blue-600/90 h-10 px-4 py-2 gap-2"
			>
				<Plus class="h-4 w-4" /> ADD
			</button>
			
			<button
				onclick={handleAIMagic}
				disabled={aiLoading || !inputValue.trim() || hasDrafts}
				class="flex-1 sm:flex-none inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 gap-2"
			>
				{#if aiLoading}
					<Loader2 class="h-4 w-4 text-purple-500 animate-spin" /> <span class="hidden sm:inline">Processing...</span>
				{:else}
					<Wand2 class="h-4 w-4 text-purple-500" /> <span class="hidden sm:inline">AI Magic</span>
				{/if}
			</button>
		</div>
	</div>

	<!-- Record button -->
	<div class="flex justify-center mt-2">
		<button 
			onclick={toggleRecording}
			disabled={aiLoading || hasDrafts}
			class="flex items-center justify-center gap-2 px-6 py-3 rounded-full text-white font-medium shadow-md transition-all duration-300 {isRecording ? 'bg-red-500 hover:bg-red-600 animate-pulse' : 'bg-slate-700 hover:bg-slate-600'} disabled:opacity-50"
		>
			{#if aiLoading}
				<Loader2 class="h-5 w-5 animate-spin" /> Processing...
			{:else}
				<Mic class="h-5 w-5" /> 
				{isRecording ? "Stop Recording" : "Record Brain Dump"}
			{/if}
		</button>
	</div>

	<!-- Inline Draft Review Card -->
	{#if hasDrafts}
		<div class="animate-in fade-in slide-in-from-top-4 duration-300">
			<DraftReviewCard
				summary={draftSummary}
				tasks={draftTasks}
				onConfirm={handleDraftsConfirmed}
				onCancel={handleDraftsCancelled}
			/>
		</div>
	{/if}
</div>
