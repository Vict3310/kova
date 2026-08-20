"use client";

import React, { useState, useEffect, use, useMemo, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Shield, Lock, Unlock, AlertCircle, CreditCard, Clock, CheckCircle,
  ArrowLeft, ArrowUpRight, Printer, Landmark, User
} from "lucide-react";

const WhatsAppIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
);
import { useActiveAccount, useSendTransaction } from "thirdweb/react";
import { client } from "@/lib/thirdweb";
import { WhatsAppService } from "@/lib/whatsapp";
import { getContract, prepareContractCall, toWei, keccak256, stringToBytes, waitForReceipt, readContract } from "thirdweb";
import { useToast } from "@/components/Toast";
import confetti from "canvas-confetti";
import Link from "next/link";
import { usePaystackPayment } from "react-paystack";
import { EXCHANGE_RATE, SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA } from "@/lib/constants";
import { EmailService } from "@/lib/email";
import { SAFETRADE_CONTRACT_ADDRESS, SAFETRADE_ABI } from "@/lib/contracts";
import { celo } from "thirdweb/chains";
import { PriceService } from "@/lib/prices";
import { WalletConnect } from "@/components/WalletConnect";
import Sidebar from "@/components/Sidebar";
import { ReviewModal } from "@/components/ReviewModal";
import { ReviewList } from "@/components/ReviewList";
import { PaymentMethodComparison } from "@/components/PaymentMethodComparison";

const currentChain = celo;

interface DealDetail {
  id: string;
  safe_link_id: string;
  item_name: string;
  price_celo: number;
  price_naira: number;
  status: string;
  buyer_wallet: string;
  vendor_wallet: string;
  blockchain_deal_id: number | null;
}

interface ProfileInfo {
  full_name: string;
  phone_number: string;
  role: string;
}

export default function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const account = useActiveAccount();
  const { showToast } = useToast();
  const { mutateAsync: sendTransaction } = useSendTransaction();

  const [deal, setDeal] = useState<DealDetail | null>(null);
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [dealStatus, setDealStatus] = useState("Pending");
  const [showDisputeModal, setShowDisputeModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [txLoading, setTxLoading] = useState(false);
  const [alatAccount, setAlatAccount] = useState("");
  const [alatOtp, setAlatOtp] = useState("");
  const [alatTxnId, setAlatTxnId] = useState<string | null>(null);
  const [alatBusy, setAlatBusy] = useState(false);
  const [payMethod, setPayMethod] = useState<'alat' | 'paystack' | 'celo'>(() => {
    if (typeof window === 'undefined') return 'alat';
    const saved = window.localStorage.getItem('kova_pay_method') as 'alat' | 'paystack' | 'celo' | null;
    return saved === 'alat' || saved === 'paystack' || saved === 'celo' ? saved : 'alat';
  });
  const [resendIn, setResendIn] = useState(0);
  const [paymentWaiting, setPaymentWaiting] = useState(false);
  const [vendorInfo, setVendorInfo] = useState<{ phone_number?: string; full_name?: string } | null>(null);
  const [priceFetchedAt, setPriceFetchedAt] = useState<number | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [scrolled, setScrolled] = useState(false);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [liveCeloPrice, setLiveCeloPrice] = useState<number | null>(null);
  const [buyerEmail, setBuyerEmail] = useState('');

  useEffect(() => {
    localStorage.setItem('kova_pay_method', payMethod);
  }, [payMethod]);

  // Re-attach an in-progress ALAT payment (resume OTP validation)
  useEffect(() => {
    if (deal && typeof window !== 'undefined') {
      const savedTxn = window.localStorage.getItem(`alat_txn_${deal.id}`);
      const savedAccount = window.localStorage.getItem(`alat_account_${deal.id}`);
      if (savedTxn) setAlatTxnId(savedTxn);
      if (savedAccount) setAlatAccount(savedAccount);
    }
  }, [deal?.id]);

  // Escrow deadline ticker (1s)
  useEffect(() => {
    if (!deadline) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);

  // Sticky status bar visibility
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 480);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Read the on-chain escrow deadline for funded contracts
  useEffect(() => {
    const blockchainId = deal?.blockchain_deal_id;
    if (!deal || deal.status !== 'Funded' || blockchainId == null) return;
    let cancelled = false;
    (async () => {
      try {
        const contract = getContract({ client, address: SAFETRADE_CONTRACT_ADDRESS, chain: currentChain, abi: SAFETRADE_ABI });
        const result = await readContract({ contract, method: "getDeal", params: [BigInt(blockchainId)] });
        if (!cancelled && result) {
          const d = (result as { deadline?: unknown }).deadline;
          if (typeof d === 'bigint' && Number(d) > 0) setDeadline(Number(d) * 1000);
        }
      } catch { /* contract unreachable — no countdown */ }
    })();
    return () => { cancelled = true; };
  }, [deal?.id, deal?.status, deal?.blockchain_deal_id]);

  // Poll the server until the deal flips to Funded (webhook confirmation)
  const waitForFunding = useCallback(async () => {
    setPaymentWaiting(true);
    try {
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const res = await fetch(`/api/deals/${encodeURIComponent(id)}`);
        const data = await res.json();
        if (data.deal && data.deal.status === 'Funded') {
          setDealStatus('Funded');
          setPaymentWaiting(false);
          confetti();
          showToast("Funds locked in escrow!", "success");
          return true;
        }
      }
      showToast("Payment received — status still updating. We'll confirm shortly.", "info");
    } catch { /* keep current state */ }
    setPaymentWaiting(false);
    return false;
  }, [id, showToast]);

  // OTP resend countdown
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  useEffect(() => {
    PriceService.getCeloPriceNGN()
      .then((p) => { setLiveCeloPrice(p); setPriceFetchedAt(Date.now()); })
      .catch(() => console.warn('Failed to fetch live CELO price.'));
  }, [deal]);

  // Fetch vendor public info (for WhatsApp chat)
  useEffect(() => {
    if (!deal?.vendor_wallet) return;
    let cancelled = false;
    fetch(`/api/profile/public?wallet=${encodeURIComponent(deal.vendor_wallet)}`)
      .then(r => r.json())
      .then((d) => { if (!cancelled && d.profile) setVendorInfo(d.profile); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [deal?.vendor_wallet]);

  // Sign an envelope message the server can verify (nonce + timestamp).
  const signEnvelope = useCallback(async (purpose: string) => {
    if (!account) return null;
    const message = JSON.stringify({ purpose, nonce: crypto.randomUUID(), timestamp: Date.now() });
    const signature = await account.signMessage({ message });
    return { signature, message };
  }, [account]);

  const paystackConfig = useMemo(() => ({
    reference: `safetrade_${id}_${Date.now()}`,
    email: buyerEmail || `buyer_${id.slice(0, 8)}@safetrade-escrow.com`,
    amount: deal ? Math.round(deal.price_naira * 100) : 0,
    publicKey: process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || '',
    // BINDING: the server refuses to credit a payment whose metadata.deal_id
    // does not match the deal being funded.
    metadata: deal ? {
      deal_id: deal.id,
      custom_fields: [{ display_name: "Deal ID", variable_name: "deal_id", value: deal.id }],
    } : undefined,
  }), [deal, id, buyerEmail]);

  const initializePayment = usePaystackPayment(paystackConfig);

  const fetchDeal = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/deals/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (res.ok && data.deal) {
        setDeal(data.deal);
        setDealStatus(data.deal.status);
      } else {
        console.error('Failed to fetch deal:', data.error);
      }
      if (account?.address) {
        const signed = await signEnvelope('PROFILE_READ');
        if (signed) {
          const params = new URLSearchParams({ wallet: account.address, ...signed });
          const profileRes = await fetch(`/api/profile?${params.toString()}`);
          const profileData = await profileRes.json();
          if (profileRes.ok && profileData.profile) setProfile(profileData.profile);
        }
      }
    } catch (err) {
      console.error('[DealDetail] fetchDeal failed:', err);
    } finally {
      setLoading(false);
    }
  }, [id, account?.address, signEnvelope]);

  useEffect(() => {
    fetchDeal();
    // RLS blocks anon realtime subscriptions, so poll instead of using a channel.
    const poller = setInterval(fetchDeal, 15000);
    return () => clearInterval(poller);
  }, [id, fetchDeal]);

  const handleSecureFunds = async () => {
    if (!account?.address) return showToast("Please connect your wallet first!", "error");
    if (!deal) return;
    setTxLoading(true);
    try {
      const contract = getContract({ client, address: SAFETRADE_CONTRACT_ADDRESS, chain: currentChain, abi: SAFETRADE_ABI });
      const effectiveRate = liveCeloPrice || EXCHANGE_RATE;
      const amountCelo = toWei((deal.price_naira / effectiveRate).toFixed(18));
      const itemHash = keccak256(stringToBytes(deal.item_name));
      const transaction = prepareContractCall({ contract, method: "createDeal", params: [deal.vendor_wallet, itemHash], value: amountCelo });
      const txResult = await sendTransaction(transaction);
      if (!txResult || !txResult.transactionHash) throw new Error("Transaction hash was not returned.");
      await waitForReceipt({ client, chain: currentChain, transactionHash: txResult.transactionHash });

      // The server resolves the real on-chain deal id (no client-side guessing)
      const signed = await signEnvelope('FUND_CONFIRM');
      if (!signed) throw new Error("Could not sign confirmation.");
      const confirmRes = await fetch(`/api/deals/${encodeURIComponent(id)}/fund-confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: account.address, tx_hash: txResult.transactionHash, price_celo: deal.price_celo, ...signed }),
      });
      const confirmData = await confirmRes.json();
      if (!confirmData.success) throw new Error(confirmData.error || 'Funding confirmation failed.');
      setDealStatus('Funded');
      showToast("Funds secured on-chain!", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Transaction failed.", "error");
    } finally {
      setTxLoading(false);
    }
  };

  const handleReleaseFunds = async () => {
    if (!account?.address) return showToast("Wallet not connected.", "error");
    if (dealStatus !== 'Funded') return showToast("Funds must be in 'Funded' state.", "error");
    const isBuyer = account.address.toLowerCase() === deal?.buyer_wallet?.toLowerCase();
    if (!isBuyer) return showToast("Unauthorized: Only the buyer can release funds.", "error");
    const isFiatDeal = !deal.blockchain_deal_id;
    setTxLoading(true);
    try {
      if (deal.blockchain_deal_id != null) {
        const contract = getContract({ client, address: SAFETRADE_CONTRACT_ADDRESS, chain: currentChain, abi: SAFETRADE_ABI });
        const transaction = prepareContractCall({ contract, method: "releaseFunds", params: [BigInt(deal.blockchain_deal_id)] });
        const txResult = await sendTransaction(transaction);
        if (!txResult || !txResult.transactionHash) throw new Error("Transaction hash was not returned.");
        await waitForReceipt({ client, chain: currentChain, transactionHash: txResult.transactionHash });
      }
      const nonce = `${Date.now()}${crypto.randomUUID().slice(0, 8)}`;
      const message = `RELEASE:${id}:${nonce}`;
      const signature = await account.signMessage({ message });
      const res = await fetch('/api/deals/release', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dealId: id, signature, message, wallet: account.address, nonce })
      });
      const result = await res.json();
      if (result.success) {
        setDealStatus('Released');
        confetti();
        showToast(isFiatDeal ? "Payment approved! Funds released." : "Funds released on-chain!", "success");
        WhatsAppService.sendUpdate('released', { itemName: deal.item_name, amount: deal.price_naira, id: deal.safe_link_id });
      } else {
        showToast(`Release failed: ${result.error}`, "error");
      }
    } catch {
      showToast("Release failed. Please try again.", "error");
    } finally {
      setTxLoading(false);
    }
  };

  const handlePaystackPayment = () => {
    if (!account?.address) return showToast('Please connect your wallet first.', 'error');
    if (!deal) return;
    const email = window.prompt('Enter your email address for payment receipt:')?.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return showToast('A valid email address is required.', 'error');
    }
    setBuyerEmail(email);
    setTimeout(() => {
      initializePayment({
        onSuccess: async (response: { reference?: string; transaction?: string; status?: string }) => {
          try {
            showToast("Verifying payment...", "info");
            const signed = await signEnvelope('FUND_PAYSTACK');
            if (!signed) throw new Error("Could not sign verification.");
            const verifyRes = await fetch('/api/deals/verify-paystack', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ reference: response.reference, deal_id: deal.id, buyer_wallet: account.address, ...signed })
            });
            const verifyData = await verifyRes.json();
            if (verifyData.success) { showToast("Payment confirmed!", "success"); fetchDeal(); await waitForFunding(); }
            else { showToast(`Verification failed: ${verifyData.error}`, "error"); }
          } catch { showToast('Payment received but update failed.', 'error'); }
        },
        onClose: () => showToast('Payment cancelled.', 'info'),
      });
    }, 100);
  };

  const requestAlatOtp = useCallback(async () => {
    if (!account || !deal) return;
    if (!/^\d{10}$/.test(alatAccount)) {
      return showToast("Enter a valid 10-digit ALAT account number.", "error");
    }
    setAlatBusy(true);
    try {
      const signed = await signEnvelope('FUND_ALATPAY');
      if (!signed) throw new Error("Could not sign request.");
      const res = await fetch('/api/payments/alatpay/init', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deal_id: deal.id, account_number: alatAccount, buyer_wallet: account.address, ...signed }),
      });
      const data = await res.json();
      if (!data.success) return showToast(`Failed to start ALAT payment: ${data.error}`, "error");
      setAlatTxnId(data.transactionId);
      localStorage.setItem(`alat_txn_${deal.id}`, data.transactionId);
      localStorage.setItem(`alat_account_${deal.id}`, alatAccount);
      setResendIn(30);
      showToast("OTP sent to your ALAT phone number.", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "ALATPay is not configured yet.", "error");
    } finally {
      setAlatBusy(false);
    }
  }, [account, deal, alatAccount, showToast, signEnvelope]);

  const handleAlatInit = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestAlatOtp();
  };

  const resendOtp = async () => {
    if (resendIn > 0 || alatBusy) return;
    setResendIn(30);
    await requestAlatOtp();
  };

  const handleAlatValidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account || !deal || !alatTxnId) return;
    if (!/^\d{6}$/.test(alatOtp)) {
      return showToast("Enter the 6-digit OTP you received.", "error");
    }
    setAlatBusy(true);
    try {
      const signed = await signEnvelope('FUND_ALATPAY_VALIDATE');
      if (!signed) throw new Error("Could not sign request.");
      const res = await fetch('/api/payments/alatpay/validate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deal_id: deal.id, buyer_wallet: account.address, transaction_id: alatTxnId, otp: alatOtp, ...signed }),
      });
      const data = await res.json();
      if (data.success) {
        showToast("Payment confirmed via ALAT!", "success");
        localStorage.removeItem(`alat_txn_${deal.id}`);
        localStorage.removeItem(`alat_account_${deal.id}`);
        setAlatAccount(""); setAlatOtp(""); setAlatTxnId(null);
        fetchDeal();
        await waitForFunding();
      } else {
        showToast(`ALAT payment failed: ${data.error}`, "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to confirm ALAT payment.", "error");
    } finally {
      setAlatBusy(false);
    }
  };

  const handleRaiseDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeReason) return;
    const urlRegex = /^https:\/\/([\da-z.-]+)\.([a-z.]{2,6})([/\w .-]*)*\/?$/;
    if (evidenceUrl && !urlRegex.test(evidenceUrl)) {
      return showToast("Please enter a valid HTTPS URL.", "error");
    }
    if (!account) return showToast("Please connect your wallet first.", "error");
    if (!deal) return showToast("Deal not found.", "error");
    try {
      const signed = await signEnvelope('RAISE_DISPUTE');
      if (!signed) return showToast("Could not sign request.", "error");
      const res = await fetch(`/api/deals/${encodeURIComponent(id)}/raise-dispute`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: account.address, evidence_notes: disputeReason, evidence_url: evidenceUrl || '', ...signed }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast(`Failed to raise dispute: ${data.error || 'Unknown error'}`, "error");
        return;
      }
      EmailService.notifyDisputeRaised({ dealId: deal.safe_link_id, reason: disputeReason, itemName: deal.item_name, amount: deal.price_naira, buyerWallet: account.address });
      setDealStatus('Disputed');
      setShowDisputeModal(false);
      showToast("Dispute raised. Funds are frozen.", "info");
    } catch {
      showToast("An error occurred.", "error");
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center">
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  if (!deal) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6">
      <div className="max-w-md text-center">
        <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
          <AlertCircle className="text-red-600" size={28} strokeWidth={1.5} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Deal Not Found</h2>
        <p className="text-sm text-[#55575c] mb-6">This payment link may have expired or been removed.</p>
        <Link href="/" className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg">
          ← Back to Home
        </Link>
      </div>
    </div>
  );

  const statusConfig: Record<string, { bg: string; dot: string; label: string }> = {
    Pending: { bg: "bg-amber-50 border-amber-200 text-amber-800", dot: "bg-amber-500", label: "Awaiting Payment" },
    Funded: { bg: "bg-blue-50 border-blue-200 text-blue-800", dot: "bg-blue-500 animate-pulse", label: "Funds Escrowed" },
    Released: { bg: "bg-green-50 border-green-200 text-green-800", dot: "bg-green-500", label: "Complete" },
    Disputed: { bg: "bg-red-50 border-red-200 text-red-800", dot: "bg-red-500", label: "Disputed" },
    Resolved: { bg: "bg-green-50 border-green-200 text-green-800", dot: "bg-green-500", label: "Resolved" },
  };

  const sc = statusConfig[dealStatus] || statusConfig.Pending;
  const total = deal.price_naira;
  const fee = Math.min(deal.price_naira * SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA);

  const formatCountdown = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  return (
    <main className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />

      {/* Sticky deal status bar (appears after scrolling) */}
      <AnimatePresence>
        {scrolled && (
          <motion.div initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -24, opacity: 0 }}
            className="fixed top-0 inset-x-0 z-40 hidden sm:flex justify-center px-4 pt-3">
            <div className="flex items-center gap-3 rounded-full border border-black/5 bg-white/85 backdrop-blur-xl px-5 py-2.5 shadow-lg max-w-2xl w-full">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium border ${sc.bg}`}>
                <div className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                {sc.label}
              </span>
              <span className="text-sm font-semibold text-[#232427] truncate flex-1">{deal.item_name}</span>
              <span className="text-sm font-bold text-accent shrink-0">₦{Math.round(total).toLocaleString()}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
        <div className="max-w-5xl mx-auto">
        {/* Header */}
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] mb-8 transition">
          <ArrowLeft size={14} strokeWidth={1.5} /> Back to Home
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 lg:gap-8">
          {/* Left: Deal Info */}
          <div className="lg:col-span-3">
            <div className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-md">
              <div className="flex items-center gap-3 mb-6">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${sc.bg}`}>
                  <div className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                  {sc.label}
                </span>
                {dealStatus === 'Funded' && deadline && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-black/10 bg-[#F4F5F5] text-[#55575c]">
                    <Clock size={12} strokeWidth={1.5} />
                    {deadline > nowTick
                      ? <>Escrow auto-escalation in {formatCountdown(deadline - nowTick)}</>
                      : <span className="font-semibold text-amber-700">Escrow deadline passed — escalation available</span>}
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-6">{deal.item_name}</h1>

              <div className="space-y-4 border-t border-black/5 pt-6">
                <div className="flex justify-between text-sm">
                  <span className="text-[#55575c]">Item Price</span>
                  <span className="font-medium">₦{deal.price_naira?.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-[#55575c]">Escrow Fee (1.5%, capped at ₦2,000 — paid by seller)</span>
                  <span className="font-medium text-[#8a8c91]">− ₦{fee.toLocaleString()}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-black/5">
                  <span className="font-semibold text-accent">Total</span>
                  <span className="text-xl font-semibold tracking-tight text-accent">₦{total.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Trust info */}
            <div className="mt-6 bg-white rounded-2xl border border-black/5 p-5 sm:p-6 shadow-md">
              <div className="flex items-start gap-3">
                <Shield className="text-accent mt-0.5" size={18} strokeWidth={1.5} />
                <div className="flex-1 min-w-0">
                  <h3 className="text-sm font-semibold mb-1">How escrow works</h3>
                  <p className="text-xs text-[#55575c] leading-relaxed">
                    Funds are locked securely. They can only be released when both parties confirm,
                    or resolved by an admin if a dispute is raised.
                  </p>
                </div>
              </div>

              {/* Vendor row */}
              <div className="mt-4 pt-4 border-t border-black/5 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[#F4F5F5] flex items-center justify-center shrink-0">
                    <User size={14} className="text-[#8a8c91]" strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#232427] truncate">{vendorInfo?.full_name || "Vendor"}</p>
                    <p className="text-[10px] text-[#8a8c91] font-mono truncate">{deal.vendor_wallet.slice(0, 8)}…{deal.vendor_wallet.slice(-6)}</p>
                  </div>
                </div>
                {vendorInfo?.phone_number && (
                  <a href={`https://wa.me/${vendorInfo.phone_number.replace(/\D/g, '')}?text=${encodeURIComponent(`Hi! I'm interested in "${deal.item_name}" on KOVA — ${window.location.origin}/deal/${id}`)}`}
                    target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 text-green-700 px-3.5 py-1.5 text-[11px] font-semibold hover:bg-green-100 transition pressable">
                    <WhatsAppIcon className="h-3.5 w-3.5" /> Chat on WhatsApp
                  </a>
                )}
              </div>
            </div>

            {/* Reviews */}
            <div className="mt-6 bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-md">
              <ReviewList dealId={id} />
            </div>
          </div>

          {/* Right: Actions */}
          <div className="lg:col-span-2">
            <div className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-md lg:sticky lg:top-24">
              <h2 className="text-base font-semibold mb-6">Actions</h2>

              {!account ? (
                <div className="text-center py-4">
                  <WalletConnect />
                </div>
              ) : (
                <div className="space-y-3">
                  {dealStatus === 'Pending' && (
                    <>
                      <PaymentMethodComparison amountNaira={deal.price_naira} />

                      {/* Resume in-progress ALAT payment */}
                      {alatTxnId && (
                        <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 p-3">
                          <Clock size={14} className="text-blue-700 shrink-0" strokeWidth={1.5} />
                          <p className="text-[11px] text-blue-800">
                            ALAT payment in progress — enter the OTP you received to continue.
                          </p>
                        </div>
                      )}

                      {/* Webhook confirmation waiting */}
                      <AnimatePresence>
                        {paymentWaiting && (
                          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                            className="flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 p-3.5">
                            <span className="h-4 w-4 rounded-full border-2 border-accent/30 border-t-accent animate-spin shrink-0" />
                            <p className="text-xs text-[#55575c]">
                              Waiting for payment confirmation… status updates automatically.
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Total breakdown */}
                      <div className="rounded-xl border border-black/5 bg-[#F4F5F5] p-4">
                        <div className="flex justify-between text-xs text-[#55575c]">
                          <span>Item price</span>
                          <span className="font-medium text-[#232427]">₦{deal.price_naira.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-xs text-[#55575c] mt-1.5">
                          <span>Escrow fee (1.5%, capped at ₦2,000 — paid by seller)</span>
                          <span className="font-medium text-[#232427]">− ₦{fee.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between items-center mt-2 pt-2 border-t border-black/5">
                          <span className="text-xs font-semibold text-[#232427]">You pay</span>
                          <span className="text-sm font-bold text-accent">₦{Math.round(total).toLocaleString()}</span>
                        </div>
                        {liveCeloPrice && (
                          <p className="text-[10px] text-[#8a8c91] mt-2 flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                            CELO = ₦{liveCeloPrice.toLocaleString()}
                            {priceFetchedAt && ` · ${Math.max(1, Math.round((Date.now() - priceFetchedAt) / 60000))}m ago`}
                          </p>
                        )}
                      </div>

                      {/* Payment method selector */}
                      <p className="text-[11px] font-semibold uppercase tracking-widest text-[#8a8c91] mt-4 mb-2">Choose payment method</p>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { key: 'alat', label: 'ALAT', sub: 'Direct debit', icon: <Landmark size={16} strokeWidth={1.5} />, active: "border-blue-300 bg-blue-50/60 ring-2 ring-blue-500/30" },
                          { key: 'paystack', label: 'Card', sub: 'Paystack', icon: <CreditCard size={16} strokeWidth={1.5} />, active: "border-green-300 bg-green-50/60 ring-2 ring-green-500/30" },
                          { key: 'celo', label: 'Celo', sub: 'On-chain', icon: <Shield size={16} strokeWidth={1.5} />, active: "border-accent/40 bg-accent/5 ring-2 ring-accent/30" },
                        ].map((m) => (
                          <button key={m.key} type="button" onClick={() => setPayMethod(m.key as 'alat' | 'paystack' | 'celo')}
                            className={[
                              "pressable rounded-xl border p-3 text-center transition-all",
                              payMethod === m.key ? m.active : "border-black/10 bg-white hover:border-black/20"
                            ].join(" ")}>
                            <span className={`mx-auto flex h-8 w-8 items-center justify-center rounded-full ${payMethod === m.key ? "bg-white shadow-sm" : "bg-[#F4F5F5]"}`}>{m.icon}</span>
                            <span className="mt-1.5 block text-xs font-semibold text-[#232427]">{m.label}</span>
                            <span className="block text-[10px] text-[#8a8c91]">{m.sub}</span>
                          </button>
                        ))}
                      </div>

                      {/* ALAT panel */}
                      {payMethod === 'alat' && (
                        <div className="mt-3 space-y-3 border border-blue-100 rounded-xl p-4 bg-blue-50/40">
                          {!alatTxnId ? (
                            <form onSubmit={handleAlatInit} className="space-y-2">
                              <p className="text-xs text-[#55575c]">Fund this deal straight from your Wema/ALAT account. An OTP will be sent to your registered phone number.</p>
                              <input
                                type="tel" inputMode="numeric" placeholder="ALAT account number (10 digits)"
                                value={alatAccount} onChange={(e) => setAlatAccount(e.target.value.replace(/\D/g, "").slice(0, 10))}
                                className="w-full border border-black/10 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-blue-400"
                              />
                              <button disabled={alatBusy}
                                className="w-full bg-blue-700 text-white py-2.5 font-medium rounded-lg text-sm hover:bg-blue-800 transition disabled:opacity-50">
                                {alatBusy ? "Requesting..." : "Send OTP to my phone"}
                              </button>
                            </form>
                          ) : (
                            <form onSubmit={handleAlatValidate} className="space-y-3">
                              <p className="text-xs text-[#55575c]">Enter the 6-digit OTP sent to your phone to authorize the debit of <span className="font-semibold">₦{Math.round(total).toLocaleString()}</span>.</p>

                              {/* Boxed OTP input */}
                              <div className="flex justify-center gap-2">
                                {[0, 1, 2, 3, 4, 5].map(i => (
                                  <input
                                    key={i}
                                    ref={el => { otpRefs.current[i] = el; }}
                                    type="tel" inputMode="numeric" maxLength={1}
                                    aria-label={`OTP digit ${i + 1}`}
                                    value={alatOtp[i] ?? ""}
                                    onChange={(e) => {
                                      const v = e.target.value.replace(/\D/g, "");
                                      const next = alatOtp.slice(0, i) + v + alatOtp.slice(i + 1);
                                      setAlatOtp(next.slice(0, 6));
                                      if (v && i < 5) otpRefs.current[i + 1]?.focus();
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Backspace" && !alatOtp[i] && i > 0) otpRefs.current[i - 1]?.focus();
                                    }}
                                    onPaste={(e) => {
                                      e.preventDefault();
                                      const digits = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
                                      setAlatOtp(digits);
                                      otpRefs.current[Math.min(digits.length, 5)]?.focus();
                                    }}
                                    className="h-12 w-10 rounded-lg border border-blue-200 bg-white text-center text-lg font-semibold text-[#232427] focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                                  />
                                ))}
                              </div>

                              <div className="flex gap-2">
                                <button disabled={alatBusy}
                                  className="flex-1 bg-blue-700 text-white py-2.5 font-medium rounded-lg text-sm hover:bg-blue-800 transition disabled:opacity-50">
                                  {alatBusy ? "Confirming..." : "Confirm & Pay"}
                                </button>
                                <button type="button" onClick={() => { setAlatTxnId(null); setAlatOtp(""); setResendIn(0); }}
                                  className="px-4 py-2.5 text-sm font-medium text-[#55575c] border border-black/10 rounded-lg hover:bg-white transition">
                                  Back
                                </button>
                              </div>

                              <p className="text-center text-[11px] text-[#55575c]">
                                {resendIn > 0 ? (
                                  <>Didn&apos;t get it? Resend OTP in <span className="font-semibold text-[#232427]">{resendIn}s</span></>
                                ) : (
                                  <button type="button" onClick={resendOtp} className="font-semibold text-blue-700 hover:underline">
                                    Resend OTP
                                  </button>
                                )}
                              </p>
                            </form>
                          )}
                        </div>
                      )}

                      {/* Paystack panel */}
                      {payMethod === 'paystack' && (
                        <button onClick={handlePaystackPayment}
                          className="pressable mt-3 w-full bg-green-600 text-white py-3.5 font-medium rounded-xl hover:bg-green-700 transition flex items-center justify-center gap-2 text-sm">
                          <CreditCard size={16} strokeWidth={1.5} /> Pay with Naira (Paystack)
                        </button>
                      )}

                      {/* Celo panel */}
                      {payMethod === 'celo' && (
                        <button disabled={txLoading} onClick={handleSecureFunds}
                          className="pressable mt-3 w-full border border-accent/30 text-accent py-3.5 font-medium rounded-xl hover:bg-accent hover:text-white transition flex items-center justify-center gap-2 text-sm">
                          {txLoading ? <Clock size={16} className="animate-spin" /> : <Shield size={16} strokeWidth={1.5} />}
                          {txLoading ? "Securing..." : "Pay with Celo (On-Chain)"}
                        </button>
                      )}
                    </>
                  )}

                  {dealStatus === 'Funded' && (
                    <>
                      <button disabled={txLoading} onClick={handleReleaseFunds}
                        className="pressable w-full bg-green-600 text-white py-3.5 font-medium rounded-xl hover:bg-green-700 transition flex items-center justify-center gap-2 text-sm">
                        {txLoading ? <Clock size={16} className="animate-spin" /> : <Unlock size={16} strokeWidth={1.5} />}
                        {txLoading ? "Processing..." : profile?.role === 'admin' ? "Admin: Force Release" : "Approve & Release"}
                      </button>
                      {account.address.toLowerCase() === deal.buyer_wallet?.toLowerCase() && (
                        <button onClick={() => setShowDisputeModal(true)}
                          className="pressable w-full border border-red-200 text-red-600 py-3.5 font-medium rounded-xl hover:bg-red-50 transition text-sm">
                          Raise Dispute
                        </button>
                      )}
                    </>
                  )}

                  {dealStatus === 'Released' && (
                    <div className="text-center py-8">
                      <CheckCircle size={40} className="mx-auto mb-3 text-green-600" strokeWidth={1.5} />
                      <p className="font-semibold text-green-700 text-sm">Transaction Complete</p>
                      {account.address.toLowerCase() === deal.buyer_wallet?.toLowerCase() && (
                        <button onClick={() => setShowReviewModal(true)} className="pressable mt-4 w-full bg-[#171719] text-white py-3 font-medium rounded-xl hover:bg-black/80 transition text-sm">
                          Leave a Review
                        </button>
                      )}
                    </div>
                  )}

                  {dealStatus === 'Disputed' && (
                    <div className="text-center py-8">
                      <AlertCircle size={40} className="mx-auto mb-3 text-red-600" strokeWidth={1.5} />
                      <p className="font-semibold text-red-700 text-sm">Funds Frozen</p>
                      <p className="text-xs text-[#8a8c91] mt-1">Arbitration in progress</p>
                    </div>
                  )}
                </div>
              )}

              <div className="mt-6 pt-5 border-t border-black/5">
                <div className="flex items-center gap-1.5 text-[#8a8c91] mb-1">
                  <Lock size={10} strokeWidth={1.5} />
                  <span className="text-[10px] font-medium tracking-widest uppercase">Deal ID: {deal.safe_link_id}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Share */}
        <div className="mt-6 flex items-center justify-center gap-4">
          <button onClick={() => navigator.clipboard.writeText(`${window.location.origin}/deal/${id}`)}
            className="inline-flex items-center gap-2 text-sm text-[#55575c] hover:text-[#232427] transition px-4 py-2 rounded-full border border-black/10">
            <ArrowUpRight size={14} strokeWidth={1.5} /> Share Link
          </button>
          <button onClick={() => window.print()}
            className="inline-flex items-center gap-2 text-sm text-[#55575c] hover:text-[#232427] transition px-4 py-2 rounded-full border border-black/10">
            <Printer size={14} strokeWidth={1.5} /> Print
          </button>
        </div>
      </div>
      </div>

      {/* Dispute Modal */}
      <AnimatePresence>
        {showDisputeModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowDisputeModal(false)} />
            <motion.div
              role="dialog" aria-modal="true" aria-labelledby="dispute-modal-title"
              initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="relative w-full max-w-xl bg-white rounded-2xl border border-red-200 p-6 sm:p-8 shadow-xl">
              <div className="flex items-center gap-3 mb-6">
                <AlertCircle className="text-red-600" size={20} strokeWidth={1.5} />
                <h2 id="dispute-modal-title" className="text-lg font-semibold text-red-700">Raise a Dispute</h2>
              </div>
              <form onSubmit={handleRaiseDispute} className="space-y-5">
                <label className="block">
                  <span className="sr-only">Dispute reason</span>
                  <textarea
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    className="w-full bg-[#F4F5F5] border border-black/10 p-4 h-36 outline-none focus:border-red-300 focus:ring-2 focus:ring-red-100 rounded-xl text-sm resize-none"
                    placeholder="Describe the reason for your dispute..."
                    aria-label="Describe the reason for your dispute"
                    autoFocus
                    required
                  />
                </label>
                <div>
                  <p className="text-xs text-[#8a8c91] font-medium mb-2">Evidence Link (optional)</p>
                  <input type="url" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)}
                    className="w-full bg-[#F4F5F5] border border-black/10 p-4 outline-none focus:border-red-300 focus:ring-2 focus:ring-red-100 rounded-xl text-sm"
                    placeholder="https://..."
                    aria-label="Evidence link URL"
                  />
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setShowDisputeModal(false)}
                    className="flex-1 border border-black/10 py-3 text-xs font-medium rounded-full hover:bg-black/5 transition">Cancel</button>
                  <button type="submit"
                    className="flex-1 bg-red-600 text-white py-3 text-xs font-medium rounded-full hover:bg-red-700 transition">
                    Freeze Funds
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {deal && (
        <ReviewModal
          isOpen={showReviewModal}
          dealId={deal.safe_link_id}
          ratedWallet={deal.vendor_wallet}
          onClose={() => setShowReviewModal(false)}
        />
      )}
    </main>
  );
}
