import { browser } from '$app/environment';

/**
 * Creates fetch init with Authorization header from localStorage token.
 * Use in page load functions: `const res = await fetch(url, authHeaders());`
 */
export function authHeaders(): RequestInit {
	if (!browser) return {};
	const token = localStorage.getItem('jotty_token');
	if (!token) return {};
	return { headers: { Authorization: `Bearer ${token}` } };
}

/**
 * Convenience: merge auth header with custom RequestInit options.
 */
export function authInit(init?: RequestInit): RequestInit {
	if (!browser) return init ?? {};
	const token = localStorage.getItem('jotty_token');
	if (!token) return init ?? {};

	const headers = new Headers(init?.headers);
	headers.set('Authorization', `Bearer ${token}`);
	return { ...init, headers };
}
