import { getNeonSqlClient } from '@/lib/db';
import { CHAT_SUSPENSION_HOURS } from '@/lib/chatPolicy';

let tableReady = false;

async function ensureTable(): Promise<void> {
  if (tableReady) return;
  const sql = getNeonSqlClient();
  await sql`
    CREATE TABLE IF NOT EXISTS chat_suspensions (
      user_id UUID PRIMARY KEY,
      until TIMESTAMPTZ NOT NULL,
      reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  tableReady = true;
}

export async function getChatSuspensionUntil(userId: string): Promise<Date | null> {
  await ensureTable();
  const sql = getNeonSqlClient();
  const rows = await sql`
    SELECT until FROM chat_suspensions
    WHERE user_id = ${userId}::uuid AND until > NOW()
    LIMIT 1;
  `;
  return rows.length > 0 ? new Date(rows[0].until) : null;
}

export async function suspendChat(userId: string, reason: string): Promise<void> {
  await ensureTable();
  const sql = getNeonSqlClient();
  await sql`
    INSERT INTO chat_suspensions (user_id, until, reason)
    VALUES (${userId}::uuid, NOW() + make_interval(hours => ${CHAT_SUSPENSION_HOURS}), ${reason})
    ON CONFLICT (user_id) DO UPDATE
      SET until = GREATEST(chat_suspensions.until, NOW()) + make_interval(hours => ${CHAT_SUSPENSION_HOURS}),
          reason = EXCLUDED.reason;
  `;
}
