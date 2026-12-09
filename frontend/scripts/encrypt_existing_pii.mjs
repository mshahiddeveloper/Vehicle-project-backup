// Encrypts CNIC and licence numbers that were stored as plaintext before field encryption.
// Dry run by default. Pass --apply to write changes. Idempotent: rows already prefixed enc:v1: are skipped.
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
const secret = process.env.PII_ENCRYPTION_KEY || process.env.KMS_ENCRYPTION_KEY || process.env.SESSION_SECRET || '';
if (!url) throw new Error('DATABASE_URL is required');
if (secret.trim().length < 16) throw new Error('PII_ENCRYPTION_KEY (or fallback) must be at least 16 characters');

const key = crypto.scryptSync(secret.trim(), 'safarpk-pii-v1', 32);
const PREFIX = 'enc:v1:';

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${body.toString('base64')}`;
}

const sql = neon(url);
const targets = [
  { table: 'users', column: 'cnic_number', id: 'id' },
  { table: 'users', column: 'license_number', id: 'id' },
  { table: 'chauffeur_profiles', column: 'cnic_number', id: 'id' },
  { table: 'chauffeur_profiles', column: 'license_number', id: 'id' },
  { table: 'fleet_drivers', column: 'cnic', id: 'id' },
  { table: 'fleet_drivers', column: 'license_number', id: 'id' },
];

let total = 0;
for (const t of targets) {
  const rows = await sql.query(
    `SELECT ${t.id} AS id, ${t.column} AS value FROM ${t.table} WHERE ${t.column} IS NOT NULL AND ${t.column} <> '' AND ${t.column} NOT LIKE 'enc:v1:%'`
  ).catch(() => []);
  console.log(`${t.table}.${t.column}: ${rows.length} plaintext value(s)`);
  total += rows.length;
  if (!apply) continue;
  for (const row of rows) {
    await sql.query(`UPDATE ${t.table} SET ${t.column} = $1 WHERE ${t.id} = $2`, [encrypt(row.value), row.id]);
  }
}
console.log(apply ? `Encrypted ${total} value(s).` : `Dry run only. ${total} value(s) would be encrypted. Re-run with --apply.`);
