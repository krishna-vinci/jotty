import { writable } from 'svelte/store';
import { browser } from '$app/environment';
import { goto } from '$app/navigation';

export interface AuthUser {
	id: number;
	username: string;
	email: string;
	is_admin: boolean;
}

interface AuthState {
	token: string | null;
	user: AuthUser | null;
	loading: boolean;
}

const TOKEN_KEY = 'jotty_token';

function createAuthStore() {
	const initial: AuthState = {
		token: browser ? localStorage.getItem(TOKEN_KEY) : null,
		user: null,
		loading: false,
	};

	const { subscribe, set, update } = writable<AuthState>(initial);

	return {
		subscribe,

		setToken(token: string) {
			if (browser) localStorage.setItem(TOKEN_KEY, token);
			update((s) => ({ ...s, token }));
		},

		setUser(user: AuthUser) {
			update((s) => ({ ...s, user }));
		},

		async loadUser() {
			const token = browser ? localStorage.getItem(TOKEN_KEY) : null;
			if (!token) return;

			update((s) => ({ ...s, loading: true }));
			try {
				const res = await fetch('/v1/auth/me', {
					headers: { Authorization: `Bearer ${token}` },
				});
				if (res.ok) {
					const user: AuthUser = await res.json();
					update((s) => ({ ...s, token, user, loading: false }));
				} else {
					// Token invalid/expired — clear it
					this.logout();
				}
			} catch {
				update((s) => ({ ...s, loading: false }));
			}
		},

		logout() {
			if (browser) localStorage.removeItem(TOKEN_KEY);
			set({ token: null, user: null, loading: false });
			goto('/login');
		},

		getToken(): string | null {
			return browser ? localStorage.getItem(TOKEN_KEY) : null;
		},
	};
}

export const auth = createAuthStore();
