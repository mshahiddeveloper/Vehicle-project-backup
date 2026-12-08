export type PaymentMatchStatus = 'MATCHED' | 'OVER' | 'SHORT' | 'UNREADABLE';

export interface SlipExtraction {
  amountPkr: number | null;
  reference: string | null;
  referenceConfidence: 'HIGH' | 'LOW' | null;
}

export interface PaymentMatch {
  status: PaymentMatchStatus;
  shortByPkr: number;
}

const AMOUNT_KEYWORD =
  /(?:rs\.?|pkr|amount|amt|total|paid|sent|transferred|debited)\s*[:.]?\s*(\d{1,3}(?:,\d{3})+|\d{2,7})(?:\.(\d{1,2}))?/gi;

const REFERENCE_LABEL =
  /(?:transaction\s*(?:id|no\.?|ref(?:erence)?)?|trx\s*(?:id|no\.?)?|txn\s*(?:id|no\.?)?|reference\s*(?:id|no\.?)?|ref\s*(?:no\.?|id)?|raast\s*id|receipt\s*(?:no\.?|id))\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,29})/i;

const MIXED_TOKEN = /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9-]{8,24}\b/;

function parseAmount(raw: string, decimals?: string): number {
  const whole = Number(raw.replace(/,/g, ''));
  return decimals ? Number(`${whole}.${decimals}`) : whole;
}

export function extractAmountPkr(text: string): number | null {
  const candidates: number[] = [];
  const pattern = new RegExp(AMOUNT_KEYWORD.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = parseAmount(match[1], match[2]);
    if (value >= 1 && value <= 10_000_000) candidates.push(value);
  }
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

export function extractReference(text: string): { reference: string; confidence: 'HIGH' | 'LOW' } | null {
  const labelled = text.match(REFERENCE_LABEL);
  if (labelled && /\d/.test(labelled[1])) {
    return { reference: labelled[1].toUpperCase(), confidence: 'HIGH' };
  }
  const mixed = text.match(MIXED_TOKEN);
  if (mixed) return { reference: mixed[0].toUpperCase(), confidence: 'LOW' };
  return null;
}

export function extractSlip(text: string): SlipExtraction {
  const reference = extractReference(text);
  return {
    amountPkr: extractAmountPkr(text),
    reference: reference?.reference ?? null,
    referenceConfidence: reference?.confidence ?? null,
  };
}

export function matchPaymentToPrice(paidPkr: number | null, pricePkr: number): PaymentMatch {
  if (paidPkr === null) return { status: 'UNREADABLE', shortByPkr: 0 };
  if (paidPkr + 1 >= pricePkr && paidPkr - 1 <= pricePkr) return { status: 'MATCHED', shortByPkr: 0 };
  if (paidPkr > pricePkr) return { status: 'OVER', shortByPkr: 0 };
  return { status: 'SHORT', shortByPkr: Math.round(pricePkr - paidPkr) };
}
