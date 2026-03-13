import type { LayoutLoad } from './$types';
import { browser } from '$app/environment';

export const ssr = false;

export const load: LayoutLoad = async ({ fetch }) => {
	let projects: unknown[] = [];

	if (browser) {
		const token = localStorage.getItem('jotty_token');
		if (token) {
			try {
				const res = await fetch('/v1/projects', {
					headers: { Authorization: `Bearer ${token}` },
				});
				if (res.ok) {
					projects = await res.json();
				}
			} catch {
				// Backend unreachable — gracefully continue with empty projects
			}
		}
	}

	return { projects };
};