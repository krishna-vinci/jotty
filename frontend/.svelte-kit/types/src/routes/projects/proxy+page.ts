// @ts-nocheck
import type { PageLoad } from './$types';

export const load = async ({ fetch }: Parameters<PageLoad>[0]) => {
	const res = await fetch('/v1/projects');
	const projects = await res.json();

	return {
		projects
	};
};
