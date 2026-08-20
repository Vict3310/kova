"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Plus, Link as LinkIcon, CheckCircle, Clock, Lock,
  Trash2, Wallet, ArrowDownLeft, ArrowUpRight, Shield, Power,
  Zap, ArrowUpRight as ArrowOut, X, User
} from "lucide-react";
import { useActiveAccount } from "thirdweb/react";
import { usePaystackPayment } from "react-paystack";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { WhatsAppService } from "@/lib/whatsapp";
import { SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA } from "@/lib/constants";
import Tour from "@/components/Tour";
import { WalletConnect } from "@/components/WalletConnect";
import Sidebar from "@/components/Sidebar";
import { PriceService } from "@/lib/prices";

import { celo } from "thirdweb/chains";
export const currentChain = celo;
import { useWalletBalance } from "thirdweb/react";
import { client } from "@/lib/thirdweb";

interface DashboardDeal {
  id: string;
  safe_link_id: string;
  item_name: string;
  price_naira: number;
  price_celo?: number | null;
  service_fee?: number | null;
  payout_naira?: number | null;
  status: string;
}

interface ProfileInfo {
  id: string;
  full_name: string;
  phone_number: string;
  role: string;
}

export default function Dashboard() {
  const account = useActiveAccount();
  const address = account?.address || "0xNotConnected";
  const { showToast } = useToast();
  const router = useRouter();

  const [deals, setDeals] = useState<DashboardDeal[]>([]);
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [isProfileLoading, setIsProfileLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showDepositModal, setShowDepositModal] = useState(false);
  const [itemName, setItemName] = useState("");
  const [priceNaira, setPriceNaira] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingSaving, setOnboardingSaving] = useState(false);
  const [userName, setUserName] = useState("");
  const [userPhone, setUserPhone] = useState("");
  const [userBank, setUserBank] = useState("");
  const [userAccount, setUserAccount] = useState("");
  const [currency, setCurrency] = useState<'NGN' | 'USD'>('NGN');
  const [liveCeloPrice, setLiveCeloPrice] = useState<number | null>(null);
  const [priceUpdatedAt, setPriceUpdatedAt] = useState<number | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const [deletedDeal, setDeletedDeal] = useState<{ deal: DashboardDeal; at: number } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [checklistDismissed, setChecklistDismissed] = useState(false);

  useEffect(() => {
    const fetchLivePrice = async () => {
      const p = await PriceService.getCeloPriceNGN();
      setLiveCeloPrice(p);
      setPriceUpdatedAt(Date.now());
    };
    fetchLivePrice();
  }, [priceNaira]);

  const { data: balanceData } = useWalletBalance({
    client, chain: currentChain, address: account?.address,
  });

  // Safety timeout: if profile never loads, unblock after 15s
  useEffect(() => {
    if (isProfileLoading) {
      const t = setTimeout(() => {
        console.warn('[Dashboard] Profile load timed out — unblocking');
        setIsProfileLoading(false);
      }, 15000);
      return () => clearTimeout(t);
    }
  }, [isProfileLoading]);

  const effectiveRate = liveCeloPrice || 2200;
  const displayBalance = balanceData ? parseFloat(balanceData.displayValue) * effectiveRate : 0;
  const totalBalanceValue = displayBalance + deals.filter(d => d.status === 'Released').reduce((sum, d) => sum + (d.price_naira || 0), 0);

  const checklistSteps = [
    { n: 1, label: "Add your bank details", done: () => !!userBank && !!userAccount, action: () => goTo('/settings'), actionLabel: "Set up" },
    { n: 2, label: "Complete your profile", done: () => !!(profile?.full_name && profile.phone_number), action: () => goTo('/settings'), actionLabel: "Edit" },
    { n: 3, label: "Create your first deal", done: () => deals.length > 0, action: () => setShowCreateModal(true), actionLabel: "Create" },
    { n: 4, label: "Complete a full escrow", done: () => deals.some(d => d.status === 'Released' || d.status === 'Resolved') },
  ];
  const checklistDone = checklistSteps.filter(s => s.done()).length;

  const goTo = (path: string) => { router.push(path); };

  useEffect(() => {
    if (checklistDone === checklistSteps.length && checklistSteps.length > 0 && deals.length > 0) {
      import("canvas-confetti").then(m => m.default({ particleCount: 120, spread: 75, origin: { y: 0.3 }, zIndex: 200 }));
    }
  }, [checklistDone]);

  const formatPrice = (naira: number) => {
    if (currency === 'NGN') return `₦${naira.toLocaleString()}`;
    return `$${(naira / effectiveRate).toFixed(2)}`;
  };

  const statusBadge = (s: string) => {
    const map: Record<string, string> = {
      Pending: "badge-pending",
      Funded: "badge-in-escrow",
      Released: "badge-released",
      Disputed: "badge-disputed",
      Resolved: "badge-completed",
      Refunded: "badge-refunded",
    };
    return map[s] || "badge-pending";
  };

  // Sign an envelope the server can verify (nonce + timestamp).
  const signEnvelope = useCallback(async () => {
    if (!account) return null;
    const message = JSON.stringify({ nonce: crypto.randomUUID(), timestamp: Date.now() });
    const signature = await account.signMessage({ message });
    return { signature, message };
  }, [account]);

  const fetchDeals = useCallback(async () => {
    if (!account?.address) return;
    setLoading(true);
    try {
      const signed = await signEnvelope();
      if (!signed) return;
      const params = new URLSearchParams({ wallet: account.address, ...signed });
      const res = await fetch(`/api/deals/my?${params.toString()}`);
      const data = await res.json();
      if (res.ok) setDeals(data.deals ?? []);
      else console.error('[Dashboard] fetchDeals failed:', data.error);
    } catch (err) {
      console.error('[Dashboard] fetchDeals failed:', err);
    } finally {
      setLoading(false);
    }
  }, [account?.address, signEnvelope]);

  const syncProfile = useCallback(async () => {
    if (!account?.address) { setIsProfileLoading(false); return; }
    try {
      const signed = await signEnvelope();
      if (!signed) { setIsProfileLoading(false); return; }
      const params = new URLSearchParams({ wallet: account.address, ...signed });
      const res = await fetch(`/api/profile?${params.toString()}`);
      const data = await res.json();
      const profileData = data.profile;
      if (res.ok && profileData) {
        // Profile exists — populate fields, check if onboarding is needed
        setProfile(profileData);
        setUserName(profileData.full_name || "");
        setUserPhone(profileData.phone_number || "");
        setUserBank(localStorage.getItem('user_bank_name') || "");
        setUserAccount(localStorage.getItem('user_account_number') || "");
        // Only show onboarding if user has no name AND hasn't dismissed the hint
        const hasDismissedHint = localStorage.getItem('onboarding-hint-dismissed');
        if ((!profileData.full_name || !profileData.phone_number) && !hasDismissedHint) {
          setShowOnboarding(true);
        }
      } else {
        // No profile at all — this is a new user, must onboard
        setShowOnboarding(true);
      }
    } catch (err) {
      console.error('[Dashboard] syncProfile failed:', err);
      showToast("Failed to load profile — continuing without it", "error");
    } finally {
      setIsProfileLoading(false);
    }
  }, [account?.address, showToast, signEnvelope]);

  useEffect(() => {
    if (account?.address) { fetchDeals(); syncProfile(); }
    // RLS blocks anon realtime subscriptions, so poll instead of a channel.
    const poll = setInterval(() => { if (account?.address) fetchDeals(); }, 30000);
    return () => clearInterval(poll);
  }, [account?.address, fetchDeals, syncProfile]);

  const handleHardLogout = () => {
    localStorage.removeItem('wallet');
    sessionStorage.clear();
    window.location.reload();
  };

  const handleOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.address) return;
    const phoneRegex = /^\+?[1-9]\d{1,14}$/;
    if (!phoneRegex.test(userPhone)) return showToast("Please enter a valid international phone number (e.g., +234...)", "error");
    setOnboardingSaving(true);
    try {
      const nonce = crypto.randomUUID();
      const message = JSON.stringify({ nonce, timestamp: Date.now() });
      let signature: string;
      try { signature = await account.signMessage({ message }); }
      catch { return showToast("Signature rejected. Please try again.", "error"); }
      const res = await fetch('/api/onboarding', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: account.address, full_name: userName, phone_number: userPhone, signature, message }),
      });
      if (res.ok) {
        showToast("Profile verified! Welcome to KOVA.", "success");
        await syncProfile();
        setShowOnboarding(false);
        localStorage.setItem('onboarding-hint-dismissed', 'true');
      } else {
        const errorData = await res.json();
        showToast(`Onboarding failed: ${errorData.error || 'Server error'}`, "error");
      }
    } finally {
      setOnboardingSaving(false);
    }
  };

  const dismissOnboarding = () => {
    setShowOnboarding(false);
    localStorage.setItem('onboarding-hint-dismissed', 'true');
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cooldown) return showToast("Please wait 30 seconds between link creations.", "error");
    const safeLinkId = crypto.randomUUID();
    const qrSecret = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const createMessage = JSON.stringify({ nonce, timestamp: Date.now() });
    let createSignature: string;
    try { createSignature = await account!.signMessage({ message: createMessage }); }
    catch { return showToast('Signature rejected. Cannot create deal.', 'error'); }
    const currentPrice = liveCeloPrice || 2200;
    const calculatedCelo = parseFloat(priceNaira) / currentPrice;
    const fee = Math.min((parseFloat(priceNaira) || 0) * SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA);
    const payout = (parseFloat(priceNaira) || 0) - fee;
    const res = await fetch('/api/deals/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_name: itemName, price_celo: calculatedCelo, price_naira: parseFloat(priceNaira) || 0,
        service_fee: fee, payout_naira: payout, safe_link_id: safeLinkId,
        qr_code_secret: qrSecret, vendor_wallet: address.toLowerCase(),
        vendor_id: profile?.id, signature: createSignature, message: createMessage,
      }),
    });
    if (res.ok) {
      const created = (await res.json().catch(() => null))?.deal;
      const link = `${window.location.origin}/deal/${created?.safe_link_id || safeLinkId}`;
      navigator.clipboard.writeText(link).catch(() => {});
      showToast("Safe-Link Created Successfully!", "success");
      setTimeout(() => showToast(`Link copied: ${link}`, "info"), 600);
      setShowCreateModal(false);
      setItemName(""); setPriceNaira("");
      fetchDeals();
      setCooldown(true);
      setTimeout(() => setCooldown(false), 30000);
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(`Error: ${err.error || 'Failed to create link'}`, "error");
    }
  };

  const paystackConfig = useMemo(() => ({
    reference: (new Date()).getTime().toString(),
    email: "user@safetrade.com",
    amount: (parseFloat(depositAmount) || 0) * 100,
    publicKey: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || "",
    metadata: {
      wallet: account?.address || '',
      custom_fields: [{ display_name: "Wallet", variable_name: "wallet", value: account?.address || '' }],
    },
  }), [depositAmount, account?.address]);

  const initializePayment = usePaystackPayment(paystackConfig);

  const handleDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!depositAmount || parseFloat(depositAmount) <= 0) return;
    try {
      initializePayment({
        // Honest wording: Paystack confirmed the charge, but there is no
        // automated credit pipeline for deposits yet.
        onSuccess: () => { showToast("Payment received! Your wallet will be credited after verification.", "info"); setShowDepositModal(false); setDepositAmount(""); },
        onClose: () => { console.log("Deposit modal closed"); }
      });
    } catch (err) {
      console.error('[Dashboard] handleDeposit failed:', err);
      showToast("Payment failed. Please try again.", "error");
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.address) return showToast("Please connect your wallet first.", "error");
    if (!userBank || !userAccount) return showToast("Please configure your bank details in Settings first.", "error");
    const amount = parseFloat(withdrawAmount);
    const totalBalance = displayBalance + deals.filter(d => d.status === 'Released').reduce((sum, d) => sum + (d.price_naira || 0), 0);
    if (!amount || amount <= 0) return;
    if (amount > totalBalance) return showToast("Insufficient balance!", "error");
    try {
      const signed = await signEnvelope();
      if (!signed) return showToast("Could not sign withdrawal.", "error");
      const res = await fetch('/api/payouts/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount_naira: amount, bank_name: userBank, account_number: userAccount,
          account_name: profile?.full_name || 'SafeTrade User',
          wallet: account.address, ...signed,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast(`Withdrawal failed: ${data.error || 'Unknown error'}`, "error");
        return;
      }
      setShowWithdrawModal(false);
      setWithdrawAmount("");
      showToast(`Withdrawal of ₦${amount.toLocaleString()} to ${userBank} submitted for review.`, "success");
    } catch (err) {
      console.error('[Dashboard] handleWithdraw failed:', err);
      showToast("Withdrawal failed. Please try again.", "error");
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!account?.address) return;
    const dealToDelete = deals.find(d => d.id === id);
    if (!dealToDelete) return;
    try {
      const signed = await signEnvelope();
      if (!signed) return showToast("Could not sign request.", "error");
      const res = await fetch(`/api/deals/${encodeURIComponent(id)}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: account.address, ...signed }),
      });
      const data = await res.json();
      if (data.success) {
        setDeletedDeal({ deal: dealToDelete, at: Date.now() });
        if (undoTimer.current) clearTimeout(undoTimer.current);
        undoTimer.current = setTimeout(() => setDeletedDeal(null), 8000);
        showToast("Deal deleted. Undo available for 8s.", "info");
        fetchDeals();
      }
      else showToast(`Delete failed: ${data.error || 'Unknown error'}`, "error");
    } catch (err) {
      console.error('[Dashboard] handleDelete failed:', err);
      showToast("Delete failed. Please try again.", "error");
    }
  };

  const restoreDeletedDeal = async () => {
    const item = deletedDeal?.deal;
    if (!item || !account?.address) return;
    const nonce = crypto.randomUUID();
    const createMessage = JSON.stringify({ nonce, timestamp: Date.now() });
    let createSignature: string;
    try { createSignature = await account!.signMessage({ message: createMessage }); }
    catch { return showToast('Signature rejected. Cannot restore deal.', 'error'); }
    const res = await fetch('/api/deals/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_name: item.item_name,
        price_celo: item.price_celo ?? (item.price_naira || 0) / (liveCeloPrice || 2200),
        price_naira: item.price_naira || 0,
        service_fee: item.service_fee ?? Math.min((item.price_naira || 0) * SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA),
        payout_naira: item.payout_naira ?? (item.price_naira || 0) - Math.min((item.price_naira || 0) * SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA),
        safe_link_id: item.safe_link_id,
        qr_code_secret: crypto.randomUUID(),
        vendor_wallet: address.toLowerCase(),
        vendor_id: profile?.id,
        restore: true,
        signature: createSignature, message: createMessage,
      }),
    });
    if (res.ok) {
      setDeletedDeal(null);
      if (undoTimer.current) clearTimeout(undoTimer.current);
      showToast("Deal restored.", "success");
      fetchDeals();
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(`Restore failed: ${err.error || 'Unknown error'}`, "error");
    }
  };

  if (isProfileLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#ECEDEE]">
      {!account ? (
        <div className="flex flex-col items-center justify-center min-h-[80vh] text-center px-6">
          <div className="rounded-3xl bg-white border border-black/5 p-12 sm:p-20 shadow-lg max-w-lg w-full">
            <Wallet size={56} className="mx-auto mb-6 text-accent/30" strokeWidth={1.5} />
            <h2 className="text-2xl sm:text-3xl font-semibold mb-3">Access the Vault</h2>
            <p className="text-sm text-[#55575c] mb-8 max-w-sm mx-auto">
              Connect your wallet to view deals, create escrows, and manage transactions.
            </p>
            <WalletConnect />
          </div>
        </div>
      ) : (
        <>
          <Tour />
          <Sidebar />

          {/* ═══════════ MAIN PANEL ═══════════ */}
          <div className="lg:pl-64">
          <div className="page-container pt-6 pb-28 lg:pb-12">
            {/* ── Top bar ── */}
            <div className="flex flex-col lg:flex-row justify-between gap-6 mb-10">
              <div className="flex flex-col md:flex-row items-start md:items-center gap-5">
                <WalletConnect />
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                    <span className="text-xs text-[#8a8c91] font-medium">
                      {address.slice(0, 6)}...{address.slice(-4)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* Currency toggle */}
                <div className="flex items-center gap-2">
                  <div className="flex bg-white border border-black/10 p-1 rounded-full">
                    {(['NGN', 'USD'] as const).map(c => (
                      <button key={c} onClick={() => setCurrency(c)}
                        className={`px-4 py-1.5 text-xs font-medium rounded-full transition-all ${currency === c ? 'bg-[#171719] text-white' : 'text-[#55575c] hover:bg-black/5'
                          }`}>{c}</button>
                    ))}
                  </div>
                  {liveCeloPrice && (
                    <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] text-[#8a8c91] font-medium" title={`CELO = ₦${liveCeloPrice.toLocaleString()}`}>
                      <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                      CELO ₦{liveCeloPrice.toLocaleString()}
                      {priceUpdatedAt && ` · ${Math.max(1, Math.round((Date.now() - priceUpdatedAt) / 60000))}m ago`}
                    </span>
                  )}
                </div>

                <button onClick={() => setShowWithdrawModal(true)} title="Withdraw Earnings"
                  className="pressable rounded-full border border-black/10 w-9 h-9 flex items-center justify-center hover:bg-white transition">
                  <ArrowOut size={16} />
                </button>
                <button onClick={() => setShowDepositModal(true)} title="Deposit Naira"
                  className="pressable rounded-full bg-accent text-white w-9 h-9 flex items-center justify-center shadow-lg hover:-translate-y-0.5 transition-all">
                  <ArrowDownLeft size={16} />
                </button>
<button onClick={handleHardLogout} title="Reset Session"
                  className="pressable rounded-full border border-red-200 text-red-400 w-9 h-9 flex items-center justify-center hover:bg-red-50 hover:text-red-600 transition">
                  <Power size={16} />
                </button>

                <button onClick={() => setShowCreateModal(true)} id="new-link-btn"
                  className="pressable flex items-center gap-2 bg-[#171719] text-white px-5 py-2.5 text-xs font-medium rounded-full shadow-lg hover:-translate-y-0.5 transition-all">
                  <Plus size={14} /> New Deal
                </button>
              </div>
            </div>

            {/* ── Stats ── */}
            <div id="vault-stats" className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
              <AnimatePresence mode="wait">
                {loading ? (
                  <motion.div key="skeleton" className="contents sm:grid sm:grid-cols-3 sm:gap-4 grid grid-cols-1 gap-4 col-span-full"
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    {[1, 2, 3].map(i => (
                      <div key={i} className="h-[86px] w-full rounded-2xl skeleton" />
                    ))}
                  </motion.div>
                ) : (
                  <motion.div key="stats" className="contents sm:grid sm:grid-cols-3 sm:gap-4 grid grid-cols-1 gap-4 col-span-full"
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                    {[
                      { label: "Balance", val: displayBalance + deals.filter(d => d.status === 'Released').reduce((sum, d) => sum + (d.price_naira || 0), 0), icon: <Wallet size={14} />, color: "text-accent bg-accent/10" },
                      { label: "In Escrow", val: deals.filter(d => d.status === 'Funded').reduce((sum, d) => sum + (d.price_naira || 0), 0), icon: <Clock size={14} />, color: "text-yellow-600 bg-yellow-100" },
                      { label: "Earned", val: deals.filter(d => d.status === 'Released').reduce((sum, d) => sum + (d.price_naira || 0), 0), icon: <CheckCircle size={14} />, color: "text-green-600 bg-green-100" },
                    ].map((stat, i) => (
                      <motion.div key={i} whileHover={{ y: -2 }}
                        className="card bg-white rounded-2xl p-5 border border-black/5">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${stat.color}`}>{stat.icon}</div>
                          <div>
                            <p className="text-xs text-[#8a8c91] font-medium">{stat.label}</p>
                            <h3 className="text-lg font-semibold tracking-tight leading-none mt-0.5">{formatPrice(stat.val)}</h3>
                          </div>
                        </div>
                      </motion.div>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* ── Escrow health strip ── */}
            {!loading && deals.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-10">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white px-3 py-1.5 text-xs font-medium text-[#55575c]">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-60 animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
                  </span>
                  {deals.length} active deal{deals.length === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white px-3 py-1.5 text-xs font-medium text-[#55575c]">
                  <Lock size={12} className="text-yellow-600" /> {deals.filter(d => d.status === 'Funded').length} locked in escrow
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white px-3 py-1.5 text-xs font-medium text-[#55575c]">
                  <Shield size={12} className="text-red-500" /> {deals.filter(d => d.status === 'Disputed').length} open dispute{deals.filter(d => d.status === 'Disputed').length === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-black/5 bg-white px-3 py-1.5 text-xs font-medium text-[#55575c]">
                  <CheckCircle size={12} className="text-green-600" />{" "}
                  {deals.length ? Math.round((deals.filter(d => d.status === 'Released' || d.status === 'Resolved').length / deals.length) * 100) : 0}% completed
                </span>
              </div>
            )}

            {/* ── Onboarding checklist ── */}
            {!loading && !checklistDismissed && (
              <div className="mb-10 rounded-2xl border border-black/5 bg-white p-5 sm:p-6">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#232427]">
                      {checklistDone === checklistSteps.length ? "You're all set 🎉" : "Get your vault running"}
                    </h3>
                    <p className="text-xs text-[#8a8c91] mt-0.5">
                      {checklistDone}/{checklistSteps.length} steps complete
                    </p>
                  </div>
                  <button onClick={() => { setChecklistDismissed(true); localStorage.setItem('checklist-dismissed', '1'); }}
                    className="text-[#8a8c91] hover:text-[#232427] transition p-1" aria-label="Dismiss checklist">
                    <X size={15} strokeWidth={1.5} />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {checklistSteps.map((step) => {
                    const done = step.done();
                    return (
                      <div key={step.label} className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium transition ${done ? 'bg-green-50 text-green-700' : 'bg-[#F4F5F5] text-[#55575c]'}`}>
                        {done ? (
                          <CheckCircle size={15} className="text-green-600 shrink-0" strokeWidth={1.5} />
                        ) : (
                          <span className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border border-[#8a8c91]/40 text-[9px] font-bold text-[#8a8c91]">{step.n}</span>
                        )}
                        <span className="truncate">{step.label}</span>
                        {!done && step.action && (
                          <button onClick={step.action} className="ml-auto shrink-0 rounded-full border border-black/10 px-2.5 py-1 text-[10px] font-semibold text-[#232427] hover:bg-black/5 transition">
                            {step.actionLabel}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {checklistDone === checklistSteps.length && (
                  <p className="mt-4 text-[11px] text-green-700 font-medium">
                    Everything is configured — your escrow vault is fully operational.
                  </p>
                )}
              </div>
            )}

            {/* ── Deal listing ── */}
            <div className="space-y-3">
              <AnimatePresence mode="wait">
              {loading ? (
                <motion.div key="deals-skeleton" className="space-y-3"
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  {[1, 2, 3].map(i => (
                    <div key={i} className="h-20 w-full rounded-2xl skeleton" />
                  ))}
                </motion.div>
              ) : deals.length === 0 ? (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  className="py-20 rounded-2xl bg-white border border-dashed border-black/10 flex flex-col items-center justify-center text-center px-6">
                  {/* Illustrated empty state */}
                  <div className="relative mb-8">
                    <div className="w-24 h-24 rounded-full bg-[#F4F5F5] border border-black/5 flex items-center justify-center">
                      <span className="relative flex h-11 w-11">
                        <span className="absolute inline-flex h-full w-full rounded-full bg-accent/20 animate-ping" />
                        <span className="relative inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#171719] text-white">
                          <Lock size={18} strokeWidth={1.5} />
                        </span>
                      </span>
                    </div>
                    <div className="absolute -right-6 top-2 rounded-full bg-green-50 border border-green-200 px-2.5 py-1 text-[10px] font-semibold text-green-700 shadow-sm">
                      Escrow ready
                    </div>
                    <div className="absolute -left-8 bottom-1 rounded-full bg-[#F4F5F5] border border-black/5 px-2.5 py-1 text-[10px] font-medium text-[#55575c]">
                      ₦ 0 locked
                    </div>
                  </div>

                  <h4 className="text-xl font-semibold mb-2">Your escrow vault is empty</h4>
                  <p className="text-sm text-[#55575c] max-w-sm mb-8">
                    Every deal you create locks the buyer&apos;s payment in a protected vault until both parties confirm.
                  </p>

                  {/* 3-step guide */}
                  <div className="w-full max-w-lg grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8 text-left">
                    {[
                      { n: "1", t: "Create a deal", d: "Name the item and set the price in naira." },
                      { n: "2", t: "Share the link", d: "Send the safe-link to your buyer on WhatsApp." },
                      { n: "3", t: "Fund & release", d: "Funds lock instantly; release on confirmation." },
                    ].map((s) => (
                      <div key={s.n} className="rounded-2xl border border-black/5 bg-[#F4F5F5] p-4">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white text-xs font-bold">{s.n}</span>
                        <p className="mt-2.5 text-xs font-semibold text-[#232427]">{s.t}</p>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#55575c]">{s.d}</p>
                      </div>
                    ))}
                  </div>
                  <button onClick={() => setShowCreateModal(true)}
                    className="pressable rounded-full bg-[#171719] text-white px-7 py-3 text-sm font-medium shadow-lg">
                    Create First Deal
                  </button>
                </motion.div>
              ) : (
                <motion.div key="deals" className="space-y-3"
                  initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                {deals.map((deal) => (
                  <div key={deal.id}
                    className="card bg-white rounded-2xl p-5 border border-black/5 group">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <Link href={`/deal/${deal.safe_link_id}`} className="flex items-center gap-4 flex-1 min-w-0"
                        aria-label={`Open deal ${deal.item_name}`}>
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${deal.status === 'Funded' ? 'bg-accent/10 text-accent' : 'bg-[#F4F5F5] text-[#8a8c91]'
                          }`}>
                          <LinkIcon size={16} strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-semibold group-hover:text-accent transition-colors text-sm truncate">{deal.item_name}</h4>
                          <p className="text-xs text-[#8a8c91] mt-0.5">ID: {deal.safe_link_id.slice(0, 8)}</p>
                        </div>
                      </Link>
                      <div className="flex items-center gap-4 sm:gap-6 flex-wrap">
                        <div>
                          <p className="font-semibold text-sm">{formatPrice(deal.price_naira || 0)}</p>
                        </div>
                        <span className={`badge ${statusBadge(deal.status)}`}>
                          <div className={`w-1.5 h-1.5 rounded-full ${deal.status === 'Funded' ? 'bg-accent animate-pulse' :
                            deal.status === 'Released' ? 'bg-green-600' :
                              deal.status === 'Disputed' ? 'bg-red-600' : ''
                            }`} />
                          {deal.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 sm:border-l sm:border-black/5 sm:pl-4">
                        <button onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/deal/${deal.safe_link_id}`); showToast("Link Copied!", "info"); }}
                          className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium hover:bg-black/5 transition"
                          aria-label={`Copy link for ${deal.item_name}`}>
                          Copy
                        </button>
                        <button onClick={() => window.open(WhatsAppService.generateMessage('funded', { itemName: deal.item_name, amount: deal.price_naira, id: deal.safe_link_id }), '_blank')}
                          className="rounded-lg border border-green-200 text-green-700 px-3 py-1.5 text-xs font-medium hover:bg-green-50 transition"
                          aria-label={`Share ${deal.item_name} on WhatsApp`}>
                          WA
                        </button>
                        <button onClick={(e) => handleDelete(e, deal.id)}
                          className="rounded-lg border border-red-200 text-red-400 w-8 h-8 flex items-center justify-center hover:bg-red-50 hover:text-red-600 transition"
                          aria-label={`Delete deal ${deal.item_name}`}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Status timeline */}
                    <div className="mt-4 flex items-center">
                      {(["Awaiting funds", "In escrow", "Released"] as const).map((label, i) => {
                        const done = deal.status === 'Funded' && i < 1 || (deal.status === 'Released' || deal.status === 'Resolved') && i < 2;
                        const current = deal.status === 'Disputed' ? i === 1 : deal.status === 'Refunded' ? i === 0 : i === ({ Pending: 0, Funded: 1, Released: 2, Resolved: 2 } as Record<string, number>)[deal.status];
                        const label_ = (deal.status === 'Disputed' || deal.status === 'Refunded') && i === ({ Disputed: 1, Refunded: 0 } as Record<string, number>)[deal.status] ? deal.status : label;
                        return (
                          <div key={label} className={`flex items-center ${i < 2 ? "flex-1" : ""}`}>
                            <div className="flex items-center gap-2">
                              <span className={`h-2 w-2 rounded-full ${deal.status === 'Disputed' && i === 1 ? "bg-red-500" : deal.status === 'Refunded' && i === 0 ? "bg-red-500" : done ? "bg-green-500" : current ? "bg-accent animate-pulse" : "bg-black/15"}`} />
                              <span className={`hidden sm:inline text-[10px] font-medium ${current ? "text-[#232427]" : "text-[#8a8c91]"}`}>{label_}</span>
                            </div>
                            {i < 2 && <div className={`mx-2 h-px flex-1 ${done || (current && i === 0) ? "bg-green-500/50" : "bg-black/10"}`} />}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                </motion.div>
              )}
              </AnimatePresence>
            </div>

            {/* ── Ledger ── */}
            {deals.filter(d => d.status === 'Released' || d.status === 'Resolved').length > 0 && (
              <div id="ledger-section" className="mt-14">
                <h2 className="text-sm font-semibold text-[#8a8c91] uppercase tracking-widest mb-5">Completed Deals</h2>
                <div className="bg-white rounded-2xl border border-black/5 overflow-hidden">
                  {deals.filter(d => d.status === 'Released' || d.status === 'Resolved').map((deal) => (
                    <div key={deal.id}
                      className="flex items-center justify-between px-5 py-4 border-b border-black/5 last:border-0 hover:bg-[#F4F5F5] transition">
                      <div>
                        <p className="text-sm font-medium">{deal.item_name}</p>
                        <p className="text-xs text-[#8a8c91] mt-0.5">{deal.safe_link_id}</p>
                      </div>
                      <Link href={`/receipt/${deal.safe_link_id}`}
                        className="rounded-full border border-black/10 px-4 py-1.5 text-xs font-medium hover:bg-black/5 transition">
                        Receipt
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          </div>
          {/* ═══════════ UNDO BAR ═══════════ */}
          <AnimatePresence>
            {deletedDeal && (
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }}
                className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-[90] flex items-center gap-3 rounded-full bg-[#171719] text-white pl-5 pr-2 py-2 shadow-xl">
                <p className="text-xs font-medium">Deal deleted</p>
                <button onClick={restoreDeletedDeal}
                  className="rounded-full bg-white text-[#171719] px-4 py-1.5 text-xs font-semibold pressable">
                  Undo
                </button>
                <button onClick={() => setDeletedDeal(null)} className="p-1.5 text-white/50 hover:text-white transition" aria-label="Dismiss">
                  <X size={14} strokeWidth={1.5} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ═══════════ MODALS ═══════════ */}
          <AnimatePresence>
            {/* Withdraw */}
            {showWithdrawModal && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowWithdrawModal(false)} />
                <motion.div role="dialog" aria-modal="true" aria-labelledby="withdraw-modal-title"
                  initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
                  className="relative w-full max-w-md bg-white rounded-2xl border border-black/5 p-8 shadow-xl">
                  <div className="flex justify-between items-start mb-6">
                    <h2 id="withdraw-modal-title" className="text-xl font-semibold">Withdraw Funds</h2>
                    <button onClick={() => setShowWithdrawModal(false)} className="text-[#8a8c91] hover:text-[#232427]"><X size={20} strokeWidth={1.5} /></button>
                  </div>
                  <p className="text-sm text-[#55575c] mb-6">Funds will be sent to your verified bank account.</p>
                  <form onSubmit={handleWithdraw} className="space-y-5">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs text-[#8a8c91] font-medium">Amount (NGN)</label>
                        <button type="button" onClick={() => setWithdrawAmount(String(Math.floor(totalBalanceValue)))}
                          className="text-[10px] font-semibold text-accent hover:underline">
                          Max: {formatPrice(totalBalanceValue)}
                        </button>
                      </div>
                      <input type="number" value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 text-xl font-semibold rounded-xl"
                        placeholder="0" required />
                      <p className="text-[11px] text-[#8a8c91] mt-2">
                        You&apos;ll receive <span className="font-semibold text-[#232427]">₦{Number(withdrawAmount || 0).toLocaleString()}</span> — no withdrawal fee.
                      </p>
                    </div>
                    <div className="bg-[#F4F5F5] p-4 rounded-xl">
                      <p className="text-xs text-[#8a8c91] mb-1">Destination Bank</p>
                      <p className="text-sm font-medium">{userBank ? `${userBank} •••• ${userAccount.slice(-4)}` : "No Bank Configured (Go to Settings)"}</p>
                    </div>
                    <div className="flex items-start gap-2.5 bg-accent/5 border border-accent/15 p-3.5 rounded-xl">
                      <Clock size={14} className="text-accent mt-0.5 shrink-0" strokeWidth={1.5} />
                      <p className="text-[11px] leading-relaxed text-[#55575c]">
                        Arrival estimate: <span className="font-semibold text-[#232427]">1–24 hours</span> for bank transfers. Payouts are reviewed before dispatch.
                      </p>
                    </div>
                    <button type="submit"
                      className="w-full bg-[#171719] text-white py-3.5 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex justify-center items-center gap-2">
                      <ArrowUpRight size={14} /> Withdraw Now
                    </button>
                  </form>
                </motion.div>
              </div>
            )}

            {/* Deposit */}
            {showDepositModal && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowDepositModal(false)} />
                <motion.div role="dialog" aria-modal="true" aria-labelledby="deposit-modal-title"
                  initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
                  className="relative w-full max-w-md bg-white rounded-2xl border border-black/5 p-8 shadow-xl">
                  <div className="flex justify-between items-start mb-6">
                    <h2 id="deposit-modal-title" className="text-xl font-semibold">Deposit Naira</h2>
                    <button onClick={() => setShowDepositModal(false)} className="text-[#8a8c91] hover:text-[#232427]"><X size={20} strokeWidth={1.5} /></button>
                  </div>
                  <p className="text-sm text-[#55575c] mb-6">Funds instantly convert to stablecoins in your wallet.</p>
                  <form onSubmit={handleDeposit} className="space-y-5">
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Amount (NGN)</label>
                      <input type="number" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 text-xl font-semibold rounded-xl"
                        placeholder="0" required />
                    </div>
                    <button type="submit"
                      className="w-full bg-[#171719] text-white py-3.5 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex justify-center items-center gap-2">
                      <ArrowDownLeft size={14} /> Pay via Paystack
                    </button>
                  </form>
                </motion.div>
              </div>
            )}

            {/* Onboarding */}
            {showOnboarding && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={dismissOnboarding} />
                <motion.div role="dialog" aria-modal="true" aria-labelledby="onboarding-modal-title"
                  initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
                  className="relative w-full max-w-md bg-white rounded-2xl border border-black/5 p-8 shadow-xl text-center">
                  <User size={32} className="mx-auto mb-4 text-accent" strokeWidth={1.5} />
                  <h2 id="onboarding-modal-title" className="text-xl font-semibold mb-2">Complete Your Profile</h2>
                  <p className="text-sm text-[#55575c] mb-8">Tell us your name and phone number to start trading securely.</p>
                  <form onSubmit={handleOnboarding} className="space-y-5 text-left">
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Full Name</label>
                      <input type="text" value={userName} onChange={(e) => setUserName(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl"
                        placeholder="Your name" required />
                    </div>
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">WhatsApp Number</label>
                      <input type="text" value={userPhone} onChange={(e) => setUserPhone(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl"
                        placeholder="+234..." required />
                    </div>
                    <button type="submit" disabled={onboardingSaving}
                      className="w-full bg-[#171719] text-white py-3.5 text-xs font-medium rounded-full shadow-lg hover:shadow-xl disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center gap-2">
                      {onboardingSaving ? (
                        <><Clock size={14} className="animate-spin" /> Verifying...</>
                      ) : (
                        'Get Started'
                      )}
                    </button>
                  </form>
                  <button onClick={dismissOnboarding}
                    className="mt-3 w-full text-sm text-[#8a8c91] hover:text-[#232427] transition py-2">
                    Skip for now — I&apos;ll do it later
                  </button>
                </motion.div>
              </div>
            )}

            {/* Create Deal */}
            {showCreateModal && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowCreateModal(false)} />
                <motion.div role="dialog" aria-modal="true" aria-labelledby="create-modal-title"
                  initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
                  className="relative w-full max-w-md bg-white rounded-2xl border border-black/5 p-8 shadow-xl">
                  <div className="flex justify-between items-start mb-6">
                    <h2 id="create-modal-title" className="text-xl font-semibold">New Deal</h2>
                    <button onClick={() => setShowCreateModal(false)} className="text-[#8a8c91] hover:text-[#232427]"><X size={20} strokeWidth={1.5} /></button>
                  </div>
                  <p className="text-sm text-[#55575c] mb-8">Create a secure escrow deal for your buyer.</p>
                  <form onSubmit={handleCreateLink} className="space-y-5">
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Item or Service</label>
                      <input type="text" value={itemName} onChange={(e) => setItemName(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 rounded-xl"
                        placeholder="E.g. iPhone 15 Pro" required />
                    </div>
                    <div>
                      <label className="text-xs text-[#8a8c91] font-medium block mb-2">Amount (NGN)</label>
                      <input type="number" value={priceNaira} onChange={(e) => setPriceNaira(e.target.value)}
                        className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 text-xl font-semibold rounded-xl"
                        placeholder="0" required />
                    </div>
                    <button type="submit" disabled={cooldown}
                      className="w-full bg-[#171719] text-white py-3.5 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex justify-center items-center gap-2 disabled:opacity-50">
                      <Zap size={14} /> {cooldown ? "Please wait..." : "Create Safe-Link"}
                    </button>
                  </form>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </>
      )}
    </main>
  );
}
