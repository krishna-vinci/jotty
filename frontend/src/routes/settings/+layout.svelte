<script lang="ts">
	import { page } from '$app/stores';
	import { User, Lock, Shield, Download, Upload } from 'lucide-svelte';
	import type { ComponentType } from 'svelte';

	const navItems: { href: string; label: string; icon: ComponentType }[] = [
		{ href: '/settings/general',  label: 'General',              icon: User },
		{ href: '/settings/security', label: 'Update Password',      icon: Lock },
		{ href: '/settings/security', label: 'Two-Factor Auth',      icon: Shield },
		{ href: '/settings/export',   label: 'Export & Backups',     icon: Download },
		{ href: '/settings/import',   label: 'Import from services', icon: Upload },
	];

	let { children } = $props();
	const currentPath = $derived($page.url.pathname);
</script>

<svelte:head>
	<title>Settings — Jotty</title>
</svelte:head>

<div class="flex flex-col md:flex-row gap-0 min-h-[calc(100vh-120px)]">
	<!-- Left nav -->
	<nav class="w-full md:w-56 flex-shrink-0 md:border-r border-border/60">
		<ul class="flex md:flex-col gap-1 p-2 overflow-x-auto md:overflow-visible">
			{#each navItems as item}
				<li class="flex-shrink-0">
					<a
						href={item.href}
						class="flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors whitespace-nowrap
							{currentPath === item.href
								? 'bg-primary/15 text-primary font-medium border-l-2 border-primary md:rounded-l-none'
								: 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'}"
					>
						<!-- svelte-ignore svelte_component_deprecated -->
						<svelte:component this={item.icon} class="h-4 w-4 flex-shrink-0" />
						{item.label}
					</a>
				</li>
			{/each}
		</ul>
	</nav>

	<!-- Content panel -->
	<div class="flex-1 p-6 md:p-8 min-w-0">
		{@render children()}
	</div>
</div>
