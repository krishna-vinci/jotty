<script lang="ts">
	import { onMount } from 'svelte';
	import { auth } from '$lib/stores/auth';
	import { totpApi, authApi } from '$lib/api/auth';
	import type { TOTPStatus, TOTPEnrollResponse } from '$lib/api/auth';

	// TOTP state
	let totpStatus = $state<TOTPStatus | null>(null);
	let enrolled = $state<TOTPEnrollResponse | null>(null);
	let passcode = $state('');
	let totpMsg = $state('');
	let totpError = $state('');
	let totpLoading = $state(false);

	// Password change state
	let currentPw = $state('');
	let newPw = $state('');
	let confirmPw = $state('');
	let pwMsg = $state('');
	let pwError = $state('');
	let pwLoading = $state(false);

	const token = $derived(auth.getToken());

	onMount(async () => {
		try {
			totpStatus = await totpApi.status();
		} catch {
			totpStatus = { enrolled: false, enabled: false };
		}
	});

	async function enroll() {
		totpError = '';
		totpLoading = true;
		try {
			enrolled = await totpApi.enroll();
			totpStatus = { enrolled: true, enabled: false };
		} catch (e: unknown) {
			totpError = e instanceof Error ? e.message : 'Could not enroll';
		} finally {
			totpLoading = false;
		}
	}

	async function enable() {
		totpError = '';
		totpLoading = true;
		try {
			await totpApi.enable(passcode);
			totpStatus = { enrolled: true, enabled: true };
			enrolled = null;
			passcode = '';
			totpMsg = '2FA enabled successfully!';
		} catch (e: unknown) {
			totpError = e instanceof Error ? e.message : 'Invalid code';
		} finally {
			totpLoading = false;
		}
	}

	async function disable() {
		if (!confirm('Are you sure you want to disable 2FA?')) return;
		totpError = '';
		totpLoading = true;
		try {
			await totpApi.disable();
			totpStatus = { enrolled: false, enabled: false };
			totpMsg = '2FA disabled.';
		} catch (e: unknown) {
			totpError = e instanceof Error ? e.message : 'Could not disable 2FA';
		} finally {
			totpLoading = false;
		}
	}

	async function changePassword(e: SubmitEvent) {
		e.preventDefault();
		pwMsg = '';
		pwError = '';
		if (newPw !== confirmPw) {
			pwError = 'Passwords do not match';
			return;
		}
		pwLoading = true;
		try {
			await authApi.changePassword(currentPw, newPw);
			pwMsg = 'Password changed successfully!';
			currentPw = '';
			newPw = '';
			confirmPw = '';
		} catch (e: unknown) {
			pwError = e instanceof Error ? e.message : 'Could not change password';
		} finally {
			pwLoading = false;
		}
	}
</script>

<svelte:head>
	<title>Security Settings — Jotty</title>
</svelte:head>

<div class="space-y-8 max-w-xl">
	<div>
		<h1 class="text-2xl font-bold">Security Settings</h1>
		<p class="text-sm text-muted-foreground mt-1">Manage your password and two-factor authentication.</p>
	</div>

	<!-- 2FA Section -->
	<section class="rounded-xl border border-border p-6 space-y-4">
		<div class="flex items-center justify-between">
			<div>
				<h2 class="font-semibold text-base">Two-Factor Authentication</h2>
				<p class="text-sm text-muted-foreground">Add an extra layer of security to your account.</p>
			</div>
			{#if totpStatus?.enabled}
				<span class="text-xs font-medium bg-green-500/15 text-green-400 px-2.5 py-1 rounded-full">Enabled</span>
			{:else}
				<span class="text-xs font-medium bg-muted text-muted-foreground px-2.5 py-1 rounded-full">Disabled</span>
			{/if}
		</div>

		{#if totpMsg}
			<div class="text-sm text-green-400 bg-green-500/10 border border-green-500/20 rounded-md px-4 py-2">
				{totpMsg}
			</div>
		{/if}
		{#if totpError}
			<div class="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-4 py-2">
				{totpError}
			</div>
		{/if}

		{#if totpStatus?.enabled}
			<!-- Already enabled — offer disable -->
			<button onclick={disable} disabled={totpLoading}
				class="rounded-md border border-destructive/50 px-4 py-2 text-sm text-destructive hover:bg-destructive/10 disabled:opacity-50 transition-colors">
				{totpLoading ? 'Disabling…' : 'Disable 2FA'}
			</button>

		{:else if totpStatus?.enrolled && !enrolled}
			<!-- Enrolled but not enabled: re-enroll flow lost — allow disable + re-enroll -->
			<p class="text-sm text-muted-foreground">TOTP is enrolled but not yet enabled. Scan the QR code below and enter a code.</p>
			<button onclick={enroll} disabled={totpLoading}
				class="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
				{totpLoading ? 'Generating…' : 'Re-generate QR Code'}
			</button>

		{:else if enrolled}
			<!-- Enrollment just happened — show QR + verify form -->
			<div class="space-y-4">
				<p class="text-sm text-muted-foreground">
					Scan this QR code with your authenticator app (Google Authenticator, Authy, etc.), then enter the 6-digit code to activate.
				</p>
				<div class="flex justify-center rounded-xl bg-white p-3">
					<img src="/v1/totp/qrcode?t={Date.now()}"
						alt="TOTP QR Code"
						class="h-48 w-48"
						onerror={(e) => { if (e.currentTarget) (e.currentTarget as HTMLImageElement).style.display='none'; }}
					/>
				</div>
				<details class="text-xs text-muted-foreground">
					<summary class="cursor-pointer hover:text-foreground">Manual entry key</summary>
					<code class="block mt-2 break-all font-mono bg-muted rounded px-2 py-1">{enrolled.secret}</code>
				</details>
				<div class="space-y-2">
					<label for="totp-code" class="text-sm font-medium">Verification Code</label>
					<input id="totp-code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"
						bind:value={passcode}
						placeholder="000000"
						class="w-full rounded-md border border-input bg-background px-3 py-2 text-center text-xl font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-ring"
					/>
				</div>
				<button onclick={enable} disabled={totpLoading || passcode.length !== 6}
					class="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
					{totpLoading ? 'Enabling…' : 'Enable 2FA'}
				</button>
			</div>

		{:else}
			<!-- Not enrolled at all -->
			<button onclick={enroll} disabled={totpLoading}
				class="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
				{totpLoading ? 'Generating…' : 'Set Up 2FA'}
			</button>
		{/if}
	</section>

	<!-- Password Change Section -->
	<section class="rounded-xl border border-border p-6 space-y-4">
		<div>
			<h2 class="font-semibold text-base">Change Password</h2>
			<p class="text-sm text-muted-foreground">Update your account password.</p>
		</div>

		{#if pwMsg}
			<div class="text-sm text-green-400 bg-green-500/10 border border-green-500/20 rounded-md px-4 py-2">{pwMsg}</div>
		{/if}
		{#if pwError}
			<div class="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-4 py-2">{pwError}</div>
		{/if}

		<form onsubmit={changePassword} class="space-y-3">
			<div class="space-y-1">
				<label for="current-pw" class="text-sm font-medium">Current Password</label>
				<input id="current-pw" type="password" bind:value={currentPw} required autocomplete="current-password"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
			</div>
			<div class="space-y-1">
				<label for="new-pw" class="text-sm font-medium">New Password</label>
				<input id="new-pw" type="password" bind:value={newPw} required minlength="8" autocomplete="new-password"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
			</div>
			<div class="space-y-1">
				<label for="confirm-pw" class="text-sm font-medium">Confirm New Password</label>
				<input id="confirm-pw" type="password" bind:value={confirmPw} required autocomplete="new-password"
					class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
			</div>
			<button type="submit" disabled={pwLoading}
				class="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
				{pwLoading ? 'Saving…' : 'Update Password'}
			</button>
		</form>
	</section>
</div>
