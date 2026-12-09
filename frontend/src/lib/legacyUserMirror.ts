import { getNeonSqlClient } from '@/lib/db';
import type { SessionPayload } from '@/lib/session';

const UNUSABLE_PASSWORD_HASH = '!';

export async function ensureLegacyUserRow(session: SessionPayload): Promise<void> {
  const sql = getNeonSqlClient();
  await sql`
    INSERT INTO users (id, phone, password_hash, full_name, role, provider_subtype, city, country_code)
    VALUES (
      ${session.id}::uuid,
      ${session.phone},
      ${UNUSABLE_PASSWORD_HASH},
      ${session.name || session.phone},
      ${session.role}::user_role_enum,
      ${session.providerSubtype || null}::provider_subtype_enum,
      ${session.city || 'Karachi'},
      'PK'
    )
    ON CONFLICT DO NOTHING;
  `;
}
