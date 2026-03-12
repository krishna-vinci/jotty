import type { Handle, HandleFetch } from '@sveltejs/kit';

// Determine the backend URL based on whether we're in Docker or running dev locally
const isLocalDev = process.env.NODE_ENV === 'development';
const API_BASE_URL = process.env.API_BASE_URL || (isLocalDev ? 'http://localhost:8911' : 'http://backend:8000');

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

export const handleFetch: HandleFetch = async ({ event, request, fetch }) => {
	// Handle server-side fetch during SSR
	if (request.url.startsWith(event.url.origin + '/v1') || request.url.startsWith(event.url.origin + '/api')) {
		const newUrl = request.url.replace(event.url.origin, API_BASE_URL);
		request = new Request(newUrl, request);
	}
	
	return fetch(request);
};
