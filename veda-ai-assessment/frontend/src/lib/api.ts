export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export async function getAssignmentAccess(signal?: AbortSignal | null) {
  const response = await fetch('/api/assignments/access', { cache: 'no-store', signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.token !== 'string') {
    return { error: data.error || 'Could not connect to the assessment desk.', status: response.ok ? 502 : response.status } as const;
  }
  return { token: data.token as string } as const;
}

export async function apiFetch(endpoint: string, options: RequestInit = {}) {
  const access = await getAssignmentAccess(options.signal);
  if (!access.token) return Response.json({ error: access.error }, { status: access.status });

  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${access.token}`);
  const url = new URL(endpoint, API_URL);
  if (url.origin !== new URL(API_URL).origin) throw new Error('Invalid assessment API address');
  return fetch(url, { ...options, credentials: 'omit', cache: 'no-store', redirect: 'error', headers });
}
