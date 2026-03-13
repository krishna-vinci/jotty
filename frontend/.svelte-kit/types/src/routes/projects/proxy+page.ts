// @ts-nocheck
import type { PageLoad } from './$types';
import { authHeaders } from '$lib/auth-fetch';

export const load = async ({ fetch }: Parameters<PageLoad>[0]) => {
	const res = await fetch('/v1/projects', authHeaders());
	let projects = [];
	if (res.ok) {
		projects = await res.json();
	}
	return { projects };
};
