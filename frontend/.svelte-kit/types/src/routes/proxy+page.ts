// @ts-nocheck
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load = async () => {
	throw redirect(307, '/overview');
};
;null as any as PageLoad;