import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLogServer';
import { getClientIp } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  sanitizePlainText,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_RULE_ROLES = ['CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER'] as const;
const VALID_SUBTYPES = ['PICK_AND_DROP', 'COMMERCIAL_CARGO', 'CITY_TO_CITY'] as const;

/**
 * GET /api/doc-rules - Country x Role document verification matrix + doc_master_ask flag
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const countryCode = (searchParams.get('countryCode') || 'PK').trim().toUpperCase().slice(0, 5);
    const role = searchParams.get('role');

    const sql = getNeonSqlClient();
    const rules = role && parseEnum(role, VALID_RULE_ROLES)
      ? await sql`
          SELECT id, country_code, role, provider_subtype, document_type, is_mandatory, is_hidden, updated_at
          FROM document_verification_rules
          WHERE country_code = ${countryCode} AND role = ${role.toUpperCase()}::user_role_enum
          ORDER BY document_type ASC;
        `
      : await sql`
          SELECT id, country_code, role, provider_subtype, document_type, is_mandatory, is_hidden, updated_at
          FROM document_verification_rules
          WHERE country_code = ${countryCode}
          ORDER BY role ASC, document_type ASC;
        `;

    const settingRows = await sql`
      SELECT value FROM system_settings WHERE key = 'doc_master_ask' LIMIT 1;
    `.catch(() => []);

    return NextResponse.json(
      {
        success: true,
        countryCode,
        rules,
        docMasterAsk: settingRows[0]?.value ?? { enabled: true },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch document rules.');
  }
}

async function upsertDocRules(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const sql = getNeonSqlClient();
    const rulesArray = Array.isArray(body.rules) ? body.rules : body.role && body.documentType ? [body] : [];

    if (rulesArray.length === 0 && body.docMasterAsk === undefined) {
      return jsonError('Provide rules array or docMasterAsk setting.', 400);
    }

    const updatedRules: any[] = [];
    for (const r of rulesArray.slice(0, 50)) {
      const cleanRole = parseEnum(r.role, VALID_RULE_ROLES);
      const cleanDocType = sanitizePlainText(r.documentType || r.document_type, 50).toUpperCase();
      if (!cleanRole || !cleanDocType) {
        return jsonError('Each rule requires valid role and documentType.', 400);
      }

      const rawSubtype = r.providerSubtype || r.provider_subtype || null;
      const cleanSubtype = rawSubtype ? parseEnum(rawSubtype, VALID_SUBTYPES) : null;
      if (rawSubtype && !cleanSubtype) {
        return jsonError('Invalid providerSubtype in rule.', 400);
      }

      const countryCode = sanitizePlainText(r.countryCode || r.country_code || 'PK', 5).toUpperCase() || 'PK';
      const isMandatory = Boolean(r.isMandatory ?? r.is_mandatory);
      const isHidden = Boolean(r.isHidden ?? r.is_hidden);

      const saved = await sql`
        INSERT INTO document_verification_rules (
          country_code, role, provider_subtype, document_type, is_mandatory, is_hidden, updated_by, updated_at
        ) VALUES (
          ${countryCode},
          ${cleanRole}::user_role_enum,
          ${cleanSubtype}::provider_subtype_enum,
          ${cleanDocType},
          ${isMandatory},
          ${isHidden},
          ${session.id}::uuid,
          NOW()
        )
        ON CONFLICT (role, provider_subtype, document_type)
        DO UPDATE SET
          country_code = EXCLUDED.country_code,
          is_mandatory = EXCLUDED.is_mandatory,
          is_hidden = EXCLUDED.is_hidden,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *;
      `;
      if (saved[0]) updatedRules.push(saved[0]);
    }

    if (body.docMasterAsk !== undefined) {
      await sql`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES ('doc_master_ask', ${JSON.stringify(body.docMasterAsk)}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
      `;
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'DOC_RULES_UPDATED',
      targetResource: 'DOCUMENT_VERIFICATION_RULES',
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') || null,
      stateDelta: { count: updatedRules.length, docMasterAsk: body.docMasterAsk ?? null },
    }).catch(() => {});

    return NextResponse.json(
      { success: true, rules: updatedRules, docMasterAsk: body.docMasterAsk },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to update document verification rules.');
  }
}

export async function PUT(req: NextRequest) {
  return upsertDocRules(req);
}

export async function PATCH(req: NextRequest) {
  return upsertDocRules(req);
}
