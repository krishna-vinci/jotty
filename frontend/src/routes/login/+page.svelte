<script lang="ts">
	import { goto } from '$app/navigation';
	import { auth } from '$lib/stores/auth';
	import { authApi } from '$lib/api/auth';

	let username = $state('');
	let password = $state('');
	let error = $state('');
	let loading = $state(false);

	async function handleLogin(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		loading = true;
		try {
			const res = await authApi.login({ username, password });
			if (res.totp_required && res.partial_token) {
				// Store partial token and redirect to TOTP step
				sessionStorage.setItem('jotty_partial_token', res.partial_token);
				goto('/login/totp');
			} else if (res.token) {
				auth.setToken(res.token);
				await auth.loadUser();
				goto('/');
			}
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Login failed';
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>Login — Jotty</title>
</svelte:head>

<div class="min-h-screen flex items-center justify-center bg-background px-4">
	<div class="w-full max-w-sm space-y-6">
		<!-- Logo / Brand -->
		<div class="text-center space-y-2">
			<div class="mx-auto h-12 w-12 rounded-xl bg-primary flex items-center justify-center">
				<span class="text-xl font-bold text-primary-foreground">J</span>
			</div>
			<h1 class="text-2xl font-bold">Welcome back</h1>
			<p class="text-sm text-muted-foreground">Sign in to your Jotty account</p>
		</div>

		<!-- Form -->
		<form onsubmit={handleLogin} class="space-y-4">
			{#if error}
				<div class="rounded-md bg-destructive/10 border border-destructive/30 px-4 py-3 text-sm text-destructive">
					{error}
				</div>
			{/if}

			<div class="space-y-2">
				<label for="username" class="text-sm font-medium">Username or Email</label>
				<input
					id="username"
					type="text"
					bind:value={username}
					placeholder="admin"
					required
					autocomplete="username"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
				/>
			</div>

			<div class="space-y-2">
				<label for="password" class="text-sm font-medium">Password</label>
				<input
					id="password"
					type="password"
					bind:value={password}
					placeholder="••••••••"
					required
					autocomplete="current-password"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
				/>
			</div>

			<button
				type="submit"
				disabled={loading}
				class="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
			>
				{loading ? 'Signing in…' : 'Sign In'}
			</button>
		</form>

		<p class="text-center text-sm text-muted-foreground">
			Don't have an account?
			<a href="/register" class="font-medium text-primary hover:underline">Register</a>
		</p>
	</div>
</div>
