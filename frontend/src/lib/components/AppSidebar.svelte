<script lang="ts">
	import { page } from '$app/stores';
	import * as Sidebar from '$lib/components/ui/sidebar/index.js';
	import { Inbox, CalendarDays, CalendarClock, Hash, Users, List, Plus, Sun, Moon, Star } from 'lucide-svelte';
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
	import { setMode, resetMode } from "mode-watcher";
	
	
	let { projects = [] }: { projects?: any[] } = $props();
</script>
<Sidebar.Root>
	<Sidebar.Content class="pt-4">
		<Sidebar.Group>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/overview'}>
							{#snippet child({ props })}
								<a href="/overview" {...props}>
									<CalendarDays class="h-4 w-4" />
									<span>Overview</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/upcoming'}>
							{#snippet child({ props })}
								<a href="/upcoming" {...props}>
									<CalendarClock class="h-4 w-4" />
									<span>Upcoming</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/projects'}>
							{#snippet child({ props })}
								<a href="/projects" {...props}>
									<List class="h-4 w-4" />
									<span>Projects</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/labels'}>
							{#snippet child({ props })}
								<a href="/labels" {...props}>
									<Hash class="h-4 w-4" />
									<span>Labels</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/projects/favorites'}>
							{#snippet child({ props })}
								<a href="/projects/favorites" {...props}>
									<Star class="h-4 w-4" />
									<span>Favorites</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>

		<Sidebar.Group>
			<Sidebar.GroupLabel>Projects</Sidebar.GroupLabel>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					<Sidebar.MenuItem>
						<Sidebar.MenuButton isActive={($page.url.pathname as string) === '/projects/inbox'}>
							{#snippet child({ props })}
								<a href="/projects/inbox" {...props}>
									<Inbox class="h-4 w-4" />
									<span>Inbox</span>
								</a>
							{/snippet}
						</Sidebar.MenuButton>
					</Sidebar.MenuItem>
					{#each projects as project}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton isActive={($page.url.pathname as string) === `/projects/${project.name}`}>
								{#snippet child({ props })}
									<a href="/projects/{project.name}" {...props}>
										<Hash class="h-4 w-4" />
										<span>{project.name}</span>
									</a>
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
	<Sidebar.Footer>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Sidebar.MenuButton {...props}>
								<Sun class="h-4 w-4 block dark:hidden" />
								<Moon class="h-4 w-4 hidden dark:block" />
								<span>Toggle Theme</span>
							</Sidebar.MenuButton>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content side="top" align="start">
						<DropdownMenu.Item onclick={() => setMode("light")}>Light</DropdownMenu.Item>
						<DropdownMenu.Item onclick={() => setMode("dark")}>Dark</DropdownMenu.Item>
						<DropdownMenu.Item onclick={() => resetMode()}>System</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
	<Sidebar.Rail />
</Sidebar.Root>
