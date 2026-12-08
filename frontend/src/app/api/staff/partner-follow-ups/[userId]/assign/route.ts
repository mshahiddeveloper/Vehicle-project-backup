import { NextRequest } from 'next/server';
import { isValidUuid, requireRoles, validateCsrfOrigin } from '@/lib/apiSecurity';
import { forwardStaffRequest } from '@/lib/backendStaffSession';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: { userId: string } }) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  if (!isValidUuid(params.userId)) {
    return Response.json({ success: false, error: 'Invalid partner id.' }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  return forwardStaffRequest(req, 'POST', `/agent/partner-follow-ups/${params.userId}/assign`, body);
}
