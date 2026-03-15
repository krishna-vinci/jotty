<script lang="ts">
	import { auth } from '$lib/stores/auth';
	import { setMode, resetMode } from 'mode-watcher';
	import { Sun, Moon, Monitor } from 'lucide-svelte';

	const user = $derived($auth.user);
</script>

<svelte:head>
	<title>General Settings — Jotty</title>
</svelte:head>

<div class="space-y-8 max-w-2xl">
	<div>
		<h1 class="text-2xl font-bold">General Settings</h1>
		<p class="text-sm text-muted-foreground mt-1">Manage your account and appearance preferences.</p>
	</div>

	<!-- Personal Information -->
	<section class="rounded-xl border border-border p-6 space-y-5">
		<div>
			<h2 class="font-semibold text-base">Personal Information</h2>
			<p class="text-sm text-muted-foreground">Your account details.</p>
		</div>

		<div class="grid gap-4">
			<div class="grid grid-cols-[140px_1fr] items-center gap-4">
				<label for="username" class="text-sm font-medium text-muted-foreground">Username</label>
				<input
					id="username"
					type="text"
					value={user?.username ?? ''}
					disabled
					class="w-full rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground cursor-not-allowed"
				/>
			</div>
			<div class="grid grid-cols-[140px_1fr] items-center gap-4">
				<label for="email" class="text-sm font-medium text-muted-foreground">Email</label>
				<input
					id="email"
					type="email"
					value={user?.email ?? ''}
					disabled
					class="w-full rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground cursor-not-allowed"
				/>
			</div>
		</div>

		<p class="text-xs text-muted-foreground">Username and email changes coming soon.</p>
	</section>

	<!-- Appearance -->
	<section class="rounded-xl border border-border p-6 space-y-5">
		<div>
			<h2 class="font-semibold text-base">Appearance</h2>
			<p class="text-sm text-muted-foreground">Choose how Jotty looks.</p>
		</div>

		<div class="flex flex-wrap gap-3">
			<button
				onclick={() => setMode('light')}
				class="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border hover:bg-muted/60 hover:text-foreground text-sm text-muted-foreground transition-colors"
			>
				<Sun class="h-4 w-4" /> Light
			</button>
			<button
				onclick={() => setMode('dark')}
				class="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border hover:bg-muted/60 hover:text-foreground text-sm text-muted-foreground transition-colors"
			>
				<Moon class="h-4 w-4" /> Dark
			</button>
			<button
				onclick={() => resetMode()}
				class="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border hover:bg-muted/60 hover:text-foreground text-sm text-muted-foreground transition-colors"
			>
				<Monitor class="h-4 w-4" /> System
			</button>
		</div>
	</section>
</div>
