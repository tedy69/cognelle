export class RequestError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: "no-store" });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const details = data?.error ?? data;
    const message = typeof details?.message === "string"
      ? details.message
      : typeof details === "string"
        ? details
        : `The request failed (HTTP ${response.status}).`;
    throw new RequestError(message, response.status, details?.code);
  }
  return data as T;
}

export function json(method: string, payload: unknown): RequestInit {
  return { method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } };
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}
