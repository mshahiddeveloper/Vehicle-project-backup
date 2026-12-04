export class BackendApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'BackendApiError';
  }
}

function getBackendApiBaseUrl(): string {
  const configuredUrl = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL;
  const baseUrl = configuredUrl
    ? configuredUrl.replace(/\/$/, '')
    : 'http://localhost:3001';

  return baseUrl.endsWith('/api/v1') ? baseUrl : `${baseUrl}/api/v1`;
}

export async function postBackendJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${getBackendApiBaseUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'message' in payload
        ? payload.message
        : undefined;
    const safeMessage = Array.isArray(message)
      ? message.filter((item): item is string => typeof item === 'string').join(' ')
      : typeof message === 'string'
        ? message
        : 'Authentication service request failed.';
    throw new BackendApiError(safeMessage, response.status);
  }

  if (!payload || typeof payload !== 'object') {
    throw new BackendApiError('Authentication service returned an invalid response.', 502);
  }

  return payload as T;
}
