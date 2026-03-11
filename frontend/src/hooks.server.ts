import type { Handle } from '@sveltejs/kit';

const API_BASE_URL = process.env.API_BASE_URL || 'http://backend:8000';

export const handle: Handle = async ({ event, resolve }) => {
	if (event.url.pathname.startsWith('/api') || event.url.pathname.startsWith('/v1')) {
		const targetUrl = `${API_BASE_URL}${event.url.pathname}${event.url.search}`;
		
		const requestInit: RequestInit = {
			method: event.request.method,
			headers: event.request.headers,
		};
		
		// For POST/PUT requests, properly forward the body stream
		if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
			requestInit.body = event.request.body;
			// Required by Node.js fetch when streaming a body
			// @ts-ignore
			requestInit.duplex = 'half';
		}
		
		const response = await fetch(targetUrl, requestInit);
		return new Response(response.body, { status: response.status, headers: response.headers });
	}
	return resolve(event);
};
