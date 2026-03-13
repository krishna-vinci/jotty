// @ts-nocheck
import type { PageLoad } from './$types';
import { authHeaders } from '$lib/auth-fetch';

export const load = async ({ fetch, parent }: Parameters<PageLoad>[0]) => {
	const parentData = await parent();
	const tasksRes = await fetch('/v1/tasks', authHeaders());
	let tasks = [];
	if (tasksRes.ok) {
		tasks = await tasksRes.json();
	}
	return {
		projects: parentData.projects,
		tasks
	};
};
