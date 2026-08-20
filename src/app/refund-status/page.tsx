"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  CreditCard,
  Loader2,
  CheckCircle,
  XCircle,
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Clock,
  Receipt,
} from "lucide-react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import Sidebar from "@/components/Sidebar";

interface RefundRecord {
  id: string;
  status: string;
  paystack_reference: string | null;
  amount_naira: number;
  amount_kobo: number | null;
  celo_amount: number | null;
  initiated_by: string | null;
  completed_at: string | null;
  tx_hash: string | null;
  error: string | null;
}

export default function RefundStatus() {
  const { showToast } = useToast();
  const [dealId, setDealId] = useState("");
  const [loading, setLoading] = useState(false);
  const [refundData, setRefundData] = useState<RefundRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const pollTimer = useRef<NodeJS.Timeout | null>(null);

  const checkRefundStatus = async () => {
    if (!dealId.trim()) {
      showToast("Please enter a deal ID", "error");
      return;
    }
    setLoading(true);
    setError(null);
    setRefundData([]);
    try {
      const res = await fetch(`/api/refund/status?dealId=${encodeURIComponent(dealId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to fetch refund status");
      setRefundData(data.refunds || []);
      setAutoRefresh((data.refunds || []).some((r: RefundRecord) => r.status === 'pending' || r.status === 'fiat_refunded'));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setError(message);
      showToast(message, "error");
    } finally {
      setLoading(false);
    }
  };

  // Auto-poll every 10s while the deal has an in-flight refund.
  useEffect(() => {
    const pendingCount = refundData.filter((r) => r.status === 'pending' || r.status === 'fiat_refunded').length;
    if (!autoRefresh || pendingCount === 0) {
      if (pollTimer.current) { clearInterval(pollTimer.current); pollTimer.current = null; }
      setAutoRefresh(false);
      return;
    }
    pollTimer.current = setInterval(() => {
      if (dealId.trim()) checkRefundStatus();
    }, 10000);
    return () => { if (pollTimer.current) clearInterval(pollTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, refundData, dealId]);

  const statusConfig: Record<string, { bg: string; border: string; text: string; icon: React.ReactNode }> = {
    completed: { bg: "bg-green-50", border: "border-green-200", text: "text-green-700", icon: <CheckCircle size={18} className="text-green-600" strokeWidth={1.5} /> },
    crypto_failed: { bg: "bg-red-50", border: "border-red-200", text: "text-red-700", icon: <XCircle size={18} className="text-red-600" strokeWidth={1.5} /> },
    fiat_refunded: { bg: "bg-yellow-50", border: "border-yellow-200", text: "text-yellow-700", icon: <Clock size={18} className="text-yellow-600" strokeWidth={1.5} /> },
    pending: { bg: "bg-blue-50", border: "border-blue-200", text: "text-blue-700", icon: <Loader2 size={18} className="text-blue-600 animate-spin" strokeWidth={1.5} /> },
  };

  const getDefaultConfig = () => ({ bg: "bg-gray-50", border: "border-gray-200", text: "text-gray-700", icon: <AlertCircle size={18} className="text-gray-600" strokeWidth={1.5} /> });

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-2xl mx-auto">
        <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-8">
          <ArrowLeft size={14} strokeWidth={1.5} /> Back to Dashboard
        </Link>

        <div className="text-center mb-10">
          <div className="w-16 h-16 rounded-2xl bg-accent/10 flex items-center justify-center mx-auto mb-4">
            <CreditCard size={28} className="text-accent" strokeWidth={1.5} />
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-2">Refund Status</h1>
          <p className="text-sm text-[#55575c] max-w-md mx-auto">
            Track the status of your refund requests. Refunds involve both fiat (Paystack) and on-chain (CELO) processing.
          </p>
        </div>

        {/* Search Form */}
        <div className="bg-white border border-black/5 p-6 rounded-2xl shadow-sm mb-8">
          <div className="flex flex-col sm:flex-row gap-3">
            <input type="text" value={dealId} onChange={(e) => setDealId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && checkRefundStatus()}
              placeholder="Enter deal ID or safe link ID"
              className="flex-1 bg-[#F4F5F5] border border-black/10 px-4 py-3 text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 rounded-xl" />
            <button onClick={checkRefundStatus} disabled={loading}
              className="bg-[#171719] text-white px-6 py-3 text-xs font-medium rounded-full hover:shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50">
              {loading ? <Loader2 size={14} className="animate-spin" strokeWidth={1.5} /> : <Receipt size={14} strokeWidth={1.5} />}
              {loading ? "Checking..." : "Check Status"}
            </button>
          </div>
        </div>

        {/* Error */}
        <AnimatePresence>
          {error && (
            <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
              className="bg-red-50 border border-red-200 p-4 mb-6 flex items-start gap-3 rounded-xl">
              <XCircle size={16} className="text-red-600 mt-0.5 flex-shrink-0" strokeWidth={1.5} />
              <p className="text-sm text-red-700">{error}</p>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results */}
        <AnimatePresence>
          {autoRefresh && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex items-center gap-2 mb-4 text-xs text-accent bg-accent/5 border border-accent/20 rounded-xl px-4 py-2.5">
              <Loader2 size={13} className="animate-spin" strokeWidth={1.5} />
              Refund in progress — auto-refreshing every 10s. You can keep this page open.
            </motion.div>
          )}
          {refundData.length > 0 && (
            <div className="space-y-4">
              {refundData.map((refund, index) => {
                const config = statusConfig[refund.status] || getDefaultConfig();
                return (
                  <motion.div key={refund.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.1 }}
                    className={`border p-5 rounded-xl ${config.border} ${config.bg}`}>
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        {config.icon}
                        <div>
                          <p className={`text-xs font-medium ${config.text}`}>
                            {refund.status.replace(/_/g, " ").toUpperCase()}
                          </p>
                          <p className="text-[10px] text-[#8a8c91] mt-0.5">{refund.paystack_reference || "N/A"}</p>
                        </div>
                      </div>
                      <p className="text-sm font-semibold">₦{Number(refund.amount_naira).toLocaleString()}</p>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <p className="text-[#8a8c91] mb-0.5">Amount (Kobo)</p>
                        <p className="font-medium">{refund.amount_kobo?.toLocaleString()}</p>
                      </div>
                      <div>
                        <p className="text-[#8a8c91] mb-0.5">CELO Amount</p>
                        <p className="font-medium">{refund.celo_amount || "N/A"}</p>
                      </div>
                      <div>
                        <p className="text-[#8a8c91] mb-0.5">Initiated By</p>
                        <p className="font-medium uppercase">{refund.initiated_by?.replace(/_/g, " ") || "N/A"}</p>
                      </div>
                      <div>
                        <p className="text-[#8a8c91] mb-0.5">Completed</p>
                        <p className="font-medium">
                          {refund.completed_at ? new Date(refund.completed_at).toLocaleString() : "N/A"}
                        </p>
                      </div>
                    </div>

                    {refund.tx_hash && (
                      <a href={`https://explorer.celo.org/tx/${refund.tx_hash}`} target="_blank" rel="noopener noreferrer"
                        className="mt-3 inline-flex items-center gap-1.5 text-xs text-accent hover:underline">
                        <ExternalLink size={10} strokeWidth={1.5} /> View CELO Transaction
                      </a>
                    )}

                    {refund.error && (
                      <div className="mt-3 p-3 bg-red-100 border border-red-200 rounded-lg">
                        <p className="text-xs text-red-700"><span className="font-medium">Error:</span> {refund.error}</p>
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </div>
          )}
        </AnimatePresence>

        {/* Empty */}
        {!loading && !error && refundData.length === 0 && dealId && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="text-center py-12 text-[#8a8c91]">
            <AlertCircle size={28} className="mx-auto mb-3" strokeWidth={1.5} />
            <p className="text-sm font-medium">No refunds found for this deal</p>
          </motion.div>
        )}

        {/* Info */}
        <div className="mt-12 p-6 bg-white border border-black/5 rounded-xl shadow-sm">
          <h3 className="text-xs font-medium text-[#8a8c91] mb-3 uppercase tracking-widest">How Refunds Work</h3>
          <div className="space-y-2 text-sm text-[#55575c]">
            <p><span className="font-medium text-[#232427]">1. Fiat Refund:</span> When a refund is initiated, Paystack processes the fiat refund to your original payment method.</p>
            <p><span className="font-medium text-[#232427]">2. CELO Refund:</span> Once the fiat refund is confirmed, the equivalent CELO amount is refunded from the agent wallet to your wallet on-chain.</p>
            <p><span className="font-medium text-[#232427]">3. Status Updates:</span> Both legs are tracked separately. A completed refund shows both legs as successful.</p>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
