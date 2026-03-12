import type { PageLoad } from './$types';
import { authHeaders } from '$lib/auth-fetch';

export const load: PageLoad = async ({ fetch, parent }) => {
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
