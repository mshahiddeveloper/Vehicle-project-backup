import * as crypto from 'node:crypto';

let testFallbackSecret: string | null = null;

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && (configured.length >= 16 || process.env.NODE_ENV === 'test')) {
    return configured;
  }

  if (process.env.NODE_ENV === 'test' && !process.env.VERCEL_ENV) {
    if (!testFallbackSecret) {
      testFallbackSecret = crypto.randomBytes(32).toString('hex');
    }
    return testFallbackSecret;
  }

  throw new Error(
    'FATAL: JWT_SECRET environment variable is required and must be at least 16 characters.',
  );
}
