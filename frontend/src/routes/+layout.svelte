<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { ModeWatcher } from "mode-watcher";
	import * as Sidebar from '$lib/components/ui/sidebar/index.js';
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
	import { Search, Bell, ChevronDown } from "lucide-svelte";
	import AppSidebar from '$lib/components/AppSidebar.svelte';
	import type { LayoutData } from './$types';

	let { data, children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<ModeWatcher defaultMode="dark" track={false} />

<Sidebar.Provider>
	<div class="flex h-screen w-full flex-col overflow-hidden">
		<!-- Global Header -->
		<header class="flex h-14 shrink-0 items-center gap-4 px-4 w-full z-50">
			<!-- Logo -->
			<div class="flex items-center gap-2 font-semibold text-lg text-primary mr-2">
				<div class="h-6 w-6 rounded-sm bg-primary text-primary-foreground flex items-center justify-center">
					<span class="text-xs font-bold">J</span>
				</div>
				Jotty
			</div>
			
			<Sidebar.Trigger class="text-muted-foreground hover:text-foreground" />
			
			<div class="ml-auto flex items-center gap-2 sm:gap-4">
				<button class="text-muted-foreground hover:text-foreground p-2 rounded-full hover:bg-muted/50 transition-colors">
					<Search class="h-5 w-5" />
				</button>
				<button class="text-muted-foreground hover:text-foreground p-2 rounded-full hover:bg-muted/50 transition-colors">
					<Bell class="h-5 w-5" />
				</button>
				
				<!-- User dropdown -->
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<button {...props} class="flex items-center gap-2 hover:bg-muted/50 rounded-full py-1 pl-1 pr-3 transition-colors ml-2">
								<div class="h-8 w-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-900 font-semibold text-sm">
									K
								</div>
								<span class="text-sm font-medium hidden sm:inline-block">krishna</span>
								<ChevronDown class="h-4 w-4 text-muted-foreground hidden sm:inline-block" />
							</button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-48">
						<DropdownMenu.Item>Settings</DropdownMenu.Item>
						<DropdownMenu.Item>Keyboard Shortcuts</DropdownMenu.Item>
						<DropdownMenu.Item>About</DropdownMenu.Item>
						<DropdownMenu.Separator />
						<DropdownMenu.Item>Logout</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</div>
		</header>

		<div class="flex flex-1 overflow-hidden relative">
			<AppSidebar projects={data.projects} />
			<Sidebar.Inset class="flex-1 overflow-y-auto overflow-x-hidden">
				<div class="flex flex-col gap-4 p-4 sm:p-6 md:p-8 max-w-6xl mx-auto w-full">
					{@render children()}
				</div>
			</Sidebar.Inset>
		</div>
	</div>
</Sidebar.Provider>
