<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Separator } from '$lib/components/ui/separator/index.js';

	let { children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<main class="mx-auto flex w-full max-w-6xl flex-col px-4 py-6 sm:px-6 lg:px-8">
	<header class="mb-4 flex items-center justify-between gap-3">
		<div>
			<h1 class="text-xl font-semibold tracking-tight">Jotty</h1>
			<p class="text-muted-foreground text-sm">Capture and organize tasks fast</p>
		</div>
		<nav class="flex items-center gap-2">
			<Button href="/overview" variant="outline">Overview</Button>
			<Button href="/projects" variant="outline">Projects</Button>
		</nav>
	</header>

	<Separator class="mb-6" />

	{@render children()}
</main>
