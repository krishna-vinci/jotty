<script lang="ts">
	import { goto } from '$app/navigation';
	import { auth } from '$lib/stores/auth';
	import { authApi } from '$lib/api/auth';
	import { onMount } from 'svelte';

	let passcode = $state('');
	let error = $state('');
	let loading = $state(false);
	let partialToken = $state('');

	onMount(() => {
		partialToken = sessionStorage.getItem('jotty_partial_token') ?? '';
		if (!partialToken) goto('/login');
	});

	async function handleTOTP(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		loading = true;
		try {
			const res = await authApi.loginTotp(partialToken, passcode);
			if (res.token) {
				sessionStorage.removeItem('jotty_partial_token');
				auth.setToken(res.token);
				await auth.loadUser();
				goto('/');
			}
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Invalid passcode';
			passcode = '';
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>Two-Factor Auth — Jotty</title>
</svelte:head>

<div class="min-h-screen flex items-center justify-center bg-background px-4">
	<div class="w-full max-w-sm space-y-6">
		<div class="text-center space-y-2">
			<div class="mx-auto h-12 w-12 rounded-xl bg-primary flex items-center justify-center">
				<span class="text-xl font-bold text-primary-foreground">J</span>
			</div>
			<h1 class="text-2xl font-bold">Two-Factor Auth</h1>
			<p class="text-sm text-muted-foreground">
				Enter the 6-digit code from your authenticator app
			</p>
		</div>

		<form onsubmit={handleTOTP} class="space-y-4">
			{#if error}
				<div class="rounded-md bg-destructive/10 border border-destructive/30 px-4 py-3 text-sm text-destructive">
					{error}
				</div>
			{/if}

			<div class="space-y-2">
				<label for="passcode" class="text-sm font-medium">Authenticator Code</label>
				<input
					id="passcode"
					type="text"
					inputmode="numeric"
					pattern="[0-9]{6}"
					maxlength="6"
					bind:value={passcode}
					placeholder="000000"
					required
					autocomplete="one-time-code"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-center text-2xl font-mono tracking-widest placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
				/>
			</div>

			<button
				type="submit"
				disabled={loading || passcode.length !== 6}
				class="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
			>
				{loading ? 'Verifying…' : 'Verify'}
			</button>
		</form>

		<p class="text-center text-sm text-muted-foreground">
			<a href="/login" class="hover:underline text-muted-foreground">← Back to login</a>
		</p>
	</div>
</div>
