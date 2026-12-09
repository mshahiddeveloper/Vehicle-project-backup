import { extractSlip, type SlipExtraction } from '@/lib/paymentSlipOcr';

const READ_TIMEOUT_MS = 60_000;

async function variantsOf(source: File | string): Promise<(File | string | HTMLCanvasElement)[]> {
  if (typeof source === 'string' || typeof createImageBitmap !== 'function') return [source];
  const bitmap = await createImageBitmap(source);
  const scale = Math.min(2, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return [source];
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = 0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2];
    const value = 255 - gray;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
  }
  ctx.putImageData(pixels, 0, 0);
  return [source, canvas];
}

export async function readPaymentSlip(source: File | string): Promise<SlipExtraction> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  const run = async (): Promise<SlipExtraction> => {
    let best: SlipExtraction = { amountPkr: null, reference: null, referenceConfidence: null };
    for (const variant of await variantsOf(source)) {
      const { data } = await worker.recognize(variant as never);
      const found = extractSlip(data.text);
      if (found.amountPkr !== null && best.amountPkr === null) best = { ...best, amountPkr: found.amountPkr };
      if (found.reference && (!best.reference || (found.referenceConfidence === 'HIGH' && best.referenceConfidence !== 'HIGH'))) {
        best = { ...best, reference: found.reference, referenceConfidence: found.referenceConfidence };
      }
      if (best.amountPkr !== null && best.referenceConfidence === 'HIGH') break;
    }
    return best;
  };
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('OCR timed out')), READ_TIMEOUT_MS)),
    ]);
  } finally {
    await worker.terminate().catch(() => {});
  }
}
