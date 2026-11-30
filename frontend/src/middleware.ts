import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import {
  getAllowedOrigins,
  validateCsrfOrigin,
  NO_STORE_HEADERS,
} from '@/lib/apiSecurity';

export const config = {
  matcher: ['/api/:path*'],
};

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const origin = req.headers.get('origin');
  const allowedOrigins = getAllowedOrigins(req);

  let isOriginAllowed = true;
  let normalizedOrigin = '';

  if (origin) {
    try {
      normalizedOrigin = new URL(origin).origin.toLowerCase();
      isOriginAllowed = allowedOrigins.has(normalizedOrigin);
    } catch {
      isOriginAllowed = false;
    }
  }

  // 1. Strict CORS preflight & cross-origin rejection
  if (!isOriginAllowed) {
    return NextResponse.json(
      { success: false, error: 'Forbidden: Cross-origin request blocked by CORS policy.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (req.method === 'OPTIONS') {
    const preflightHeaders: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
      ...NO_STORE_HEADERS,
    };
    if (normalizedOrigin) {
      preflightHeaders['Access-Control-Allow-Origin'] = origin!;
    }
    return new NextResponse(null, { status: 204, headers: preflightHeaders });
  }

  // 2. CSRF protection on state-changing requests
  const csrfError = validateCsrfOrigin(req);
  if (csrfError) {
    return csrfError;
  }

  // 3. Edge JWT/Cookie pre-check for /api/admin/*
  // Public/partner read of active plans and promo validation are explicitly exempted
  const isPublicOrPartnerAdminRoute =
    (pathname === '/api/admin/plans' && req.method === 'GET') ||
    (pathname === '/api/admin/promos/validate' && req.method === 'POST');

  if (pathname.startsWith('/api/admin') && !isPublicOrPartnerAdminRoute) {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Administrative authentication required.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }
    if (session.role !== 'SUPER_ADMIN' && session.role !== 'AGENT') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrative privileges required.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
  }

  const res = NextResponse.next();
  res.headers.set('Cache-Control', 'no-store, max-age=0');
  res.headers.set('Pragma', 'no-cache');
  res.headers.set('Vary', 'Origin');

  if (normalizedOrigin) {
    res.headers.set('Access-Control-Allow-Origin', origin!);
    res.headers.set('Access-Control-Allow-Credentials', 'true');
  }

  return res;
}
