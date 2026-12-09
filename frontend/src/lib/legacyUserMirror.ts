import { getNeonSqlClient } from '@/lib/db';

const UNUSABLE_PASSWORD_HASH = '!';

export interface MirroredUser {
  id: string;
  phone: string;
  name: string;
  role: string;
  providerSubtype?: string | null;
  city?: string | null;
}

export async function ensureLegacyUserRow(user: MirroredUser): Promise<void> {
  const sql = getNeonSqlClient();
  await sql`
    INSERT INTO users (id, phone, password_hash, full_name, role, provider_subtype, city, country_code)
    VALUES (
      ${user.id}::uuid,
      ${user.phone},
      ${UNUSABLE_PASSWORD_HASH},
      ${user.name || user.phone},
      ${user.role}::user_role_enum,
      ${user.providerSubtype || null}::provider_subtype_enum,
      ${user.city || 'Karachi'},
      'PK'
    )
    ON CONFLICT DO NOTHING;
  `;
}
