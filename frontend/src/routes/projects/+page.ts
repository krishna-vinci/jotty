import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
	const res = await fetch('/v1/projects');
	const projects = await res.json();

	return {
		projects
	};
};
