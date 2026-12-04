import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InternalServerErrorException, Logger } from '@nestjs/common';
import { DocumentService } from './document.service.js';

describe('DocumentService', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.AWS_ENDPOINT_URL_S3 = 'https://s3.invalid.local';
    process.env.AWS_ACCESS_KEY_ID = 'test-access-key-secret';
    process.env.AWS_SECRET_ACCESS_KEY = 'super-secret-key-do-not-leak';
    process.env.NEON_OBJECT_STORAGE_BUCKET = 'test-bucket';
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it('throws clean InternalServerErrorException without leaking S3 credentials when PutObject fails', async () => {
    const service = new DocumentService({} as any);
    const errorLogger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    // Inject a failing S3 client on the private field for deterministic offline testing
    (service as any).s3Client = {
      send: vi.fn().mockRejectedValue(
        new Error('Connection refused for test-access-key-secret / super-secret-key-do-not-leak'),
      ),
    };

    const payload = {
      filename: 'test.png',
      fileType: 'image/png',
      base64Data: `data:image/png;base64,${Buffer.from('fake-png-bytes').toString('base64')}`,
      category: 'VEHICLE_IMAGE' as const,
    };

    await expect(service.uploadFile('user-1', payload)).rejects.toThrow(
      new InternalServerErrorException('Document storage unavailable'),
    );

    const loggedOutput = errorLogger.mock.calls.flat().join(' ');
    expect(loggedOutput).not.toContain('super-secret-key-do-not-leak');
    expect(loggedOutput).not.toContain('test-access-key-secret');
  });

  it('does not return fabricated OCR data when no OCR provider is configured', async () => {
    const service = new DocumentService({} as any);

    await expect(
      service.performOcr('user-1', 'CNIC', 'https://files.invalid/document.png'),
    ).rejects.toThrow('Document OCR is not configured.');
  });
});
