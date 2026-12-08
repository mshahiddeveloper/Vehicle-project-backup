import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie, getSessionFromRequest } from '@/lib/session';
import { clearBackendTokenCookie } from '@/lib/backendStaffSession';
import { logAuditEvent } from '@/lib/auditLogServer';
import { NO_STORE_HEADERS, validateCsrfOrigin } from '@/lib/apiSecurity';
import { getClientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const session = await getSessionFromRequest(req);

  if (session) {
    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'USER_LOGOUT',
      targetResource: 'USER',
      resourceId: session.id,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') || null,
    }).catch(() => {});
  }

  const res = NextResponse.json(
    {
      success: true,
      message: 'Logged out successfully.',
    },
    { headers: NO_STORE_HEADERS }
  );

  clearSessionCookie(res);
  clearBackendTokenCookie(res);
  return res;
}
