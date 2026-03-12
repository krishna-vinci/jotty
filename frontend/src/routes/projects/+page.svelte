<script lang="ts">
	import { onMount } from 'svelte';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import * as Separator from '$lib/components/ui/separator/index.js';

	type Team = {
		id: number;
		name: string;
		description?: string | null;
		created_at: string;
	};

	type Project = {
		id: number;
		name: string;
		description?: string | null;
		prompt?: string | null;
		is_persistent: boolean;
		created_at: string;
	};

	type SharePermission = 'read' | 'write' | 'admin';

	type ProjectUserShare = {
		id: number;
		project_id: number;
		member_identifier: string;
		permission: SharePermission;
		created_at: string;
	};

	type ProjectTeamShare = {
		id: number;
		project_id: number;
		team_id: number;
		permission: SharePermission;
		created_at: string;
	};

	type ProjectSharesResponse = {
		users: ProjectUserShare[];
		teams: ProjectTeamShare[];
	};

	const permissionOptions: SharePermission[] = ['read', 'write', 'admin'];

	let isLoading = true;
	let isSubmitting = false;
	let projects: Project[] = [];
	let teams: Team[] = [];
	let selectedProjectId: number | null = null;
	let selectedPermission: SharePermission = 'read';
	let memberIdentifier = '';
	let selectedTeamId: number | null = null;
	let newTeamName = '';
	let newTeamDescription = '';
	let projectShares: ProjectSharesResponse = { users: [], teams: [] };
	let errorMessage: string | null = null;
	let successMessage: string | null = null;

	$: selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

	const resetMessages = (): void => {
		errorMessage = null;
		successMessage = null;
	};

	const loadProjects = async (): Promise<void> => {
		const response = await fetch('/v1/projects');
		if (!response.ok) {
			throw new Error(`Failed to load projects (${response.status})`);
		}
		projects = await response.json();
		if (!selectedProjectId && projects.length > 0) {
			selectedProjectId = projects[0].id;
		}
	};

	const loadTeams = async (): Promise<void> => {
		const response = await fetch('/v1/teams');
		if (!response.ok) {
			throw new Error(`Failed to load teams (${response.status})`);
		}
		teams = await response.json();
		if (!selectedTeamId && teams.length > 0) {
			selectedTeamId = teams[0].id;
		}
	};

	const loadProjectShares = async (): Promise<void> => {
		if (!selectedProjectId) {
			projectShares = { users: [], teams: [] };
			return;
		}

		const response = await fetch(`/v1/projects/${selectedProjectId}/shares`);
		if (!response.ok) {
			throw new Error(`Failed to load project shares (${response.status})`);
		}

		projectShares = await response.json();
	};

	const loadAll = async (): Promise<void> => {
		isLoading = true;
		try {
			await loadProjects();
			await loadTeams();
			await loadProjectShares();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to load teams foundation data.';
		} finally {
			isLoading = false;
		}
	};

	onMount(async () => {
		await loadAll();
	});

	async function handleProjectSelection(event: Event): Promise<void> {
		const idValue = Number((event.currentTarget as HTMLSelectElement).value);
		selectedProjectId = Number.isFinite(idValue) ? idValue : null;
		resetMessages();
		try {
			await loadProjectShares();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to refresh project shares.';
		}
	}

	async function createTeam(): Promise<void> {
		resetMessages();
		if (!newTeamName.trim()) {
			errorMessage = 'Team name is required.';
			return;
		}

		isSubmitting = true;
		try {
			const response = await fetch('/v1/teams', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					name: newTeamName,
					description: newTeamDescription || null
				})
			});

			if (!response.ok) {
				throw new Error(`Failed to create team (${response.status})`);
			}

			const createdTeam: Team = await response.json();
			teams = [createdTeam, ...teams.filter((team) => team.id !== createdTeam.id)];
			selectedTeamId = createdTeam.id;
			newTeamName = '';
			newTeamDescription = '';
			successMessage = `Team "${createdTeam.name}" created.`;
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to create team.';
		} finally {
			isSubmitting = false;
		}
	}

	async function addUserShare(): Promise<void> {
		resetMessages();
		if (!selectedProjectId) {
			errorMessage = 'Select a project first.';
			return;
		}
		if (!memberIdentifier.trim()) {
			errorMessage = 'Member identifier is required.';
			return;
		}

		isSubmitting = true;
		try {
			const response = await fetch(`/v1/projects/${selectedProjectId}/shares/users`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					member_identifier: memberIdentifier,
					permission: selectedPermission
				})
			});

			if (!response.ok) {
				throw new Error(`Failed to save user share (${response.status})`);
			}

			memberIdentifier = '';
			await loadProjectShares();
			successMessage = 'User share saved.';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to save user share.';
		} finally {
			isSubmitting = false;
		}
	}

	async function addTeamShare(): Promise<void> {
		resetMessages();
		if (!selectedProjectId) {
			errorMessage = 'Select a project first.';
			return;
		}
		if (!selectedTeamId) {
			errorMessage = 'Select a team first.';
			return;
		}

		const parsedTeamId = Number(selectedTeamId);
		if (!Number.isFinite(parsedTeamId)) {
			errorMessage = 'Selected team is invalid.';
			return;
		}

		isSubmitting = true;
		try {
			const response = await fetch(`/v1/projects/${selectedProjectId}/shares/teams`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					team_id: parsedTeamId,
					permission: selectedPermission
				})
			});

			if (!response.ok) {
				throw new Error(`Failed to save team share (${response.status})`);
			}

			await loadProjectShares();
			successMessage = 'Team share saved.';
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to save team share.';
		} finally {
			isSubmitting = false;
		}
	}
</script>

<section class="space-y-4">
	<Card.Root>
		<Card.Header>
			<Card.Title>Projects</Card.Title>
			<Card.Description>
				Teams foundation: create teams and attach user/team project shares with permission levels.
			</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			{#if isLoading}
				<p class="text-sm text-muted-foreground">Loading teams and project sharing foundation...</p>
			{:else}
				<div class="grid gap-4 md:grid-cols-2">
					<div class="space-y-3 rounded-md border p-4">
						<h3 class="text-sm font-semibold">Create Team</h3>
						<Input placeholder="Team name" bind:value={newTeamName} disabled={isSubmitting} />
						<Input
							placeholder="Description (optional)"
							bind:value={newTeamDescription}
							disabled={isSubmitting}
						/>
						<Button type="button" variant="outline" disabled={isSubmitting} onclick={createTeam}>
							Create Team
						</Button>
					</div>

					<div class="space-y-3 rounded-md border p-4">
						<h3 class="text-sm font-semibold">Project Share Setup</h3>
						<label class="text-muted-foreground text-xs" for="project-select">Project</label>
						<select
							id="project-select"
							class="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:ring-1 focus-visible:outline-none"
							disabled={isSubmitting || projects.length === 0}
							value={selectedProjectId ?? ''}
							onchange={handleProjectSelection}
						>
							{#if projects.length === 0}
								<option value="">No projects</option>
							{:else}
								{#each projects as project}
									<option value={project.id}>{project.name}</option>
								{/each}
							{/if}
						</select>

						<label class="text-muted-foreground text-xs" for="permission-select">Permission</label>
						<select
							id="permission-select"
							class="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:ring-1 focus-visible:outline-none"
							disabled={isSubmitting}
							bind:value={selectedPermission}
						>
							{#each permissionOptions as permission}
								<option value={permission}>{permission}</option>
							{/each}
						</select>
					</div>
				</div>

				<Separator.Root />

				<div class="grid gap-4 md:grid-cols-2">
					<div class="space-y-3 rounded-md border p-4">
						<h3 class="text-sm font-semibold">Share with Member</h3>
						<Input
							placeholder="member identifier (email or username)"
							bind:value={memberIdentifier}
							disabled={isSubmitting || !selectedProjectId}
						/>
						<Button
							type="button"
							variant="outline"
							disabled={isSubmitting || !selectedProjectId}
							onclick={addUserShare}
						>
							Save Member Share
						</Button>
					</div>

					<div class="space-y-3 rounded-md border p-4">
						<h3 class="text-sm font-semibold">Share with Team</h3>
						<select
							class="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:ring-1 focus-visible:outline-none"
							disabled={isSubmitting || teams.length === 0 || !selectedProjectId}
							bind:value={selectedTeamId}
						>
							{#if teams.length === 0}
								<option value="">No teams</option>
							{:else}
								{#each teams as team}
									<option value={team.id}>{team.name}</option>
								{/each}
							{/if}
						</select>
						<Button
							type="button"
							variant="outline"
							disabled={isSubmitting || !selectedProjectId || teams.length === 0}
							onclick={addTeamShare}
						>
							Save Team Share
						</Button>
					</div>
				</div>

				{#if errorMessage}
					<p class="text-sm text-red-600">{errorMessage}</p>
				{/if}

				{#if successMessage}
					<p class="text-sm text-green-600">{successMessage}</p>
				{/if}

				<div class="space-y-3">
					<h3 class="text-sm font-semibold">{selectedProject?.name ?? 'Selected Project'} Shares</h3>
					<div class="grid gap-4 md:grid-cols-2">
						<div class="rounded-md border p-3">
							<p class="mb-2 text-xs font-medium">User Shares</p>
							<Table.Root>
								<Table.Header>
									<Table.Row>
										<Table.Head>Member</Table.Head>
										<Table.Head>Permission</Table.Head>
									</Table.Row>
								</Table.Header>
								<Table.Body>
									{#if projectShares.users.length === 0}
										<Table.Row>
											<Table.Cell colspan={2} class="text-muted-foreground text-xs">
												No user shares.
											</Table.Cell>
										</Table.Row>
									{:else}
										{#each projectShares.users as share}
											<Table.Row>
												<Table.Cell>{share.member_identifier}</Table.Cell>
												<Table.Cell class="uppercase">{share.permission}</Table.Cell>
											</Table.Row>
										{/each}
									{/if}
								</Table.Body>
							</Table.Root>
						</div>

						<div class="rounded-md border p-3">
							<p class="mb-2 text-xs font-medium">Team Shares</p>
							<Table.Root>
								<Table.Header>
									<Table.Row>
										<Table.Head>Team</Table.Head>
										<Table.Head>Permission</Table.Head>
									</Table.Row>
								</Table.Header>
								<Table.Body>
									{#if projectShares.teams.length === 0}
										<Table.Row>
											<Table.Cell colspan={2} class="text-muted-foreground text-xs">
												No team shares.
											</Table.Cell>
										</Table.Row>
									{:else}
										{#each projectShares.teams as share}
											<Table.Row>
												<Table.Cell>
													{teams.find((team) => team.id === share.team_id)?.name ?? `Team #${share.team_id}`}
												</Table.Cell>
												<Table.Cell class="uppercase">{share.permission}</Table.Cell>
											</Table.Row>
										{/each}
									{/if}
								</Table.Body>
							</Table.Root>
						</div>
					</div>
				</div>
			{/if}
		</Card.Content>
	</Card.Root>
</section>
