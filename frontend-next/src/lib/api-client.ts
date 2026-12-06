import { enqueueMutation, rememberTasksFrom } from "@/lib/offline-queue"
import { classifyMutation, isNetworkError, referencesTempId } from "@/lib/offline-queue-core"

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

  const method = (options.method || "GET").toUpperCase();
  const mutation = typeof options.body === "string" || options.body == null ? classifyMutation(method, endpoint) : null;
  const queueNow = mutation && (
    navigator.onLine === false ||
    referencesTempId(endpoint, method, typeof options.body === "string" ? options.body : null)
  );
  if (mutation && queueNow) return enqueueMutation(mutation, method, endpoint, options, headers);

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch (error) {
    if (mutation && isNetworkError(error)) return enqueueMutation(mutation, method, endpoint, options, headers);
    throw error;
  }

  if (endpoint.split("?")[0].startsWith("/v1/tasks") && (method === "GET" || mutation?.kind === "patch" || mutation?.kind === "create")) void rememberTasksFrom(res);
  return res;
}
