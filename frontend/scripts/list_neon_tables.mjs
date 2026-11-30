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

async function listAll() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('DATABASE_URL is not defined in environment');
  const sql = neon(dbUrl);
  const tables = await sql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name;
  `;
  console.log('Total Tables in Neon:', tables.length);
  console.log(tables.map(t => t.table_name));
}

listAll().catch((err) => {
  console.error(err);
  process.exit(1);
});

