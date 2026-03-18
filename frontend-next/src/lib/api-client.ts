export function getBaseUrl() {
  return process.env.NEXT_PUBLIC_API_URL || "/api";
}

export async function fetchApiClient(endpoint: string, options: RequestInit = {}) {
  const baseUrl = getBaseUrl();
  const url = `${baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  
  const match = document.cookie.match(new RegExp("(^| )jotty_token=([^;]+)"));
  const token = match ? match[2] : "";
  
  const headers = new Headers(options.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  
  const res = await fetch(url, {
    ...options,
    headers,
  });
  
  return res;
}
