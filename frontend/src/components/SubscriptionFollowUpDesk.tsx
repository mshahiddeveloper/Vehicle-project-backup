'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  PhoneCall,
  MessageCircle,
  Search,
  UserCheck,
  Clock,
  CheckCircle2,
  Eye,
  EyeOff,
  Edit3,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import {
  isSubscriptionFollowUpEnabled,
  setSubscriptionFollowUpEnabled,
} from '@/data/subscriptionLeads';

export type UpsellLeadStatus =
  | 'NEW'
  | 'CONTACTED'
  | 'HIGH_MONTHLY_SUBSCRIPTION'
  | 'RANDOM_CHECKS'
  | 'NOT_INTERESTED'
  | 'FAKE_ACCOUNT'
  | 'WILL_PAY_LATER'
  | 'NEED_DISCOUNT_TRIAL'
  | 'CONVERTED';

interface DbUpsellLead {
  id: string;
  full_name: string | null;
  business_name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  role: string;
  provider_subtype: string | null;
  created_at: string;
  listing_count: number;
  latest_listing_title: string | null;
  latest_listing_at: string | null;
  subscription_status: string | null;
  subscription_plan_name: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  assigned_at: string | null;
  contacted_at: string | null;
  upsell_status: UpsellLeadStatus;
  upsell_notes: string | null;
  follow_up_date: string | null;
  updated_by_name: string | null;
  upsell_updated_at: string | null;
}

interface StaffAgentOption {
  id: string;
  full_name: string | null;
  username: string | null;
  email: string | null;
  desk: string | null;
  city: string | null;
}

interface SubscriptionFollowUpDeskProps {
  currentRole: 'SUPER_ADMIN' | 'AGENT';
  agentName?: string;
  agentId?: string;
}

const STATUS_OPTIONS: { value: UpsellLeadStatus; label: string; color: string }[] = [
  { value: 'NEW', label: '🆕 Uncontacted / New', color: 'bg-sky-50 text-sky-800 border-sky-200' },
  { value: 'CONTACTED', label: '📞 Contacted (Call Done)', color: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  { value: 'HIGH_MONTHLY_SUBSCRIPTION', label: '💸 High Monthly Subscription', color: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'RANDOM_CHECKS', label: '🔍 Random Checks / Testing', color: 'bg-slate-100 text-slate-700 border-slate-300' },
  { value: 'NOT_INTERESTED', label: '🚫 Not Interested', color: 'bg-rose-50 text-rose-800 border-rose-200' },
  { value: 'FAKE_ACCOUNT', label: '⚠️ Fake / Invalid Account', color: 'bg-rose-100 text-rose-900 border-rose-300' },
  { value: 'WILL_PAY_LATER', label: '⏳ Will Pay Later', color: 'bg-purple-50 text-purple-800 border-purple-200' },
  { value: 'NEED_DISCOUNT_TRIAL', label: '🎁 Wants Discount / Trial', color: 'bg-teal-50 text-teal-800 border-teal-200' },
  { value: 'CONVERTED', label: '✅ Converted / Paid', color: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
];

function getStatusMeta(status: string) {
  return STATUS_OPTIONS.find((s) => s.value === status) || STATUS_OPTIONS[0];
}

function getSlaState(lead: DbUpsellLead) {
  if (!lead.assigned_at) {
    return { level: 'UNASSIGNED' as const, hours: 0, label: 'Unassigned' };
  }
  const isContacted = Boolean(lead.contacted_at) || lead.upsell_status !== 'NEW';
  if (isContacted) {
    return { level: 'CONTACTED' as const, hours: 0, label: 'Contacted' };
  }
  const hours = Math.max(0, (Date.now() - new Date(lead.assigned_at).getTime()) / 3600000);
  const days = Math.floor(hours / 24);
  const remH = Math.floor(hours % 24);
  const elapsed = days > 0 ? `${days}d ${remH}h pending` : `${Math.floor(hours)}h pending`;
  if (hours >= 48) {
    return { level: 'RED' as const, hours, label: `🔴 48h+ Overdue (${elapsed})` };
  }
  if (hours >= 24) {
    return { level: 'YELLOW' as const, hours, label: `🟡 24h+ Warning (${elapsed})` };
  }
  return { level: 'OK' as const, hours, label: `🟢 Assigned (${elapsed})` };
}

export function SubscriptionFollowUpDesk({
  currentRole,
  agentName = 'Support Agent',
  agentId,
}: SubscriptionFollowUpDeskProps) {
  const [leads, setLeads] = useState<DbUpsellLead[]>([]);
  const [agents, setAgents] = useState<StaffAgentOption[]>([]);
  const [viewerId, setViewerId] = useState<string>(agentId || '');
  const [loading, setLoading] = useState(true);
  const [deskEnabled, setDeskEnabled] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'LISTER' | 'DRIVER' | 'PROVIDER'>('ALL');
  const [listingFilter, setListingFilter] = useState<'ALL' | 'POSTED_LISTING' | 'NO_LISTING'>('ALL');
  const [statusFilter, setStatusFilter] = useState<UpsellLeadStatus | 'ALL'>('ALL');
  const [agentFilter, setAgentFilter] = useState<string>('ALL');

  const [selectedLead, setSelectedLead] = useState<DbUpsellLead | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<UpsellLeadStatus>('CONTACTED');
  const [noteText, setNoteText] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [revealedPhones, setRevealedPhones] = useState<Record<string, boolean>>({});

  const loadUpsellLeads = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/upsell-leads?t=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setLeads(Array.isArray(data.leads) ? data.leads : []);
        setAgents(Array.isArray(data.agents) ? data.agents : []);
        if (data.viewerId) setViewerId(String(data.viewerId));
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => {
    setDeskEnabled(isSubscriptionFollowUpEnabled());
    loadUpsellLeads();
    const onToggle = () => setDeskEnabled(isSubscriptionFollowUpEnabled());
    window.addEventListener('safarpk_subscription_followup_toggle', onToggle);
    return () => window.removeEventListener('safarpk_subscription_followup_toggle', onToggle);
  }, []);

  const scopedLeads = useMemo(() => {
    if (currentRole === 'AGENT' && viewerId) {
      // Agent sees leads assigned to them (or unassigned if none assigned yet? Show assigned first, plus unassigned indicator)
      return leads.filter((l) => l.assigned_agent_id === viewerId || l.assigned_agent_name === agentName);
    }
    return leads;
  }, [leads, currentRole, viewerId, agentName]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return scopedLeads.filter((l) => {
      if (roleFilter !== 'ALL' && l.role !== roleFilter) return false;
      if (listingFilter === 'POSTED_LISTING' && l.listing_count <= 0) return false;
      if (listingFilter === 'NO_LISTING' && l.listing_count > 0) return false;
      if (statusFilter !== 'ALL' && l.upsell_status !== statusFilter) return false;
      if (agentFilter === 'UNASSIGNED' && l.assigned_agent_id) return false;
      if (agentFilter !== 'ALL' && agentFilter !== 'UNASSIGNED' && l.assigned_agent_id !== agentFilter) return false;
      if (!q) return true;
      return (
        (l.full_name || '').toLowerCase().includes(q) ||
        (l.business_name || '').toLowerCase().includes(q) ||
        (l.phone || '').includes(q) ||
        (l.city || '').toLowerCase().includes(q) ||
        (l.latest_listing_title || '').toLowerCase().includes(q)
      );
    });
  }, [scopedLeads, searchQuery, roleFilter, listingFilter, statusFilter, agentFilter]);

  const stats = useMemo(() => {
    let postedListing = 0;
    let pendingCall = 0;
    let contacted = 0;
    let yellow24 = 0;
    let red48 = 0;
    for (const l of scopedLeads) {
      if (l.listing_count > 0) postedListing++;
      if (l.upsell_status === 'NEW') pendingCall++;
      else contacted++;
      const sla = getSlaState(l);
      if (sla.level === 'YELLOW') yellow24++;
      if (sla.level === 'RED') red48++;
    }
    return { total: scopedLeads.length, postedListing, pendingCall, contacted, yellow24, red48 };
  }, [scopedLeads]);

  const agentTargets = useMemo(() => {
    const map = new Map<string, { id: string; name: string; assigned: number; contacted: number; pending: number; yellow: number; red: number }>();
    for (const ag of agents) {
      map.set(ag.id, {
        id: ag.id,
        name: ag.full_name || ag.username || ag.email || 'Agent',
        assigned: 0,
        contacted: 0,
        pending: 0,
        yellow: 0,
        red: 0,
      });
    }
    for (const l of leads) {
      if (!l.assigned_agent_id) continue;
      const existing = map.get(l.assigned_agent_id) || {
        id: l.assigned_agent_id,
        name: l.assigned_agent_name || 'Agent',
        assigned: 0,
        contacted: 0,
        pending: 0,
        yellow: 0,
        red: 0,
      };
      existing.assigned++;
      const sla = getSlaState(l);
      if (sla.level === 'CONTACTED') existing.contacted++;
      else existing.pending++;
      if (sla.level === 'YELLOW') existing.yellow++;
      if (sla.level === 'RED') existing.red++;
      map.set(l.assigned_agent_id, existing);
    }
    return Array.from(map.values());
  }, [agents, leads]);

  const handleAssignAgent = async (userId: string, nextAgentId: string) => {
    const ag = agents.find((a) => a.id === nextAgentId);
    const nextAgentName = ag ? (ag.full_name || ag.username || ag.email || 'Agent') : '';
    try {
      const res = await fetch('/api/admin/upsell-leads', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          assignedAgentId: nextAgentId || null,
          assignedAgentName: nextAgentId ? nextAgentName : null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === userId
              ? {
                  ...l,
                  assigned_agent_id: data.record.assigned_agent_id,
                  assigned_agent_name: data.record.assigned_agent_name,
                  assigned_at: data.record.assigned_at,
                }
              : l
          )
        );
        setSaveNotice(nextAgentId ? `✅ Assigned to ${nextAgentName}` : '✅ Agent unassigned');
        setTimeout(() => setSaveNotice(null), 3000);
      }
    } catch {}
  };

  const handleSaveOutcome = async () => {
    if (!selectedLead) return;
    setSaving(true);
    try {
      const res = await fetch('/api/admin/upsell-leads', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: selectedLead.id,
          status: selectedStatus,
          notes: noteText,
          followUpDate: followUpDate || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === selectedLead.id
              ? {
                  ...l,
                  upsell_status: data.record.status,
                  upsell_notes: data.record.notes,
                  follow_up_date: data.record.follow_up_date,
                  contacted_at: data.record.contacted_at,
                  updated_by_name: data.record.updated_by_name,
                  upsell_updated_at: data.record.updated_at,
                }
              : l
          )
        );
        setSaveNotice(`✅ Saved call outcome for ${selectedLead.business_name || selectedLead.full_name || 'Partner'}`);
        setSelectedLead(null);
        setTimeout(() => setSaveNotice(null), 3500);
      }
    } catch {}
    setSaving(false);
  };

  if (currentRole === 'AGENT' && !deskEnabled) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto text-xl">
          🔒
        </div>
        <h3 className="font-heading font-extrabold text-lg text-slate-900">
          Subscription Follow-Up Desk is Paused by Super Admin
        </h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          The Super Admin has temporarily hidden the unsubscribed partner follow-up queue from agent portals.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="p-5 rounded-3xl bg-slate-900 text-white border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-lg">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-slate-950 uppercase tracking-wider">
              Partner Upsell &amp; SLA Desk
            </span>
            <span className="text-xs text-slate-400">
              {currentRole === 'SUPER_ADMIN'
                ? 'Assign unsubscribed / abandoned-listing partners to agents & track 24h/48h SLA'
                : `Assigned to ${agentName} · Call partners & mark exact issue`}
            </span>
          </div>
          <h2 className="font-heading font-extrabold text-xl">
            Unsubscribed Partners &amp; Abandoned Listings ({stats.total})
          </h2>
          <p className="text-xs text-slate-300">
            Partners who registered or posted a vehicle listing but have not completed subscription payment yet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={loadUpsellLeads}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh DB</span>
          </button>
          {currentRole === 'SUPER_ADMIN' && (
            <button
              type="button"
              onClick={() => {
                const next = !deskEnabled;
                setDeskEnabled(next);
                setSubscriptionFollowUpEnabled(next);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                deskEnabled
                  ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-rose-600/20 text-rose-300 border-rose-500/40'
              }`}
            >
              {deskEnabled ? '👁️ Visible to Agents' : '🔒 Hidden from Agents'}
            </button>
          )}
        </div>
      </div>

      {saveNotice && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
          {saveNotice}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 block">Total Unsubscribed</span>
          <strong className="text-xl font-black text-slate-900">{stats.total}</strong>
        </div>
        <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 shadow-2xs">
          <span className="text-[11px] font-bold text-sky-700 block">Posted Listing &amp; Left</span>
          <strong className="text-xl font-black text-sky-900">{stats.postedListing}</strong>
        </div>
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-600 block">Pending Call</span>
          <strong className="text-xl font-black text-slate-900">{stats.pendingCall}</strong>
        </div>
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 shadow-2xs">
          <span className="text-[11px] font-bold text-emerald-700 block">Contacted</span>
          <strong className="text-xl font-black text-emerald-900">{stats.contacted}</strong>
        </div>
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 shadow-2xs">
          <span className="text-[11px] font-bold text-amber-800 block">🟡 24h+ Warning</span>
          <strong className="text-xl font-black text-amber-900">{stats.yellow24}</strong>
        </div>
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 shadow-2xs">
          <span className="text-[11px] font-bold text-rose-800 block">🔴 48h+ Overdue</span>
          <strong className="text-xl font-black text-rose-900">{stats.red48}</strong>
        </div>
      </div>

      {/* Super Admin Agent Targets & SLA Tracker */}
      {currentRole === 'SUPER_ADMIN' && agentTargets.length > 0 && (
        <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-xs text-slate-900 uppercase tracking-wider">
              Agent Assigned Targets &amp; SLA Status (Click to filter)
            </h3>
            <button
              type="button"
              onClick={() => setAgentFilter('ALL')}
              className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
            >
              Show All Leads
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAgentFilter('UNASSIGNED')}
              className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
                agentFilter === 'UNASSIGNED'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Unassigned ({leads.filter((l) => !l.assigned_agent_id).length})
            </button>
            {agentTargets.map((ag) => (
              <button
                key={ag.id}
                type="button"
                onClick={() => setAgentFilter(ag.id)}
                className={`px-3 py-2 rounded-xl border text-xs text-left cursor-pointer transition ${
                  agentFilter === ag.id
                    ? 'bg-emerald-900 text-white border-emerald-900'
                    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="font-extrabold">{ag.name}</div>
                <div className="text-[10px] opacity-90 flex items-center gap-2 mt-0.5">
                  <span>Assigned: {ag.assigned}</span>
                  <span>· Done: {ag.contacted}</span>
                  <span>· Pending: {ag.pending}</span>
                  {ag.yellow > 0 && <span className="text-amber-600 font-bold">· 🟡 {ag.yellow}</span>}
                  {ag.red > 0 && <span className="text-rose-600 font-bold">· 🔴 {ag.red}</span>}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shadow-2xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search partner name, phone, city, listing..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900"
          />
        </div>
        <select
          value={listingFilter}
          onChange={(e) => setListingFilter(e.target.value as any)}
          className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
        >
          <option value="ALL">All Unsubscribed Partners</option>
          <option value="POSTED_LISTING">Posted Listing &amp; Left (Hot Upsell)</option>
          <option value="NO_LISTING">Registered Only (0 Listings)</option>
        </select>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as any)}
          className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
        >
          <option value="ALL">All Partner Roles</option>
          <option value="LISTER">Car Rental Listers</option>
          <option value="DRIVER">Drivers</option>
          <option value="PROVIDER">Pick &amp; Drop / City / Movers</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
        >
          <option value="ALL">All Call Outcomes / Statuses</option>
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Leads List */}
      {loading ? (
        <div className="p-10 text-center bg-white rounded-3xl border border-slate-200 text-xs text-slate-500">
          Loading unsubscribed partners from Neon DB...
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="p-10 text-center bg-white rounded-3xl border border-slate-200 text-xs text-slate-500">
          No matching unsubscribed partners found.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredLeads.map((lead) => {
            const sla = getSlaState(lead);
            const statusMeta = getStatusMeta(lead.upsell_status);
            const isPhoneShown = Boolean(revealedPhones[lead.id]);
            const rawPhone = lead.phone || '';
            const maskedPhone = rawPhone.length > 6 ? `${rawPhone.slice(0, 4)}****${rawPhone.slice(-3)}` : rawPhone || 'N/A';
            const cardBorder =
              sla.level === 'RED'
                ? 'border-2 border-rose-500 bg-rose-50/40'
                : sla.level === 'YELLOW'
                  ? 'border-2 border-amber-400 bg-amber-50/40'
                  : 'border border-slate-200 bg-white';

            return (
              <div key={lead.id} className={`p-4 rounded-2xl shadow-2xs space-y-3 ${cardBorder}`}>
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm text-slate-900">
                        {lead.business_name || lead.full_name || 'Partner'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                        {lead.role}{lead.provider_subtype ? ` (${lead.provider_subtype})` : ''}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusMeta.color}`}>
                        {statusMeta.label}
                      </span>
                      {lead.listing_count > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
                          🚗 {lead.listing_count} Listing{lead.listing_count > 1 ? 's' : ''} Posted ({lead.latest_listing_title || 'Vehicle'})
                        </span>
                      )}
                      {sla.level === 'RED' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white animate-pulse">
                          {sla.label}
                        </span>
                      )}
                      {sla.level === 'YELLOW' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-slate-950">
                          {sla.label}
                        </span>
                      )}
                      {sla.level === 'OK' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          {sla.label}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                      <span>Contact: <strong>{lead.full_name || 'Partner'}</strong></span>
                      <span>· City: <strong>{lead.city || 'Pakistan'}</strong></span>
                      <span>· Phone: <strong className="font-mono">{isPhoneShown ? rawPhone : maskedPhone}</strong></span>
                      {rawPhone && (
                        <button
                          type="button"
                          onClick={() => setRevealedPhones((prev) => ({ ...prev, [lead.id]: !prev[lead.id] }))}
                          className="text-[10px] text-sky-700 hover:underline font-bold cursor-pointer inline-flex items-center gap-0.5"
                        >
                          {isPhoneShown ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          <span>{isPhoneShown ? 'Hide' : 'Show'}</span>
                        </button>
                      )}
                    </p>

                    <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-3">
                      <span>Registered: {new Date(lead.created_at).toLocaleDateString()}</span>
                      {lead.assigned_at && (
                        <span>
                          Assigned to <strong>{lead.assigned_agent_name || 'Agent'}</strong> on{' '}
                          {new Date(lead.assigned_at).toLocaleString()}
                        </span>
                      )}
                      {lead.contacted_at && (
                        <span className="text-emerald-700 font-semibold">
                          ✓ Contacted: {new Date(lead.contacted_at).toLocaleString()}
                        </span>
                      )}
                    </p>

                    {lead.upsell_notes && (
                      <p className="text-xs text-slate-700 bg-slate-100/80 px-2.5 py-1.5 rounded-xl border border-slate-200">
                        <strong>Agent Note ({lead.updated_by_name || 'Staff'}):</strong> {lead.upsell_notes}
                        {lead.follow_up_date ? ` · Follow-up: ${lead.follow_up_date}` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {currentRole === 'SUPER_ADMIN' && (
                      <select
                        value={lead.assigned_agent_id || ''}
                        onChange={(e) => handleAssignAgent(lead.id, e.target.value)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800"
                      >
                        <option value="">-- Assign Agent --</option>
                        {agents.map((ag) => (
                          <option key={ag.id} value={ag.id}>
                            {ag.full_name || ag.username || ag.email}
                          </option>
                        ))}
                      </select>
                    )}

                    {rawPhone && (
                      <a
                        href={`https://wa.me/${rawPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
                          `Assalam-o-Alaikum ${lead.full_name || 'Partner'}! This is ${agentName} from SafarPK. We noticed you registered${lead.listing_count > 0 ? ` and posted "${lead.latest_listing_title}"` : ''} — let us help you activate your partner subscription!`
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLead(lead);
                        setSelectedStatus(lead.upsell_status === 'NEW' ? 'CONTACTED' : lead.upsell_status);
                        setNoteText(lead.upsell_notes || '');
                        setFollowUpDate(lead.follow_up_date || '');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Update Call Status</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Call Outcome & Issue Modal */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-base text-slate-900">
                  Update Call Status: {selectedLead.business_name || selectedLead.full_name}
                </h3>
                <p className="text-xs text-slate-500">
                  Mark what happened after calling this partner so Super Admin sees live progress.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Call Outcome / Issue *</label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value as UpsellLeadStatus)}
                className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Next Follow-Up Date (Optional)</label>
              <input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">Call Notes / Partner Feedback</label>
              <textarea
                rows={3}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="e.g. Partner said monthly fee is high, requested 7-day trial or discount..."
                className="w-full p-2.5 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveOutcome}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {saving ? 'Saving...' : '✓ Save Status to Neon DB'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
