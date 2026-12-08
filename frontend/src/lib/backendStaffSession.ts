import { NextRequest, NextResponse } from 'next/server';

export const BACKEND_TOKEN_COOKIE = 'safarpk_backend_token';
const BACKEND_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function backendBaseUrl(): string {
  const configured = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL;
  const base = configured ? configured.replace(/\/$/, '') : 'http://localhost:3001';
  return base.endsWith('/api/v1') ? base : `${base}/api/v1`;
}

export function setBackendTokenCookie(res: NextResponse, accessToken: string): void {
  res.cookies.set(BACKEND_TOKEN_COOKIE, accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: BACKEND_TOKEN_MAX_AGE_SECONDS,
  });
}

export function clearBackendTokenCookie(res: NextResponse): void {
  res.cookies.set(BACKEND_TOKEN_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export function getBackendToken(req: NextRequest): string | null {
  return req.cookies.get(BACKEND_TOKEN_COOKIE)?.value || null;
}

export async function forwardStaffRequest(
  req: NextRequest,
  method: 'GET' | 'POST' | 'PATCH',
  backendPath: string,
  body?: unknown
): Promise<NextResponse> {
  const token = getBackendToken(req);
  if (!token) {
    return NextResponse.json(
      { success: false, error: 'Staff session is missing its backend token. Please sign out and sign in again.' },
      { status: 401 }
    );
  }

  const url = new URL(`${backendBaseUrl()}${backendPath}`);
  if (method === 'GET') {
    req.nextUrl.searchParams.forEach((value, key) => url.searchParams.set(key, value));
  }

  try {
    const response = await fetch(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => null);
    return NextResponse.json(
      payload ?? { success: false, error: 'Backend returned an invalid response.' },
      { status: response.status, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json({ success: false, error: 'Staff service is temporarily unavailable.' }, { status: 503 });
  }
}
