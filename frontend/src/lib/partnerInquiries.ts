import type { InternationalInquiry } from '@/data/countries';

type PartnerSubmission = {
  name: string;
  phone: string;
  email: string;
  countryCode: string;
  countryName: string;
  city: string;
  serviceType: string;
  fleetDetails: string;
  notes: string;
};

async function request(options?: RequestInit) {
  const response = await fetch('/api/partner-inquiries', {
    credentials: 'include',
    cache: 'no-store',
    ...options,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.success !== true) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Unable to reach the server. Please try again.');
  }
  return data;
}

export async function submitPartnerInquiry(inquiry: PartnerSubmission): Promise<void> {
  await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(inquiry) });
}

export async function fetchPartnerInquiries(): Promise<InternationalInquiry[]> {
  const data = await request();
  if (!Array.isArray(data.inquiries)) throw new Error('Invalid response from server.');
  return data.inquiries;
}

export async function setPartnerInquiryStatus(id: string, status: InternationalInquiry['status']): Promise<void> {
  await request({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }) });
}
