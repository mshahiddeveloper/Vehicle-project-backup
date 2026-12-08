import { NextRequest, NextResponse } from 'next/server';
import { createWorker, type Worker } from 'tesseract.js';
import { NO_STORE_HEADERS, jsonError, requireSession, validateCsrfOrigin } from '@/lib/apiSecurity';
import { extractSlip } from '@/lib/paymentSlipOcr';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_SLIP_BYTES = 5 * 1024 * 1024;
const ALLOWED_HOST = 'res.cloudinary.com';

let workerPromise: Promise<Worker> | null = null;

function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker('eng').catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function isAllowedSlipUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === ALLOWED_HOST;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  const slipUrl = typeof body?.slipUrl === 'string' ? body.slipUrl.trim() : '';
  if (!isAllowedSlipUrl(slipUrl)) {
    return jsonError('Invalid slip URL.', 400);
  }

  try {
    const imageRes = await fetch(slipUrl, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    if (!imageRes.ok) return jsonError('Could not read the uploaded slip.', 502);
    const bytes = Buffer.from(await imageRes.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_SLIP_BYTES) {
      return jsonError('Slip image is empty or too large.', 400);
    }

    const worker = await getWorker();
    const { data } = await worker.recognize(bytes);
    const extraction = extractSlip(data.text);

    return NextResponse.json(
      { success: true, ...extraction, confidence: Math.round(data.confidence) },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Slip could not be read automatically. Please enter the details manually.' },
      { status: 422, headers: NO_STORE_HEADERS }
    );
  }
}
