<script lang="ts">
	import { HelpCircle, Plus, Wand2, Mic } from 'lucide-svelte';
	import { parseQuickAdd, type ParsedTask } from '$lib/quick-add-parser';

	export let onAdd: (task: ParsedTask) => void = () => {};

	let inputValue = '';
	let isRecording = false;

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

	function toggleRecording() {
		isRecording = !isRecording;
		// To be implemented: whisper / audio recording
	}
</script>

<div class="flex flex-col gap-4">
	<div class="flex items-center gap-2">
		<div class="relative flex-1 group">
			<div class="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-muted-foreground">
				<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-list-todo"><rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>
			</div>
			
			<input
				type="text"
				class="flex h-10 w-full rounded-md border border-input bg-background/50 px-3 py-2 pl-10 pr-10 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
				placeholder="Add a task..."
				bind:value={inputValue}
				on:keydown={handleKeyDown}
			/>

			<button class="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground">
				<HelpCircle class="h-4 w-4" />
			</button>
		</div>

		<button 
			on:click={handleAdd}
			class="inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 bg-blue-600 text-white hover:bg-blue-600/90 h-10 px-4 py-2 gap-2"
		>
			<Plus class="h-4 w-4" /> ADD
		</button>
		
		<button class="inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 gap-2">
			<Wand2 class="h-4 w-4 text-purple-500" /> AI Magic
		</button>
	</div>

	<!-- Record button in the center below the input -->
	<div class="flex justify-center mt-2">
		<button 
			on:click={toggleRecording}
			class="flex items-center justify-center gap-2 px-6 py-3 rounded-full text-white font-medium shadow-md transition-all duration-300 {isRecording ? 'bg-red-500 hover:bg-red-600 animate-pulse' : 'bg-slate-700 hover:bg-slate-600'}"
		>
			<Mic class="h-5 w-5" /> 
			{isRecording ? "Recording..." : "Record Brain Dump"}
		</button>
	</div>
</div>
