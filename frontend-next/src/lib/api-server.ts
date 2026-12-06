import { cookies } from "next/headers";

function getBaseUrl() {
  // Use internal URL on server, same-origin URL on client
  if (typeof window === "undefined") {
    const configuredApiBase = process.env.INTERNAL_API_URL || process.env.API_BASE_URL || "http://backend:8000";
    return configuredApiBase.replace(/\/api\/?$/, "");
  }
  return process.env.NEXT_PUBLIC_API_URL || "/api";
}

export async function fetchApiServer(endpoint: string, options: RequestInit = {}) {
  const baseUrl = getBaseUrl();
  const url = `${baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  
  const cookieStore = await cookies();
  const token = cookieStore.get("__Host-jotty_session")?.value || cookieStore.get("jotty_token")?.value;
  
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
