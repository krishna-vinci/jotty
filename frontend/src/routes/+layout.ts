import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ fetch }) => {
	const res = await fetch('/v1/projects');
	let projects = [];
	if (res.ok) {
		projects = await res.json();
	}
	return { projects };
};