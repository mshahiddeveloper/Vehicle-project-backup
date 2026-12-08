'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Car,
  Clock,
  Wallet,
  Eye,
  MessageCircle,
  Phone,
  MessagesSquare,
  CalendarCheck,
  Plus,
  BarChart2,
  Settings,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { formatPKR } from '@/lib/api';
import { ListerBookingRequests } from '@/components/lister/ListerBookingRequests';

interface DashboardData {
  profile: { name: string | null; businessName: string | null; city: string | null; phone: string | null };
  listings: { total: number; live: number; paused: number; pending: number };
  last30Days: {
    views: number;
    whatsappClicks: number;
    callClicks: number;
    chatClicks: number;
    bookingClicks: number;
    contacts: number;
  };
  bookings: {
    total: number;
    pending: number;
    confirmed: number;
    active: number;
    completed: number;
    cancelled: number;
    revenueCollected: number;
  };
  topListings: {
    id: string;
    title: string;
    city: string | null;
    dailyRate: number;
    isPaused: boolean;
    approvalStatus: string;
    views: number;
    contacts: number;
    bookingClicks: number;
  }[];
}

interface ListerOverviewProps {
  businessName: string;
  operatingCity: string;
  statusMessage: string;
  onNavigate: (tab: string) => void;
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ElementType;
  tone: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-500">{label}</span>
        <span className={`w-8 h-8 rounded-xl flex items-center justify-center ${tone}`}>
          <Icon className="w-4 h-4" />
        </span>
      </div>
      <span className="text-2xl font-black text-slate-900 mt-2 block">{value}</span>
      <span className="text-[11px] text-slate-500 block mt-0.5">{hint}</span>
    </>
  );
  const cls = 'p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs text-left';
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <button type="button" onClick={onClick} className={`${cls} hover:border-emerald-300 transition cursor-pointer`}>
      {body}
    </button>
  );
}

const QUICK_ACTIONS = [
  { tab: 'add_vehicle', label: 'Add vehicle', icon: Plus },
  { tab: 'requests', label: 'Review requests', icon: CalendarCheck },
  { tab: 'analytics', label: 'Full analytics', icon: BarChart2 },
  { tab: 'availability', label: 'Availability calendar', icon: Clock },
  { tab: 'settings', label: 'Account & password', icon: Settings },
];

export function ListerOverview({ businessName, operatingCity, statusMessage, onNavigate }: ListerOverviewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/lister/dashboard', { credentials: 'include', cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Could not load your dashboard.');
        return;
      }
      setError(null);
      setData(json as DashboardData);
    } catch {
      setError('Network error while loading your dashboard.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const maxViews = Math.max(1, ...(data?.topListings.map((l) => l.views) || [1]));

  return (
    <div className="space-y-6">
      <div className="p-6 bg-[#101828] text-white rounded-[24px] shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-slate-800">
        <div>
          <span className="text-xs uppercase tracking-wider font-bold text-emerald-400">Overview · {operatingCity}</span>
          <h2 className="text-lg sm:text-2xl font-black mt-1 text-white">{businessName}</h2>
          <p className="text-xs sm:text-sm text-white font-medium mt-1.5 leading-relaxed">{statusMessage}</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('add_vehicle')}
          className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-md whitespace-nowrap self-start sm:self-auto cursor-pointer"
        >
          + Add another vehicle
        </button>
      </div>

      {error && <p className="text-xs text-red-600 font-semibold">{error}</p>}

      {!data && !error && (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-6">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your numbers...
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Live vehicles"
              value={`${data.listings.live} / ${data.listings.total}`}
              hint={`${data.listings.paused} paused · ${data.listings.pending} awaiting approval`}
              icon={Car}
              tone="bg-emerald-100 text-emerald-700"
              onClick={() => onNavigate('fleet')}
            />
            <StatCard
              label="Pending requests"
              value={String(data.bookings.pending)}
              hint={data.bookings.pending > 0 ? 'Needs your confirmation' : 'Nothing waiting'}
              icon={Clock}
              tone="bg-amber-100 text-amber-700"
              onClick={() => onNavigate('requests')}
            />
            <StatCard
              label="Confirmed & in progress"
              value={String(data.bookings.confirmed + data.bookings.active)}
              hint={`${data.bookings.completed} completed · ${data.bookings.total} total`}
              icon={CalendarCheck}
              tone="bg-blue-100 text-blue-700"
              onClick={() => onNavigate('requests')}
            />
            <StatCard
              label="Confirmed revenue"
              value={`PKR ${formatPKR(data.bookings.revenueCollected)}`}
              hint="From confirmed, active & completed bookings"
              icon={Wallet}
              tone="bg-violet-100 text-violet-700"
            />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">Last 30 days</h3>
                <p className="text-[11px] text-slate-500">How customers are finding and contacting your vehicles</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs font-bold text-emerald-600 hover:underline flex items-center gap-1 cursor-pointer"
              >
                Analytics <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'Listing views', value: data.last30Days.views, icon: Eye },
                { label: 'WhatsApp taps', value: data.last30Days.whatsappClicks, icon: MessageCircle },
                { label: 'Call taps', value: data.last30Days.callClicks, icon: Phone },
                { label: 'In-app chats', value: data.last30Days.chatClicks, icon: MessagesSquare },
                { label: 'Booking clicks', value: data.last30Days.bookingClicks, icon: CalendarCheck },
              ].map((m) => (
                <div key={m.label} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <m.icon className="w-4 h-4 text-slate-400" />
                  <span className="text-xl font-black text-slate-900 block mt-1">{m.value}</span>
                  <span className="text-[11px] text-slate-500">{m.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">Customer requests</h3>
                  <p className="text-[11px] text-slate-500">Confirm, message or chat with the customer without leaving this page</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('requests')}
                  className="text-xs font-bold text-emerald-600 hover:underline cursor-pointer"
                >
                  View all →
                </button>
              </div>
              <ListerBookingRequests limit={5} showFilters={false} onChanged={load} />
            </div>

            <div className="space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-2">
                <h3 className="font-extrabold text-sm text-slate-900 mb-2">Quick actions</h3>
                {QUICK_ACTIONS.map(({ tab, label, icon: Icon }) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onNavigate(tab)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-100 hover:border-emerald-200 text-xs font-bold text-slate-800 transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="w-4 h-4 text-emerald-600" />
                      {label}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                ))}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-3">
                <h3 className="font-extrabold text-sm text-slate-900">Top vehicles (30 days)</h3>
                {data.topListings.length === 0 ? (
                  <p className="text-xs text-slate-500">No vehicles yet. Add your first vehicle to start getting views.</p>
                ) : (
                  data.topListings.map((l) => (
                    <div key={l.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-800 truncate">{l.title}</span>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            l.isPaused ? 'bg-slate-200 text-slate-600' : l.approvalStatus === 'APPROVED' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          {l.isPaused ? 'Paused' : l.approvalStatus === 'APPROVED' ? 'Live' : 'Pending'}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${(l.views / maxViews) * 100}%` }} />
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {l.views} views · {l.contacts} contacts · {l.bookingClicks} booking clicks
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
