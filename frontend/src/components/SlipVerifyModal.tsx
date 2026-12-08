'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2, X } from 'lucide-react';
import { formatPKR } from '@/lib/api';
import { matchPaymentToPrice } from '@/lib/paymentSlipOcr';

interface SlipVerifyModalProps {
  slipUrl: string;
  expectedAmountPkr: number;
  onClose: () => void;
}

interface OcrState {
  status: 'reading' | 'done' | 'failed';
  amountPkr: number | null;
  reference: string | null;
  referenceConfidence: 'HIGH' | 'LOW' | null;
}

export function SlipVerifyModal({ slipUrl, expectedAmountPkr, onClose }: SlipVerifyModalProps) {
  const [ocr, setOcr] = useState<OcrState>({ status: 'reading', amountPkr: null, reference: null, referenceConfidence: null });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/payments/slip-ocr', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slipUrl }),
    })
      .then((r) => r.json().catch(() => null))
      .then((data) => {
        if (cancelled) return;
        if (!data?.success) {
          setOcr({ status: 'failed', amountPkr: null, reference: null, referenceConfidence: null });
          return;
        }
        setOcr({
          status: 'done',
          amountPkr: data.amountPkr ?? null,
          reference: data.reference ?? null,
          referenceConfidence: data.referenceConfidence ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) setOcr({ status: 'failed', amountPkr: null, reference: null, referenceConfidence: null });
      });
    return () => {
      cancelled = true;
    };
  }, [slipUrl]);

  const match = ocr.status === 'done' ? matchPaymentToPrice(ocr.amountPkr, expectedAmountPkr) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="relative max-w-lg w-full bg-white rounded-3xl border border-[#E4E7EC] shadow-2xl p-5 space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between text-[#101828] pb-2 border-b border-[#F0F2F4]">
          <span className="text-xs font-bold font-mono">Payment slip verification</span>
          <button type="button" onClick={onClose} className="p-1 text-[#667085] hover:text-[#101828] rounded-lg cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-center bg-slate-50 rounded-2xl p-2 max-h-[50vh] overflow-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slipUrl} alt="Payment slip" loading="lazy" className="max-h-[45vh] w-auto object-contain rounded-lg" />
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-3 rounded-xl border border-[#EEF0F2]">
            <span className="block text-[10px] text-[#667085]">Package total</span>
            <span className="font-bold text-[#101828]">PKR {formatPKR(expectedAmountPkr)}</span>
          </div>
          <div className="p-3 rounded-xl border border-[#EEF0F2]">
            <span className="block text-[10px] text-[#667085]">Reference on slip</span>
            <span className="font-mono font-bold text-[#101828]">
              {ocr.reference ?? (ocr.status === 'reading' ? '...' : 'Not detected')}
              {ocr.referenceConfidence === 'LOW' ? ' (check)' : ''}
            </span>
          </div>
        </div>

        {ocr.status === 'reading' && (
          <div className="p-3 rounded-xl border border-[#D0D5DD] bg-[#F9FAFB] text-xs text-[#475467] flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Reading slip...
          </div>
        )}
        {ocr.status === 'failed' && (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
            Slip could not be read automatically. Check the image and verify manually.
          </div>
        )}
        {match?.status === 'MATCHED' && (
          <div className="p-3 rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Amount matched: PKR {formatPKR(expectedAmountPkr)}
          </div>
        )}
        {match?.status === 'OVER' && (
          <div className="p-3 rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Payment received
          </div>
        )}
        {match?.status === 'SHORT' && (
          <div className="p-3 rounded-xl border border-red-300 bg-red-50 text-xs font-semibold text-red-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600" /> Short by PKR {formatPKR(match.shortByPkr)}. Do not approve until the rest is paid.
          </div>
        )}
        {match?.status === 'UNREADABLE' && (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
            Amount not detected on the slip. Verify manually.
          </div>
        )}
      </div>
    </div>
  );
}
