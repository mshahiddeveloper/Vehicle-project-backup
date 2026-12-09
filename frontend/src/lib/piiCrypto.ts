import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

function encryptionKey(): Buffer {
  const secret =
    process.env.PII_ENCRYPTION_KEY || process.env.KMS_ENCRYPTION_KEY || process.env.SESSION_SECRET || '';
  if (secret.trim().length < 16) {
    throw new Error('PII_ENCRYPTION_KEY must be configured with at least 16 characters.');
  }
  return crypto.scryptSync(secret.trim(), 'safarpk-pii-v1', 32);
}

export function encryptPii(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${body.toString('base64')}`;
}

export function decryptPii(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined || stored === '') return null;
  if (!stored.startsWith(PREFIX)) return stored;
  const [ivB64, tagB64, bodyB64] = stored.slice(PREFIX.length).split(':');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(bodyB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
