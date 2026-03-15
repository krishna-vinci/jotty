// @ts-nocheck
import type { PageLoad } from './$types';
import { authHeaders } from '$lib/auth-fetch';

export const load = async ({ params, fetch, parent }: Parameters<PageLoad>[0]) => {
	const projectId = params.id;

	const parentData = await parent();
	const projects = parentData.projects || [];

	let project: any = projects.find((p: any) => p.name.toLowerCase() === projectId.toLowerCase());

	const tasksRes = await fetch('/v1/tasks', authHeaders());
	let allTasks = [];
	if (tasksRes.ok) {
		allTasks = await tasksRes.json();
	}

	let tasks = [];
	if (project) {
		tasks = allTasks.filter((t: any) => t.project_id === project.id);
	} else if (projectId.toLowerCase() === 'inbox') {
		tasks = allTasks.filter((t: any) => t.project_id === null);
	}

	return {
		projectId,
		project,
		tasks
	};
};
