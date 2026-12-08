'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, MessageCircle, RefreshCw, UserPlus } from 'lucide-react';

type FollowUpStatus = 'NEW' | 'CONTACTED' | 'CONVERTED' | 'CLOSED';
type SlaState = 'OK' | 'WARNING_24H' | 'OVERDUE_48H';
type ViewKey = 'ALL' | 'UNASSIGNED' | 'UNSUBSCRIBED';

interface PartnerRow {
  userId: string;
  phone: string;
  userType: string;
  accountStatus: string;
  registeredAt: string;
  displayName: string;
  businessName: string | null;
  city: string | null;
  providerSubtype: string | null;
  subscribed: boolean;
  ageHours: number;
  sla: SlaState;
  followUp: {
    status: FollowUpStatus;
    notes: string | null;
    followUpDate: string | null;
    assignedAgentId: string | null;
    assignedAgentName: string | null;
  };
}

const VIEWS: { key: ViewKey; label: string }[] = [
  { key: 'ALL', label: 'All partners' },
  { key: 'UNASSIGNED', label: 'Unassigned' },
  { key: 'UNSUBSCRIBED', label: 'Unsubscribed' },
];

const STATUS_OPTIONS: FollowUpStatus[] = ['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'];

const TYPE_LABEL: Record<string, string> = {
  INDIVIDUAL_LISTER: 'Rent Vehicle',
  BUSINESS_LISTER: 'Business / Provider',
  DRIVER: 'Captain Driver',
};

const SUBTYPE_LABEL: Record<string, string> = {
  PICK_AND_DROP: 'Pick & Drop',
  COMMERCIAL_CARGO: 'Cargo Shifting',
  CITY_TO_CITY: 'City to City',
};

function ageLabel(hours: number): string {
  if (hours < 1) return 'Just now';
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h ago`;
}

function whatsappLink(phone: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}`;
}

export function PartnerFollowUpPanel({ currentRole, agentName }: { currentRole: 'SUPER_ADMIN' | 'AGENT'; agentName: string }) {
  const [rows, setRows] = useState<PartnerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewKey>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { status: FollowUpStatus; notes: string }>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/staff/partner-follow-ups?view=${view}`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Could not load partners.');
        return;
      }
      setError(null);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setError('Network error while loading partners.');
    }
  }, [view]);

  useEffect(() => {
    setRows(null);
    load();
  }, [load]);

  const summary = useMemo(() => {
    const list = rows ?? [];
    return {
      total: list.length,
      unsubscribed: list.filter((r) => !r.subscribed).length,
      unassigned: list.filter((r) => !r.followUp.assignedAgentId).length,
      warning: list.filter((r) => r.sla === 'WARNING_24H').length,
      overdue: list.filter((r) => r.sla === 'OVERDUE_48H').length,
    };
  }, [rows]);

  const draftFor = (row: PartnerRow) => drafts[row.userId] ?? { status: row.followUp.status, notes: row.followUp.notes ?? '' };

  const setDraft = (row: PartnerRow, patch: Partial<{ status: FollowUpStatus; notes: string }>) => {
    setDrafts((prev) => ({ ...prev, [row.userId]: { ...draftFor(row), ...patch } }));
  };

  const run = async (row: PartnerRow, request: Promise<Response>, successText: string) => {
    setBusyId(row.userId);
    setNotice(null);
    try {
      const res = await request;
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice({ type: 'error', text: data?.error || 'Action failed.' });
        return;
      }
      setNotice({ type: 'ok', text: successText });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.userId];
        return next;
      });
      await load();
    } catch {
      setNotice({ type: 'error', text: 'Network error. Please try again.' });
    } finally {
      setBusyId(null);
    }
  };

  const assignToMe = (row: PartnerRow) =>
    run(
      row,
      fetch(`/api/staff/partner-follow-ups/${row.userId}/assign`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      `${row.displayName} assigned to you.`
    );

  const saveFollowUp = (row: PartnerRow) => {
    const draft = draftFor(row);
    return run(
      row,
      fetch(`/api/staff/partner-follow-ups/${row.userId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: draft.status, notes: draft.notes }),
      }),
      `Follow-up saved for ${row.displayName}.`
    );
  };

  return (
    <section className="bg-white rounded-3xl border border-[#EEF0F2] p-5 sm:p-6 space-y-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-heading font-bold text-lg text-[#101828]">New partner registrations</h3>
          <p className="text-xs text-[#667085]">
            Every partner who registers appears here. Assign them to an agent, track the 24h and 48h follow-up SLA, and record outcomes.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] text-xs font-bold text-[#344054] flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Partners', value: summary.total, tone: 'text-[#101828]' },
          { label: 'Unsubscribed', value: summary.unsubscribed, tone: 'text-[#101828]' },
          { label: 'Unassigned', value: summary.unassigned, tone: 'text-[#101828]' },
          { label: '24h+ warning', value: summary.warning, tone: 'text-amber-700' },
          { label: '48h+ overdue', value: summary.overdue, tone: 'text-red-700' },
        ].map((tile) => (
          <div key={tile.label} className="p-3 rounded-2xl border border-[#EEF0F2] bg-[#F9FAFB]">
            <span className="text-[11px] font-semibold text-[#667085] block">{tile.label}</span>
            <span className={`text-xl font-black ${tile.tone}`}>{tile.value}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer ${
              view === v.key ? 'bg-[#101828] text-white border-[#101828]' : 'bg-white text-[#475467] border-[#D0D5DD]'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {notice && (
        <p className={`text-xs font-semibold ${notice.type === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>{notice.text}</p>
      )}
      {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

      {rows === null && !error && (
        <div className="flex items-center gap-2 text-xs text-[#667085] py-6">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading partners...
        </div>
      )}

      {rows && rows.length === 0 && !error && (
        <div className="py-8 text-center text-xs text-[#667085] bg-[#F9FAFB] rounded-2xl border border-dashed border-[#D0D5DD]">
          No partners in this view yet.
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="space-y-3">
          {rows.map((row) => {
            const draft = draftFor(row);
            const busy = busyId === row.userId;
            const subtype = row.providerSubtype ? SUBTYPE_LABEL[row.providerSubtype] : null;
            return (
              <div key={row.userId} className="p-4 rounded-2xl border border-[#EEF0F2] bg-white space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#101828]">{row.displayName}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                        {subtype ?? TYPE_LABEL[row.userType] ?? row.userType}
                      </span>
                      {row.subscribed ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Subscribed</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">Unsubscribed</span>
                      )}
                      {row.sla === 'WARNING_24H' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">24h+ follow-up</span>
                      )}
                      {row.sla === 'OVERDUE_48H' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">48h+ overdue</span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#667085] mt-1">
                      {row.phone}
                      {row.city ? ` · ${row.city}` : ''}
                      {row.businessName ? ` · ${row.businessName}` : ''}
                      {` · Registered ${ageLabel(row.ageHours)}`}
                    </p>
                    <p className="text-[11px] text-[#667085]">
                      Assigned to: <strong className="text-[#344054]">{row.followUp.assignedAgentName ?? 'Nobody yet'}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={whatsappLink(row.phone)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-2 rounded-xl border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-50"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                    </a>
                    {!row.followUp.assignedAgentId && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => assignToMe(row)}
                        className="px-3 py-2 rounded-xl bg-[#0B6B4F] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                        Assign to me
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr_auto] gap-2 items-end">
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#344054]">
                    Status
                    <select
                      value={draft.status}
                      onChange={(e) => setDraft(row, { status: e.target.value as FollowUpStatus })}
                      className="h-9 px-2 border border-[#D0D5DD] rounded-lg text-xs bg-white"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#344054]">
                    Call notes
                    <input
                      type="text"
                      value={draft.notes}
                      maxLength={1000}
                      onChange={(e) => setDraft(row, { notes: e.target.value })}
                      placeholder="What did the partner say?"
                      className="h-9 px-2 border border-[#D0D5DD] rounded-lg text-xs"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || !row.followUp.assignedAgentId}
                    onClick={() => saveFollowUp(row)}
                    title={row.followUp.assignedAgentId ? '' : 'Assign the partner first'}
                    className="h-9 px-4 rounded-lg bg-[#101828] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[10px] text-[#98A2B3]">Signed in as {agentName} ({currentRole === 'SUPER_ADMIN' ? 'Super Admin' : 'Agent'}).</p>
    </section>
  );
}
