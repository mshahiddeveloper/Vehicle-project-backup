'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';

interface AccountProfile {
  full_name: string | null;
  business_name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  kyc_status: string | null;
  phone_verified: boolean | null;
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <span className="text-[10px] font-semibold text-slate-500 block">{label}</span>
      <span className="font-bold text-slate-800 text-xs break-all">{value || '-'}</span>
    </div>
  );
}

export function ListerAccountSettings() {
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/profile', { credentials: 'include', cache: 'no-store' })
      .then((r) => r.json().catch(() => null))
      .then((data) => {
        if (data?.success) setProfile(data.profile);
        else setLoadError(data?.error || 'Could not load your account details.');
      })
      .catch(() => setLoadError('Network error while loading your account details.'));
  }, []);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (newPassword !== confirmPassword) {
      setMessage({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setMessage({ type: 'error', text: data?.error || 'Could not change password.' });
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage({ type: 'ok', text: 'Password changed successfully.' });
    } catch {
      setMessage({ type: 'error', text: 'Network error while changing password.' });
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 outline-none focus:border-emerald-500';

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
        <div>
          <h3 className="font-extrabold text-base text-slate-900">Account details</h3>
          <p className="text-xs text-slate-500">Saved on your partner account. Contact support to change your phone or CNIC.</p>
        </div>
        {loadError && <p className="text-xs text-red-600 font-semibold">{loadError}</p>}
        {!profile && !loadError && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading account...
          </div>
        )}
        {profile && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200">
            <Field label="Name" value={profile.full_name} />
            <Field label="Business" value={profile.business_name} />
            <Field label="Phone (login)" value={profile.phone} />
            <Field label="Email" value={profile.email} />
            <Field label="City" value={profile.city} />
            <Field label="Verification" value={profile.kyc_status} />
          </div>
        )}
      </div>

      <form onSubmit={changePassword} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4 max-w-xl">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-600" />
          <h3 className="font-extrabold text-base text-slate-900">Change password</h3>
        </div>
        <p className="text-xs text-slate-500">Use at least 8 characters with one letter and one number.</p>

        <div className="space-y-3">
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Current password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={inputCls}
            required
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="New password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputCls}
            minLength={8}
            required
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Confirm new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={inputCls}
            minLength={8}
            required
          />
        </div>

        {message && (
          <p className={`text-xs font-semibold ${message.type === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>{message.text}</p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Update password
        </button>
      </form>
    </div>
  );
}
