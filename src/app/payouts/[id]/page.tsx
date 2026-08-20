"use client";

import React, { useState, useEffect, use, useCallback } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import {
  ArrowLeft,
  DollarSign,
  Clock,
  CheckCircle,
  XCircle,
  Loader2,
  Copy,
  RefreshCw,
  Shield,
  Banknote,
  User,
  AlertCircle,
  HelpCircle,
  ExternalLink,
} from "lucide-react";
import { useActiveAccount } from "thirdweb/react";
import { useToast } from "@/components/Toast";
import Sidebar from "@/components/Sidebar";

// ── Types ──────────────────────────────────────────────────────────────────

interface Payout {
  id: string;
  profile_id: string;
  amount_naira: number;
  bank_name: string | null;
  account_number: string | null;
  account_name: string | null;
  status: string;
  reference: string | null;
  provider: string | null;
  error_message: string | null;
  completed_at: string | null;
  created_at: string;
}

interface HistoryPayout {
  id: string;
  amount_naira: number;
  status: string;
  reference: string | null;
  created_at: string;
  completed_at: string | null;
}

type StatusKey = "Pending" | "Processing" | "Completed" | "Failed" | "Refunded";

// ── Helpers ────────────────────────────────────────────────────────────────

const STATUS_STEPS: StatusKey[] = ["Pending", "Processing", "Completed"];

const statusConfig: Record<
  string,
  {
    icon: React.ReactNode;
    color: string;
    bg: string;
    border: string;
    text: string;
    dot: string;
    label: string;
  }
> = {
  Pending: {
    icon: <Clock size={24} strokeWidth={1.5} />,
    color: "amber",
    bg: "bg-amber-50",
    border: "border-amber-200",
    text: "text-amber-800",
    dot: "bg-amber-500",
    label: "Pending",
  },
  Processing: {
    icon: <Loader2 size={24} strokeWidth={1.5} className="animate-spin" />,
    color: "blue",
    bg: "bg-blue-50",
    border: "border-blue-200",
    text: "text-blue-800",
    dot: "bg-blue-500 animate-pulse",
    label: "Processing",
  },
  Completed: {
    icon: <CheckCircle size={24} strokeWidth={1.5} />,
    color: "green",
    bg: "bg-green-50",
    border: "border-green-200",
    text: "text-green-800",
    dot: "bg-green-500",
    label: "Completed",
  },
  Failed: {
    icon: <XCircle size={24} strokeWidth={1.5} />,
    color: "red",
    bg: "bg-red-50",
    border: "border-red-200",
    text: "text-red-800",
    dot: "bg-red-500",
    label: "Failed",
  },
  Refunded: {
    icon: <RefreshCw size={24} strokeWidth={1.5} />,
    color: "yellow",
    bg: "bg-yellow-50",
    border: "border-yellow-200",
    text: "text-yellow-800",
    dot: "bg-yellow-500",
    label: "Refunded",
  },
};

function formatCurrency(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-NG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(start: string | null, end: string | null) {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (ms < 0) return "—";
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function getSc(status: string) {
  return statusConfig[status] || statusConfig.Pending;
}

// ── Skeletons ──────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-md space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-[#F4F5F5] animate-pulse" />
        <div className="h-5 w-28 bg-[#F4F5F5] rounded-full animate-pulse" />
      </div>
      <div className="space-y-3">
        <div className="h-4 w-full bg-[#F4F5F5] rounded animate-pulse" />
        <div className="h-4 w-3/4 bg-[#F4F5F5] rounded animate-pulse" />
        <div className="h-4 w-1/2 bg-[#F4F5F5] rounded animate-pulse" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-10 bg-[#F4F5F5] rounded-xl animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div className="space-y-3">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-16 w-full rounded-xl skeleton" />
      ))}
    </div>
  );
}

// ── Components ─────────────────────────────────────────────────────────────

function StatusTimeline({ status }: { status: string }) {
  const currentIdx = STATUS_STEPS.indexOf(status as StatusKey);
  const isFailed = ["Failed", "Refunded"].includes(status);

  return (
    <div className="flex items-center gap-0 mt-6">
      {STATUS_STEPS.map((step, i) => {
        const done = isFailed ? i < STATUS_STEPS.length : i <= currentIdx;
        return (
          <React.Fragment key={step}>
            <div className="flex flex-col items-center gap-1.5">
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: i * 0.1 }}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold transition-all ${
                  done
                    ? "bg-accent text-white shadow-lg shadow-accent/20"
                    : "bg-[#F4F5F5] text-[#8a8c91] border border-black/5"
                }`}
              >
                {done ? <CheckCircle size={16} strokeWidth={2} /> : i + 1}
              </motion.div>
              <span
                className={`text-[10px] font-medium ${
                  done ? "text-accent" : "text-[#8a8c91]"
                }`}
              >
                {step}
              </span>
            </div>
            {i < STATUS_STEPS.length - 1 && (
              <div
                className={`w-12 sm:w-20 h-0.5 my-3 transition-all ${
                  done ? "bg-accent" : "bg-[#E5E5E5]"
                }`}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center gap-3 mb-6"
    >
      <AlertCircle className="text-red-600 flex-shrink-0" size={18} strokeWidth={1.5} />
      <p className="text-sm text-red-700 flex-1">{message}</p>
      <button
        onClick={onRetry}
        className="flex items-center gap-1.5 bg-red-600 text-white px-4 py-2 rounded-full text-xs font-medium hover:bg-red-700 transition whitespace-nowrap"
      >
        <RefreshCw size={12} className="animate-spin" /> Retry
      </button>
    </motion.div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function PayoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const account = useActiveAccount();
  const { showToast } = useToast();

  const [payout, setPayout] = useState<Payout | null>(null);
  const [history, setHistory] = useState<HistoryPayout[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [copying, setCopying] = useState<string | null>(null);

  const wallet = account?.address?.toLowerCase();

  const signHeader = useCallback(async () => {
    if (!wallet) return null;
    const nonce = crypto.randomUUID();
    const message = JSON.stringify({ nonce, timestamp: Date.now() });
    try {
      const signature = await account!.signMessage({ message });
      return { wallet, message, signature };
    } catch {
      return null;
    }
  }, [wallet, account]);

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const auth = await signHeader();
      if (!auth) throw new Error("Wallet not connected. Please connect your wallet.");

      const res = await fetch(`/api/payouts/${id}`, {
        headers: {
          "x-wallet": auth.wallet,
          "x-message": auth.message,
          "x-signature": auth.signature,
        },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }

      const { payout: data } = await res.json();
      setPayout(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to fetch payout";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [id, signHeader]);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const auth = await signHeader();
      if (!auth) {
        setHistoryError("Connect wallet to view history");
        return;
      }

      const res = await fetch("/api/payouts/history", {
        headers: {
          "x-wallet": auth.wallet,
          "x-message": auth.message,
          "x-signature": auth.signature,
        },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to fetch history");
      }

      const { payouts } = await res.json();
      setHistory(payouts);
    } catch (err: unknown) {
      setHistoryError(err instanceof Error ? err.message : "Failed to fetch history");
    } finally {
      setHistoryLoading(false);
    }
  }, [signHeader]);

  useEffect(() => {
    fetchDetail();
    fetchHistory();
  }, [fetchDetail, fetchHistory]);

  const handleCopy = useCallback(
    (text: string, label: string) => {
      navigator.clipboard.writeText(text);
      setCopying(label);
      showToast("Copied!", "info");
      setTimeout(() => setCopying(null), 1500);
    },
    [showToast],
  );

  const sc = payout ? getSc(payout.status) : getSc("Pending");
  const duration = formatDuration(payout?.created_at ?? null, payout?.completed_at ?? null);

  // ── Loading state ────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
        <div className="max-w-5xl mx-auto">
          <div className="h-6 w-32 bg-[#F4F5F5] rounded-full animate-pulse mb-8" />
          <SkeletonCard />
          <div className="mt-8">
            <div className="h-5 w-40 bg-[#F4F5F5] rounded animate-pulse mb-4" />
            <HistorySkeleton />
          </div>
        </div>
      </div>
      </div>
    );
  }

  // ── Payout not found ─────────────────────────────────────────────────
  if (!payout && !error) {
    return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md text-center"
        >
          <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
            <AlertCircle className="text-red-600" size={28} strokeWidth={1.5} />
          </div>
          <h2 className="text-xl font-semibold mb-2">Payout Not Found</h2>
          <p className="text-sm text-[#55575c] mb-6">
            This payout may have been removed or you don&apos;t have access to it.
          </p>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg hover:opacity-90 transition"
          >
            <ArrowLeft size={14} strokeWidth={1.5} /> Back to Dashboard
          </Link>
        </motion.div>
      </div>
    );
  }

  // ── Error state (no payout data) ─────────────────────────────────────
  if (error) {
    return (
      <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
        <div className="max-w-5xl mx-auto">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] mb-8 transition"
          >
            <ArrowLeft size={14} strokeWidth={1.5} /> Back to Dashboard
          </Link>
          <ErrorBanner message={error} onRetry={fetchDetail} />
        </div>
      </div>
      </div>
    );
  }

  // ── Success state ────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-5xl mx-auto">
        {/* ── Header ──────────────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] mb-8 transition"
          >
            <ArrowLeft size={14} strokeWidth={1.5} /> Back to Dashboard
          </Link>
        </motion.div>

        {/* ── Main Grid ───────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 lg:gap-8">
          {/* Left: Detail + Timeline */}
          <div className="lg:col-span-3 space-y-6">
            {/* Status Card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
              className="bg-white rounded-2xl border border-black/5 p-6 sm:p-8 shadow-md"
            >
              {/* Status Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center ${sc.bg} ${sc.border} border`}
                  >
                    <span className={sc.text}>{sc.icon}</span>
                  </div>
                  <div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${sc.bg} ${sc.border} ${sc.text}`}
                    >
                      <div className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                      {sc.label}
                    </span>
                    <p className="text-xs text-[#8a8c91] mt-1">
                      Created {formatDate(payout?.created_at ?? null)}
                    </p>
                  </div>
                </div>

                {/* Duration badge */}
                {duration && (
                  <div className="flex items-center gap-1.5 text-xs text-[#8a8c91] bg-[#F4F5F5] px-3 py-1.5 rounded-full">
                    <Clock size={12} /> {duration}
                  </div>
                )}
              </div>

              {/* Amount */}
              <div className="mt-6">
                <p className="text-xs text-[#8a8c91] font-medium mb-1">Amount</p>
                <p className="text-3xl sm:text-4xl font-semibold tracking-tight text-accent">
                  {formatCurrency(payout?.amount_naira ?? 0)}
                </p>
              </div>

              {/* Details Grid */}
              <div className="mt-6 border-t border-black/5 pt-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Bank */}
                  {payout?.bank_name && (
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-0.5">Bank</p>
                        <p className="text-sm font-medium flex items-center gap-1.5">
                          <Banknote size={12} className="text-[#8a8c91]" />
                          {payout.bank_name}
                        </p>
                      </div>
                      <button
                        onClick={() => handleCopy(payout.bank_name!, "bank")}
                        className="text-[#8a8c91] hover:text-accent transition self-start"
                      >
                        <Copy
                          size={12}
                          className={copying === "bank" ? "text-accent" : ""}
                        />
                      </button>
                    </div>
                  )}

                  {/* Account Number */}
                  {payout?.account_number && (
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-0.5">
                          Account Number
                        </p>
                        <p className="text-sm font-medium font-mono tracking-wider">
                          {payout.account_number}
                        </p>
                      </div>
                      <button
                        onClick={() => handleCopy(payout.account_number!, "account")}
                        className="text-[#8a8c91] hover:text-accent transition self-start"
                      >
                        <Copy
                          size={12}
                          className={copying === "account" ? "text-accent" : ""}
                        />
                      </button>
                    </div>
                  )}

                  {/* Account Name */}
                  {payout?.account_name && (
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-0.5">
                          Account Name
                        </p>
                        <p className="text-sm font-medium flex items-center gap-1.5">
                          <User size={12} className="text-[#8a8c91]" />
                          {payout.account_name}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Reference */}
                  {payout?.reference && (
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-0.5">
                          Reference
                        </p>
                        <p className="text-xs font-mono text-[#55575c]">
                          {payout.reference}
                        </p>
                      </div>
                      <button
                        onClick={() => handleCopy(payout.reference!, "ref")}
                        className="text-[#8a8c91] hover:text-accent transition self-start"
                      >
                        <Copy
                          size={12}
                          className={copying === "ref" ? "text-accent" : ""}
                        />
                      </button>
                    </div>
                  )}

                  {/* Provider */}
                  {payout?.provider && (
                    <div>
                      <p className="text-xs text-[#8a8c91] font-medium mb-0.5">Provider</p>
                      <p className="text-sm font-medium capitalize">{payout.provider}</p>
                    </div>
                  )}

                  {/* Completed */}
                  {payout?.completed_at && (
                    <div>
                      <p className="text-xs text-[#8a8c91] font-medium mb-0.5">
                        Completed
                      </p>
                      <p className="text-sm font-medium">
                        {formatDate(payout.completed_at)}
                      </p>
                    </div>
                  )}
                </div>

                {/* Error Message */}
                {payout?.error_message && (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-4 mt-4">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="text-red-600 mt-0.5 flex-shrink-0" size={16} />
                      <p className="text-xs text-red-700">{payout.error_message}</p>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>

            {/* Progress Timeline */}
            {payout && <StatusTimeline status={payout.status} />}
          </div>

          {/* Right: Actions */}
          <div className="lg:col-span-2">
            <motion.div
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="bg-white rounded-2xl border border-black/5 p-6 shadow-md lg:sticky lg:top-24 space-y-4"
            >
              <h3 className="text-sm font-semibold text-[#8a8c91] uppercase tracking-widest mb-4">
                Actions
              </h3>

              {/* Cancel — Pending only */}
              {payout?.status === "Pending" && (
                <button
                  onClick={() => {
                    if (confirm("Cancel this payout? This action cannot be undone.")) {
                      showToast("Payout cancellation requested", "info");
                    }
                  }}
                  className="w-full border border-red-200 text-red-600 py-3 rounded-xl font-medium text-sm hover:bg-red-50 transition flex items-center justify-center gap-2"
                >
                  <XCircle size={16} strokeWidth={1.5} /> Cancel Payout
                </button>
              )}

              {/* Retry — Failed only */}
              {payout?.status === "Failed" && (
                <button
                  onClick={() => {
                    showToast("Payout retry requested", "info");
                  }}
                  className="w-full bg-accent text-white py-3 rounded-xl font-medium text-sm hover:opacity-90 transition flex items-center justify-center gap-2"
                >
                  <RefreshCw size={16} strokeWidth={1.5} /> Retry Payout
                </button>
              )}

              {/* Completed / Processing — nothing to do */}
              {(payout?.status === "Completed" || payout?.status === "Processing") && (
                <div className="text-center py-4">
                  <div
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium ${sc.bg} ${sc.border} border ${sc.text}`}
                  >
                    {sc.icon}
                    {sc.label}
                  </div>
                  <p className="text-xs text-[#8a8c91] mt-2">
                    {payout?.status === "Processing"
                      ? "Your payout is being processed. This may take a few minutes."
                      : "This payout has been completed successfully."}
                  </p>
                </div>
              )}

              {/* Refunded */}
              {payout?.status === "Refunded" && (
                <div className="text-center py-4">
                  <p className="text-xs text-[#8a8c91]">
                    This payout was refunded. The funds have been returned to your balance.
                  </p>
                </div>
              )}

              {/* Contact Support */}
              <div className="pt-4 border-t border-black/5">
                <button
                  onClick={() => {
                    window.open(
                      "https://wa.me/2348123456789?text=Hi, I need help with payout " +
                        (payout?.id ?? ""),
                      "_blank",
                    );
                  }}
                  className="w-full flex items-center justify-center gap-2 border border-black/10 text-[#55575c] py-3 rounded-xl text-sm font-medium hover:bg-black/5 transition"
                >
                  <HelpCircle size={16} strokeWidth={1.5} /> Contact Support
                </button>
              </div>

              {/* Shield */}
              <div className="pt-4 border-t border-black/5">
                <div className="flex items-center gap-1.5 text-[#8a8c91]">
                  <Shield size={12} strokeWidth={1.5} />
                  <span className="text-[10px] font-medium tracking-widest uppercase">
                    Secured by SafeTrade
                  </span>
                </div>
                {payout?.id && (
                  <p className="text-[10px] text-[#8a8c91] mt-1 font-mono">{payout.id}</p>
                )}
              </div>
            </motion.div>
          </div>
        </div>

        {/* ── Payout History ──────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.2 }}
          className="mt-10"
        >
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-sm font-semibold text-[#8a8c91] uppercase tracking-widest">
              Payout History
            </h2>
            <Link
              href="/payouts/new"
              className="inline-flex items-center gap-1.5 bg-accent text-white px-4 py-2 rounded-full text-xs font-medium hover:opacity-90 transition shadow-lg"
            >
              <DollarSign size={12} /> New Payout
            </Link>
          </div>

          {historyError ? (
            <div className="bg-[#F4F5F5] rounded-xl border border-black/5 p-8 text-center">
              <p className="text-sm text-[#8a8c91]">{historyError}</p>
            </div>
          ) : historyLoading ? (
            <HistorySkeleton />
          ) : history.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-black/10 p-12 text-center">
              <DollarSign className="text-[#8a8c91] mx-auto mb-3" size={24} strokeWidth={1.5} />
              <p className="text-sm text-[#55575c]">No payouts yet</p>
              <p className="text-xs text-[#8a8c91] mt-1">
                Your payout history will appear here
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-black/5 overflow-hidden">
              {history.map((p, i) => (
                <motion.div
                  key={p.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.03 }}
                >
                  <Link
                    href={`/payouts/${p.id}`}
                    className={`flex items-center justify-between px-5 py-4 hover:bg-[#F4F5F5] transition group ${
                      p.id === id
                        ? "bg-accent/5 border-l-2 border-accent"
                        : "border-l-2 border-transparent"
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                          p.status === "Completed"
                            ? "bg-green-100 text-green-600"
                            : p.status === "Failed"
                              ? "bg-red-100 text-red-600"
                              : p.status === "Pending"
                                ? "bg-amber-100 text-amber-600"
                                : p.status === "Processing"
                                  ? "bg-blue-100 text-blue-600"
                                  : "bg-yellow-100 text-yellow-600"
                        }`}
                      >
                        {p.status === "Completed" ? (
                          <CheckCircle size={14} strokeWidth={1.5} />
                        ) : p.status === "Failed" ? (
                          <XCircle size={14} strokeWidth={1.5} />
                        ) : p.status === "Processing" ? (
                          <Loader2 size={14} className="animate-spin" strokeWidth={1.5} />
                        ) : (
                          <Clock size={14} strokeWidth={1.5} />
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-medium text-[#232427] group-hover:text-accent transition">
                          {formatCurrency(p.amount_naira)}
                        </p>
                        <p className="text-[10px] text-[#8a8c91] mt-0.5">
                          {formatDate(p.created_at)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`badge ${
                          p.status === "Completed"
                            ? "badge-completed"
                            : p.status === "Pending"
                              ? "badge-pending"
                              : p.status === "Failed"
                                ? "badge-disputed"
                                : p.status === "Refunded"
                                  ? "badge-refunded"
                                  : "badge-in-escrow"
                        }`}
                      >
                        {p.status}
                      </span>
                      <ExternalLink
                        size={12}
                        className="text-[#8a8c91] opacity-0 group-hover:opacity-100 transition"
                      />
                    </div>
                  </Link>
                  {i < history.length - 1 && (
                    <div className="h-px bg-black/5 ml-5 mr-5" />
                  )}
                </motion.div>
              ))}
            </div>
          )}
        </motion.div>
      </div>
      </div>
    </div>
  );
}
