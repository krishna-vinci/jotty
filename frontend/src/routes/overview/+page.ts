import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent }) => {
	const parentData = await parent();
	const tasksRes = await fetch('/v1/tasks');
	let tasks = [];
	if (tasksRes.ok) {
		tasks = await tasksRes.json();
	}
	return {
		projects: parentData.projects,
		tasks
	};
};
