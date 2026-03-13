// @ts-nocheck
import type { LayoutLoad } from './$types';

export const load = async ({ fetch }: Parameters<LayoutLoad>[0]) => {
	const res = await fetch('/v1/projects');
	let projects = [];
	if (res.ok) {
		projects = await res.json();
	}
	return { projects };
};