export const apiBaseUrl = "/api";

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function requestJson<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, init);
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = typeof error?.message === "string" && error.message.trim()
      ? error.message
      : `API responded with ${response.status}`;
    throw new ApiError(response.status, message);
  }

  if (response.status === 204 || response.status === 205) return undefined as T;
  const text = await response.text();
  if (!text && init.method) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(response.status, "The server returned an invalid response.");
  }
}

export function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return requestJson(path, { signal });
}

function sendJson<T>(method: "POST" | "PUT" | "PATCH", path: string, body: unknown): Promise<T> {
  return requestJson(path, body === undefined ? { method } : {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return sendJson("POST", path, body);
}

export function putJson<T>(path: string, body: unknown): Promise<T> {
  return sendJson("PUT", path, body);
}

export function patchJson<T>(path: string, body: unknown): Promise<T> {
  return sendJson("PATCH", path, body);
}

export function deleteJson<T>(path: string): Promise<T> {
  return requestJson(path, { method: "DELETE" });
}
