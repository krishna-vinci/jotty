import type { PageLoad } from './$types';
import { authHeaders } from '$lib/auth-fetch';

export const load: PageLoad = async ({ fetch }) => {
	const res = await fetch('/v1/projects', authHeaders());
	let projects = [];
	if (res.ok) {
		projects = await res.json();
	}
	return { projects };
};
