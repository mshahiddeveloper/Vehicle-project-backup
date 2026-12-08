import { NextRequest } from 'next/server';
import { requireRoles } from '@/lib/apiSecurity';
import { forwardStaffRequest } from '@/lib/backendStaffSession';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  return forwardStaffRequest(req, 'GET', '/agent/partner-follow-ups');
}
