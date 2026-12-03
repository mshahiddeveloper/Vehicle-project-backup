import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie, getSessionFromRequest } from '@/lib/session';
import { getNeonSqlClient } from '@/lib/db';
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
    const sql = getNeonSqlClient();

    if (session.role === 'SUPER_ADMIN' || session.role === 'AGENT') {
      const staffRows = await sql`
        SELECT id, username, email, phone, full_name, role, is_active, permissions, ui_permissions, city
        FROM platform_staff
        WHERE id = ${session.id}::uuid
        LIMIT 1;
      `;

      if (staffRows.length > 0) {
        if (!staffRows[0].is_active) {
          return unauthenticatedResponse();
        }

        const staff = staffRows[0];
        return NextResponse.json(
          {
            authenticated: true,
            user: {
              id: staff.id,
              username: staff.username,
              phone: staff.phone,
              email: staff.email,
              name: staff.full_name,
              role: staff.role,
              city: staff.city || session.city || 'Islamabad',
              permissions: staff.permissions,
              uiPermissions: staff.ui_permissions,
              isStaff: true,
            },
          },
          { headers: NO_STORE_HEADERS }
        );
      }
    }

    await sql`
      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS default_promo_code TEXT,
      ADD COLUMN IF NOT EXISTS default_promo_expires_at TIMESTAMPTZ;
    `.catch(() => {});

    const userRows = await sql`
      SELECT
        id, phone, email, full_name, business_name, role, provider_subtype,
        city, country_code, kyc_status, phone_verified, is_blocked, is_deactivated,
        deleted_at, approved_services, avatar_url, currency, language,
        default_promo_code, default_promo_expires_at
      FROM users
      WHERE id = ${session.id}::uuid
      LIMIT 1;
    `;

    if (userRows.length === 0) {
      return unauthenticatedResponse();
    }

    const u = userRows[0];
    if (u.is_blocked || u.is_deactivated || u.deleted_at) {
      return unauthenticatedResponse();
    }

    return NextResponse.json(
      {
        authenticated: true,
        user: {
          id: u.id,
          phone: u.phone,
          email: u.email || undefined,
          name: u.full_name,
          businessName: u.business_name || undefined,
          role: u.role,
          providerSubtype: u.provider_subtype || undefined,
          city: u.city,
          countryCode: u.country_code || 'PK',
          kycStatus: u.kyc_status,
          phoneVerified: Boolean(u.phone_verified),
          approvedServices: u.approved_services || [],
          avatarUrl: u.avatar_url || undefined,
          currency: u.currency || 'PKR',
          language: u.language || 'English',
          defaultPromoCode: u.default_promo_code || undefined,
          defaultPromoExpiresAt: u.default_promo_expires_at || undefined,
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error('Auth me DB validation error:', err);
    return NextResponse.json(
      { authenticated: false, user: null, error: 'Unable to validate session.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
