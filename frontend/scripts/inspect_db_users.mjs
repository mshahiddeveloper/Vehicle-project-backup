import { neon } from '@neondatabase/serverless';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

function loadEnvFallback() {
  if (process.env.DATABASE_URL) return;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  for (const envPath of [path.resolve(process.cwd(), '.env'), path.resolve(__dirname, '../.env'), path.resolve(__dirname, '../../.env')]) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[k]) process.env[k] = v;
    }
    if (process.env.DATABASE_URL) break;
  }
}

loadEnvFallback();

async function check() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('DATABASE_URL is not defined in environment');
  const sql = neon(dbUrl);

  const canonicalUsers = await sql`
    SELECT id, phone, email, role, kyc_status, city, full_name, created_at
    FROM users
    ORDER BY created_at DESC
  `;
  console.log('Canonical users count:', canonicalUsers.length);
  console.log('Latest 5 canonical users:', JSON.stringify(canonicalUsers.slice(0, 5), null, 2));

  const staff = await sql`
    SELECT id, username, email, role, is_active, city
    FROM platform_staff
    ORDER BY created_at ASC
  `;
  console.log('Canonical platform_staff count:', staff.length);
  console.log('platform_staff:', JSON.stringify(staff, null, 2));

  const countries = await sql`SELECT id, code, name, status FROM "Country"`;
  console.log('Prisma "Country" count:', countries.length);

  const legacyUsers = await sql`SELECT count(*)::int as count FROM "User"`;
  console.log('Prisma "User" count:', legacyUsers[0]?.count ?? 0);
}

check().catch((err) => {
  console.error(err);
  process.exit(1);
});
