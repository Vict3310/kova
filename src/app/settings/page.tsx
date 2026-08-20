"use client";

import { useState, useEffect, useCallback } from "react";
import {
  User, Phone, Shield, ArrowLeft, Save, Trash2, Landmark, CreditCard, CheckCircle,
  Copy, Check, Wallet as WalletIcon, Power, LogOut, CalendarDays, ChevronRight,
  UserCircle2, CircleDollarSign, ShieldCheck, BadgeCheck
} from "lucide-react";
import { useActiveAccount, useActiveWallet, useDisconnect } from "thirdweb/react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import Sidebar from "@/components/Sidebar";
import KycTracker from "@/components/KycTracker";

interface Profile {
  role: string;
  full_name: string;
  phone_number: string;
  bank_name: string;
  kyc_tier: number | string | null;
  kyc_status: string | null;
  kyc_rejection_reason: string | null;
  created_at: string | null;
}

const SECTION_LINKS = [
  { id: "profile-section", label: "Profile", icon: UserCircle2 },
  { id: "payments-section", label: "Payments", icon: Landmark },
  { id: "preferences-section", label: "Preferences", icon: CircleDollarSign },
  { id: "security-section", label: "Security", icon: Shield },
] as const;

export default function SettingsPage() {
  const account = useActiveAccount();
  const activeWallet = useActiveWallet();
  const { disconnect } = useDisconnect();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [bankVerified, setBankVerified] = useState(false);

  // Local preferences (persisted client-side)
  const [currency, setCurrency] = useState<"NGN" | "USD">(() => {
    try { return (localStorage.getItem("kova_currency") as "NGN" | "USD") || "NGN"; } catch { return "NGN"; }
  });
  const [prefs, setPrefs] = useState<{ dealAlerts: boolean; refundAlerts: boolean; marketing: boolean }>(() => {
    try {
      const raw = localStorage.getItem("kova_prefs");
      return raw ? JSON.parse(raw) : { dealAlerts: true, refundAlerts: true, marketing: false };
    } catch { return { dealAlerts: true, refundAlerts: true, marketing: false }; }
  });

  // Sign an envelope the server can verify (nonce + timestamp).
  const signEnvelope = useCallback(async () => {
    if (!account) return null;
    const message = JSON.stringify({ nonce: crypto.randomUUID(), timestamp: Date.now() });
    const signature = await account.signMessage({ message });
    return { signature, message };
  }, [account]);

  const fetchProfile = useCallback(async () => {
    setLoadError(null);
    try {
      if (!account?.address) return;
      const signed = await signEnvelope();
      if (!signed) return;
      const params = new URLSearchParams({ wallet: account.address, ...signed });
      const res = await fetch(`/api/profile?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.profile) {
          setProfile(data.profile);
          setName(data.profile.full_name || '');
          setPhone(data.profile.phone_number || '');
          setBankName(data.profile.bank_name || '');
        }
      } else {
        setLoadError(`Profile load failed (${res.status}). Try again.`);
      }
      // Fresh envelope for the bank request (each request consumes its nonce).
      const bankSigned = await signEnvelope();
      if (bankSigned) {
        const bankParams = new URLSearchParams({ wallet: account.address, ...bankSigned });
        const bankRes = await fetch(`/api/profile/bank?${bankParams.toString()}`);
        if (bankRes.ok) {
          const bankData = await bankRes.json();
          setBankName(bankData.bank_name || '');
          if (bankData.has_account) { setAccountNumber('••••••••••'); setBankVerified(true); }
          else setBankVerified(false);
        }
      }
    } catch (err: unknown) {
      console.error('[Settings] fetchProfile failed:', err);
      setLoadError('Could not load your profile. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }, [account, signEnvelope]);

  useEffect(() => {
    if (account?.address) { setTimeout(() => fetchProfile(), 0); }
    else { setTimeout(() => setLoading(false), 0); }
  }, [account?.address, fetchProfile]);

  useEffect(() => {
    try { localStorage.setItem("kova_currency", currency); } catch { /* ignore */ }
  }, [currency]);

  useEffect(() => {
    try { localStorage.setItem("kova_prefs", JSON.stringify(prefs)); } catch { /* ignore */ }
  }, [prefs]);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.address) return;
    setSaving(true);
    const nonce = crypto.randomUUID();
    const message = JSON.stringify({ nonce, timestamp: Date.now() });
    let signature: string;
    try { signature = await account.signMessage({ message }); }
    catch { showToast('Signature rejected.', 'error'); setSaving(false); return; }
    const res = await fetch('/api/onboarding', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wallet_address: account.address, full_name: name, phone_number: phone, signature, message }),
    });
    if (!res.ok) {
      const err = await res.json();
      showToast(`Update failed: ${err.error}`, 'error');
      setSaving(false);
      return;
    }
    if (bankName && accountNumber && accountNumber !== '••••••••••') {
      const bankNonce = crypto.randomUUID();
      const bankMessage = JSON.stringify({ nonce: bankNonce, timestamp: Date.now() });
      let bankSignature: string;
      try { bankSignature = await account.signMessage({ message: bankMessage }); }
      catch { showToast('Profile saved but bank signature was rejected.', 'info'); setSaving(false); return; }
      const bankRes = await fetch('/api/profile/bank', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: account.address, bank_name: bankName, account_number: accountNumber, signature: bankSignature, message: bankMessage }),
      });
      if (!bankRes.ok) {
        const err = await bankRes.json();
        showToast(`Bank details error: ${err.error}`, 'error');
        setSaving(false);
        return;
      }
      setBankVerified(true);
    }
    showToast('Profile updated successfully!', 'success');
    fetchProfile();
    setSaving(false);
  };

  const handleWipeData = async () => {
    if (!account?.address) return;
    if (!confirm("This will permanently delete your profile and all deals. This cannot be undone. Continue?")) return;
    setLoading(true);
    try {
      const nonce = crypto.randomUUID();
      const message = JSON.stringify({ nonce, timestamp: Date.now() });
      let signature: string;
      try { signature = await account.signMessage({ message }); }
      catch { showToast("Signature failed or rejected.", "error"); setLoading(false); return; }
      const res = await fetch('/api/profile/gdpr-purge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: account.address, signature, message }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Account deletion failed. Please try again.", "error");
        setLoading(false);
        return;
      }
      localStorage.removeItem('wallet');
      sessionStorage.clear();
      showToast("Account deleted. Redirecting...", "success");
      setTimeout(() => { window.location.href = "/"; }, 2000);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "An error occurred.", "error");
      setLoading(false);
    }
  };

  const copyWallet = async () => {
    if (!account?.address) return;
    try {
      await navigator.clipboard.writeText(account.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      showToast("Could not copy address.", "error");
    }
  };

  const resetSession = () => {
    localStorage.removeItem('wallet');
    sessionStorage.clear();
    window.location.reload();
  };

  const initials = (profile?.full_name || account?.address || "?")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const memberSince = profile?.created_at
    ? new Date(profile.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : null;

  if (loading) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center">
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  if (!account) {
    return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6">
        <div className="max-w-md text-center">
          <div className="w-16 h-16 rounded-2xl bg-[#F4F5F5] flex items-center justify-center mx-auto mb-5">
            <Shield className="text-[#8a8c91]" size={28} strokeWidth={1.5} />
          </div>
          <h2 className="text-xl font-semibold mb-2">Login Required</h2>
          <p className="text-sm text-[#55575c] mb-6">Connect your wallet to manage settings.</p>
          <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg">
            Connect Wallet
          </Link>
        </div>
      </div>
    );
  }

  const Toggle = ({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) => (
    <button
      role="switch" aria-checked={on} aria-label={label}
      onClick={onClick}
      className={`relative h-6 w-11 rounded-full transition-colors pressable ${on ? 'bg-accent' : 'bg-black/15'}`}
    >
      <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
    </button>
  );

  return (
    <main className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
        <div className="max-w-5xl mx-auto">

          {/* ══ Header ══ */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-3">
                <ArrowLeft size={14} strokeWidth={1.5} /> Back to Vault
              </Link>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                Settings <span className="font-serif-accent">·</span> your account
              </h1>
              <p className="text-sm text-[#8a8c91] mt-1.5">Manage your profile, payouts, preferences and security.</p>
            </div>
            {profile && (
              <span className={`self-start sm:self-auto inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium ${profile.role === 'admin' ? 'bg-accent/10 text-accent' : 'bg-white border border-black/5 text-[#55575c]'}`}>
                <BadgeCheck size={13} strokeWidth={1.5} />
                {profile.role === 'admin' ? 'Admin' : 'Member'}
              </span>
            )}
          </div>

          {loadError && (
            <div className="mb-8 flex items-center justify-between gap-3 border border-red-200 bg-red-50 p-4 text-sm text-red-700 rounded-xl">
              <span>{loadError}</span>
              <button onClick={fetchProfile}
                className="shrink-0 rounded-full border border-red-200 px-4 py-1.5 text-xs font-medium hover:bg-red-100 transition">
                Retry
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-6 items-start">

            {/* ══ Left rail ══ */}
            <div className="space-y-6 lg:sticky lg:top-16">
              {/* Profile summary card */}
              <div className="bg-white rounded-2xl border border-black/5 p-6 shadow-sm overflow-hidden relative">
                <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-br from-[#171719] to-[#2a2b30]" />
                <div className="relative flex flex-col items-center text-center -mt-2">
                  <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-accent to-orange-600 flex items-center justify-center text-white text-lg font-bold shadow-lg ring-4 ring-white mb-3">
                    {initials}
                  </div>
                  <h3 className="text-base font-semibold text-[#232427]">{profile?.full_name || "Unnamed member"}</h3>
                  <button onClick={copyWallet}
                    className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] px-3 py-1 font-mono text-[11px] text-[#55575c] hover:bg-black/5 transition group">
                    {account.address.slice(0, 8)}…{account.address.slice(-6)}
                    {copied ? <Check size={11} className="text-green-600" strokeWidth={1.5} /> : <Copy size={11} className="text-[#8a8c91] group-hover:text-[#232427]" strokeWidth={1.5} />}
                  </button>
                  {memberSince && (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[#8a8c91]">
                      <CalendarDays size={11} strokeWidth={1.5} /> Member since {memberSince}
                    </p>
                  )}
                </div>
              </div>

              {/* Section nav */}
              <nav className="bg-white rounded-2xl border border-black/5 p-3 shadow-sm">
                {SECTION_LINKS.map(({ id, label, icon: Icon }) => (
                  <a key={id} href={`#${id}`}
                    className="flex items-center justify-between rounded-xl px-4 py-3 text-sm font-medium text-[#55575c] hover:bg-[#F4F5F5] hover:text-[#232427] transition group">
                    <span className="flex items-center gap-3"><Icon size={15} strokeWidth={1.5} className="text-[#8a8c91] group-hover:text-accent transition" /> {label}</span>
                    <ChevronRight size={14} className="text-[#8a8c91]" strokeWidth={1.5} />
                  </a>
                ))}
              </nav>
            </div>

            {/* ══ Right column ══ */}
            <div className="space-y-6 min-w-0">

              {/* ── Profile information ── */}
              <section id="profile-section" className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-sm scroll-mt-20">
                <div className="flex items-center gap-3 mb-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 text-accent"><UserCircle2 size={18} strokeWidth={1.5} /></span>
                  <div>
                    <h2 className="text-base font-semibold">Profile Information</h2>
                    <p className="text-xs text-[#8a8c91]">How other traders see you</p>
                  </div>
                </div>
                <form onSubmit={handleUpdate} className="space-y-5">
                  <div>
                    <label className="text-xs text-[#8a8c91] font-medium block mb-2">Full Name</label>
                    <div className="relative">
                      <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8a8c91]" />
                      <input type="text" value={name} onChange={(e) => setName(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 pl-8 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl text-sm font-medium"
                        placeholder="Enter your name" />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-[#8a8c91] font-medium block mb-2">WhatsApp Number</label>
                    <div className="relative">
                      <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8a8c91]" />
                      <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 pl-8 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl text-sm font-medium"
                        placeholder="+234..." />
                    </div>
                    <p className="text-[11px] text-[#8a8c91] mt-1.5">Buyers use this to reach you about deals.</p>
                  </div>
                  <button type="submit" disabled={saving}
                    className="w-full sm:w-auto bg-[#171719] text-white py-3 px-8 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex justify-center items-center gap-2 disabled:opacity-50 pressable">
                    <Save size={14} strokeWidth={1.5} /> {saving ? "Saving..." : "Save Changes"}
                  </button>
                </form>
              </section>

              {/* ── Payment details ── */}
              <section id="payments-section" className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-sm scroll-mt-20">
                <div className="flex items-center gap-3 mb-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-100 text-green-700"><Landmark size={18} strokeWidth={1.5} /></span>
                  <div>
                    <h2 className="text-base font-semibold">Payment Details</h2>
                    <p className="text-xs text-[#8a8c91]">Where payouts from released deals go</p>
                  </div>
                  {bankVerified && (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-green-50 border border-green-200 px-3 py-1 text-[10px] font-semibold text-green-700">
                      <ShieldCheck size={11} strokeWidth={1.5} /> On file
                    </span>
                  )}
                </div>
                <form onSubmit={handleUpdate} className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Bank Name</label>
                      <div className="relative">
                        <Landmark size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8a8c91]" />
                        <input type="text" value={bankName} onChange={(e) => setBankName(e.target.value)}
                          className="w-full bg-[#F4F5F5] border border-black/10 p-4 pl-8 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl text-sm font-medium"
                          placeholder="e.g. GTBank, Zenith" />
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Account Number</label>
                      <div className="relative">
                        <CreditCard size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8a8c91]" />
                        <input type="text" value={accountNumber} onChange={(e) => {
                          const v = e.target.value.replace(/\D/g, "").slice(0, 10);
                          setAccountNumber(v);
                          if (v.length === 10) setBankVerified(true);
                          else if (v !== '••••••••••') setBankVerified(false);
                        }}
                          className="w-full bg-[#F4F5F5] border border-black/10 p-4 pl-8 pr-10 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl text-sm font-medium"
                          placeholder="0123456789" />
                        {bankVerified && (
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-green-600" title="Verified on file">
                            <CheckCircle size={18} strokeWidth={1.5} />
                          </span>
                        )}
                      </div>
                      {accountNumber && accountNumber !== '••••••••••' && accountNumber.length < 10 && (
                        <p className="text-[11px] text-amber-600 mt-1.5">
                          {accountNumber.length}/10 digits — account numbers are 10 digits.
                        </p>
                      )}
                      {bankVerified && (
                        <p className="text-[11px] text-green-700 mt-1.5 flex items-center gap-1">
                          <CheckCircle size={12} strokeWidth={1.5} /> Verified on file — payouts go to this account.
                        </p>
                      )}
                    </div>
                  </div>
                  <button type="submit" disabled={saving}
                    className="w-full sm:w-auto bg-[#171719] text-white py-3 px-8 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex justify-center items-center gap-2 disabled:opacity-50 pressable">
                    <Save size={14} strokeWidth={1.5} /> {saving ? "Saving..." : "Update Payment Details"}
                  </button>
                </form>

                <div className="mt-8 border-t border-black/5 pt-6">
                  <KycTracker
                    tier={profile?.kyc_tier ? parseInt(String(profile.kyc_tier).replace('tier_', ''), 10) || 1 : 1}
                    status={(profile?.kyc_status as 'pending' | 'approved' | 'rejected') || 'pending'}
                    rejectionReason={profile?.kyc_rejection_reason || undefined}
                  />
                </div>
              </section>

              {/* ── Preferences ── */}
              <section id="preferences-section" className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-sm scroll-mt-20">
                <div className="flex items-center gap-3 mb-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F4F5F5] text-[#55575c]"><CircleDollarSign size={18} strokeWidth={1.5} /></span>
                  <div>
                    <h2 className="text-base font-semibold">Preferences</h2>
                    <p className="text-xs text-[#8a8c91]">Saved on this device</p>
                  </div>
                </div>

                <div className="space-y-6">
                  <div>
                    <p className="text-xs text-[#8a8c91] font-medium mb-2.5">Default Display Currency</p>
                    <div className="flex gap-2">
                      {([["NGN", "₦ Naira"], ["USD", "$ Dollar"]] as const).map(([val, label]) => (
                        <button key={val} onClick={() => setCurrency(val)}
                          className={`flex-1 sm:flex-none rounded-xl border px-6 py-3 text-sm font-medium transition-all pressable ${currency === val
                            ? 'border-accent bg-accent/10 text-accent'
                            : 'border-black/10 bg-[#F4F5F5] text-[#55575c] hover:bg-white'}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    {([
                      ["dealAlerts", "Deal alerts", "Notify me when a deal is funded or released"],
                      ["refundAlerts", "Refund updates", "Notify me when a refund changes status"],
                      ["marketing", "Product updates", "Occasional news about KOVA and new features"],
                    ] as const).map(([key, label, desc]) => (
                      <div key={key} className="flex items-center justify-between gap-4 rounded-xl bg-[#F4F5F5] p-4">
                        <div>
                          <p className="text-sm font-medium text-[#232427]">{label}</p>
                          <p className="text-[11px] text-[#8a8c91] mt-0.5">{desc}</p>
                        </div>
                        <Toggle on={prefs[key]} onClick={() => setPrefs((p) => ({ ...p, [key]: !p[key] }))} label={label} />
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* ── Security ── */}
              <section id="security-section" className="space-y-6 scroll-mt-20">
                <div className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-sm">
                  <div className="flex items-center gap-3 mb-6">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F4F5F5] text-[#55575c]"><Shield size={18} strokeWidth={1.5} /></span>
                    <div>
                      <h2 className="text-base font-semibold">Session & Wallet</h2>
                      <p className="text-xs text-[#8a8c91]">Control access to your account</p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <button onClick={resetSession}
                      className="w-full flex items-center justify-between rounded-xl border border-black/10 px-5 py-4 text-sm font-medium text-[#55575c] hover:bg-[#F4F5F5] transition pressable">
                      <span className="flex items-center gap-3"><Power size={15} strokeWidth={1.5} /> Reset Session</span>
                      <span className="text-[11px] text-[#8a8c91]">Clears cached keys &amp; reloads</span>
                    </button>
                    {activeWallet && (
                      <button onClick={() => disconnect(activeWallet)}
                        className="w-full flex items-center justify-between rounded-xl border border-black/10 px-5 py-4 text-sm font-medium text-[#55575c] hover:bg-[#F4F5F5] transition pressable">
                        <span className="flex items-center gap-3"><LogOut size={15} strokeWidth={1.5} /> Disconnect Wallet</span>
                        <span className="text-[11px] text-[#8a8c91]">Sign out of this device</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Danger zone */}
                <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 shadow-sm">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-red-600"><Trash2 size={18} strokeWidth={1.5} /></span>
                    <div>
                      <h2 className="text-base font-semibold text-red-600">Danger Zone</h2>
                      <p className="text-xs text-[#8a8c91]">Irreversible actions — proceed with care</p>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row justify-between items-center gap-4 mt-5">
                    <div>
                      <p className="text-sm font-medium mb-1">Delete Account</p>
                      <p className="text-xs text-[#55575c]">This will permanently delete your profile and all deals.</p>
                    </div>
                    <button onClick={handleWipeData} disabled={loading}
                      className="shrink-0 px-5 py-2.5 border border-red-200 text-red-600 text-xs font-medium rounded-full hover:bg-red-50 flex items-center gap-2 transition disabled:opacity-50 pressable">
                      <Trash2 size={12} strokeWidth={1.5} /> Delete Account
                    </button>
                  </div>
                </div>
              </section>

              <p className="text-center text-[11px] text-[#8a8c91] pt-2">
                <WalletIcon size={11} className="inline mr-1" strokeWidth={1.5} />
                Wallet {account.address.slice(0, 6)}…{account.address.slice(-4)} · KOVA secure escrow
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}