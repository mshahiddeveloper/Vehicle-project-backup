import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie, getSessionFromRequest, getSessionRoleForAccount } from '@/lib/session';
import { getNeonSqlClient } from '@/lib/db';
import { getLegacySessionUser } from '@/lib/legacyAuth';
import { NO_STORE_HEADERS, isValidUuid } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function unauthenticatedResponse() {
  const res = NextResponse.json(
    { authenticated: false, user: null },
    { status: 401, headers: NO_STORE_HEADERS }
  );
  clearSessionCookie(res);
  return res;
}

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isValidUuid(session.id)) {
    return unauthenticatedResponse();
  }

  try {
    const legacy = await getLegacySessionUser(session.id, session.role);
    if (legacy.kind === 'blocked' || legacy.kind === 'invalid') {
      return unauthenticatedResponse();
    }
    if (legacy.kind === 'success') {
      return NextResponse.json(
        { authenticated: true, user: legacy.user },
        { headers: NO_STORE_HEADERS }
      );
    }

    const sql = getNeonSqlClient();
    const rows = await sql`
      SELECT
        u.id,
        u.phone,
        u.email,
        u."userType" AS user_type,
        u."accountStatus" AS account_status,
        u."phoneVerified" AS phone_verified,
        u."deletedAt" AS deleted_at,
        c.code AS country_code,
        c."currencyCode" AS currency,
        COALESCE(cp."displayName", lp."displayName", dp."displayName") AS display_name,
        COALESCE(cp."firstName", lp."firstName", dp."firstName", ap."firstName") AS first_name,
        COALESCE(cp."lastName", lp."lastName", dp."lastName", ap."lastName") AS last_name,
        lp."businessName" AS business_name,
        lp."providerSubtype" AS provider_subtype,
        COALESCE(cp.city, lp.city, dp.city) AS city,
        COALESCE(cp."profileImageUrl", lp."profileImageUrl", dp."profileImageUrl") AS avatar_url,
        COALESCE(cp."identityVerified", lp."identityVerified", dp."identityVerified", false) AS identity_verified,
        ap."assignedCountries" AS assigned_countries
      FROM "User" u
      JOIN "Country" c ON c.id = u."countryId"
      LEFT JOIN "CustomerProfile" cp ON cp."userId" = u.id
      LEFT JOIN "ListerProfile" lp ON lp."userId" = u.id
      LEFT JOIN "DriverProfile" dp ON dp."userId" = u.id
      LEFT JOIN "AgentProfile" ap ON ap."userId" = u.id
      WHERE u.id = ${session.id}
      LIMIT 1;
    `;

    const user = rows[0];
    if (
      !user ||
      user.deleted_at ||
      ['BLOCKED', 'REJECTED'].includes(String(user.account_status).toUpperCase())
    ) {
      return unauthenticatedResponse();
    }

    const role = getSessionRoleForAccount(String(user.user_type), user.provider_subtype);
    if (!role || role !== session.role) {
      return unauthenticatedResponse();
    }

    const name =
      user.display_name ||
      [user.first_name, user.last_name].filter(Boolean).join(' ') ||
      user.phone;

    return NextResponse.json(
      {
        authenticated: true,
        user: {
          id: user.id,
          phone: user.phone,
          email: user.email || undefined,
          name,
          businessName: user.business_name || undefined,
          role,
          providerSubtype: user.provider_subtype || undefined,
          city: user.city || undefined,
          countryCode: user.country_code,
          kycStatus: user.identity_verified ? 'VERIFIED' : 'UNVERIFIED',
          phoneVerified: Boolean(user.phone_verified),
          avatarUrl: user.avatar_url || undefined,
          currency: user.currency || 'PKR',
          assignedCountries: user.assigned_countries || undefined,
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    console.error('Auth session database validation failed.');
    return NextResponse.json(
      { authenticated: false, user: null, error: 'Unable to validate session.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
