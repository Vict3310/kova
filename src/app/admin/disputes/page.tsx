"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Shield, AlertCircle, CheckCircle, XCircle, ArrowLeft, ExternalLink, Scale, Bot, Zap, AlertTriangle, Activity } from "lucide-react";
import Link from "next/link";
import { WhatsAppService } from "@/lib/whatsapp";
import { useActiveAccount, useSendTransaction } from "thirdweb/react";
import { getContract, prepareContractCall } from "thirdweb";
import { client } from "@/lib/thirdweb";
import { SAFETRADE_CONTRACT_ADDRESS, SAFETRADE_ABI } from "@/lib/contracts";
import { celo } from "thirdweb/chains";
import { useToast } from "@/components/Toast";
import Sidebar from "@/components/Sidebar";
import EvidenceViewer from "@/components/EvidenceViewer";
import { useAdminShortcuts } from "@/lib/useAdminShortcuts";


export default function AdminDisputes() {
  const account = useActiveAccount();
  const { showToast } = useToast();
  const { mutateAsync: sendTransaction } = useSendTransaction();
  interface DisputeRow {
    id: string;
    status: string;
    evidence_notes: string;
    admin_notes: string;
    raised_by: string;
    deals: {
      id: string;
      item_name: string;
      price_naira: number;
      safe_link_id: string;
      blockchain_deal_id: number | null;
      buyer_wallet: string;
      vendor_wallet: string;
      vendor_id: string;
      evidence_url: string | null;
      profiles: { full_name: string } | null;
    };
  }
  interface DealMetrics { total_volume: number; realized_revenue: number; locked_volume: number; }

  const [disputes, setDisputes] = useState<DisputeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDispute, setSelectedDispute] = useState<DisputeRow | null>(null);
  const [adminNotes, setAdminNotes] = useState("");
  const [allDeals, setAllDeals] = useState<DealMetrics | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [aiState, setAiState] = useState<{
    loading: boolean;
    result: null | {
      status: 'AUTONOMOUSLY_RESOLVED' | 'ESCALATE_TO_HUMAN';
      analysis: { verdict: string; confidence: number; justification: string };
      txHash: string | null;
    };
  }>({ loading: false, result: null });

  const loadAdminData = async () => {
    if (!account) { setCheckingRole(false); return; }
    try {
      const nonce = crypto.randomUUID();
      const timestamp = Date.now();
      const message = `KOVA_ADMIN_DISPUTES:${timestamp}:${nonce}`;
      const signature = await account.signMessage({ message });
      const res = await fetch('/api/admin/disputes', {
        method: 'GET',
        headers: { 'x-agent-auth': JSON.stringify({ wallet: account.address, signature, message }) },
      });
      const json = await res.json();
      if (!res.ok) return;
      if (Array.isArray(json.disputes)) setDisputes(json.disputes);
      if (json.metrics) setAllDeals(json.metrics);
    } catch {
      // leave previous state intact
    }
    setLoading(false);
  };

  const fetchUserRole = async () => {
    if (!account) { setCheckingRole(false); return; }
    try {
      const nonce = crypto.randomUUID();
      const timestamp = Date.now();
      const message = JSON.stringify({ purpose: "PROFILE_READ", nonce, timestamp });
      const signature = await account.signMessage({ message });
      const res = await fetch("/api/profile", {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }),
        },
      });
      if (res.ok) {
        const json = await res.json();
        setUserRole(json.profile?.role ?? null);
          if (json.profile?.role) { try { localStorage.setItem('kova_role', json.profile.role); } catch { /* ignore */ } }
      }
    } catch {
      // falls through to access-denied state
    }
    setCheckingRole(false);
  };

  useEffect(() => {
    loadAdminData();
    fetchUserRole();
    // Poll instead of realtime — anon RLS blocks channels.
    const poller = setInterval(loadAdminData, 30000);
    return () => clearInterval(poller);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  useAdminShortcuts(loadAdminData, userRole === 'admin');

  const handleAIArbitrate = async () => {
    if (!selectedDispute || !account) return;
    setAiState({ loading: true, result: null });
    const message = `KOVA_AGENT_ARBITRATE:${Date.now()}:${crypto.randomUUID()}`;
    let signature: string;
    try { signature = await account.signMessage({ message }); }
    catch { showToast('Signature rejected.', 'error'); setAiState({ loading: false, result: null }); return; }
    const deal = selectedDispute.deals;
    try {
      const res = await fetch('/api/agents/arbitrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-agent-auth': JSON.stringify({ wallet: account.address, signature, message }) },
        body: JSON.stringify({ dealId: deal.safe_link_id, disputeId: selectedDispute.id, itemSpec: deal.item_name, disputeClaim: selectedDispute.evidence_notes || 'No claim text.', evidenceUrl: deal.evidence_url || null, blockchainDealId: deal.blockchain_deal_id || null, buyerWallet: deal.buyer_wallet, vendorWallet: deal.vendor_wallet }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Agent error');
      setAiState({ loading: false, result: data });
      if (data.status === 'AUTONOMOUSLY_RESOLVED') { showToast('AI Agent resolved the dispute!', 'success'); loadAdminData(); }
      else { showToast('AI confidence too low — human review required.', 'info'); }
    } catch (err: unknown) {
      showToast(`Agent error: ${err instanceof Error ? err.message : 'Unknown'}`, 'error');
      setAiState({ loading: false, result: null });
    }
  };

  const resolveDispute = async (status: "Released" | "Refunded") => {
    if (!selectedDispute || !account) return;
    const message = `KOVA_ADMIN_RESOLVE:${Date.now()}:${crypto.randomUUID()}`;
    let signature: string;
    try { signature = await account.signMessage({ message }); }
    catch { showToast('Signature rejected.', 'error'); return; }
    const deal = selectedDispute.deals;
    if (deal.blockchain_deal_id) {
      const contract = getContract({ client, address: SAFETRADE_CONTRACT_ADDRESS, chain: celo, abi: SAFETRADE_ABI });
      const winner = status === 'Released' ? deal.vendor_wallet : deal.buyer_wallet;
      const transaction = prepareContractCall({ contract, method: 'resolveDispute', params: [BigInt(deal.blockchain_deal_id), winner] });
      try { await sendTransaction(transaction); } catch { showToast('On-chain transaction failed.', 'error'); return; }
    }
    const winnerId = status === 'Released' ? deal.vendor_id : selectedDispute.raised_by;
    const res = await fetch('/api/admin/resolve-dispute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-auth': JSON.stringify({ wallet: account.address, signature, message }) },
      body: JSON.stringify({ disputeId: selectedDispute.id, dealId: deal.id, status, adminNotes, winnerId }),
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Dispute resolved: ${status === 'Released' ? 'Funds released' : 'Buyer refunded'}`, 'success');
      setSelectedDispute(null);
      setAdminNotes('');
      loadAdminData();
    } else {
      showToast(`Error: ${result.error}`, 'error');
    }
  };

  if (loading || checkingRole) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center lg:pl-64">
      <Sidebar />
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  const isAuthorized = account && userRole === 'admin';

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6 lg:pl-64">
      <Sidebar />
        <div className="max-w-md text-center">
          <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
            <Shield className="text-red-600" size={28} strokeWidth={1.5} />
          </div>
          <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
          <p className="text-sm text-[#55575c] mb-6">Only authorized auditors can enter the Arbitration Center.</p>
          <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg">
            Return to Vault
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col lg:flex-row justify-between lg:items-end items-start gap-6 lg:gap-12 mb-10">
          <div>
            <div className="flex items-center gap-4 mb-4">
              <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition"><ArrowLeft size={14} strokeWidth={1.5} /> Back to Vault</Link>
              <span className="opacity-20">·</span>
              <Link href="/admin/monitoring" className="text-sm text-[#8a8c91] hover:text-[#232427] transition flex items-center gap-1.5"><Activity size={14} strokeWidth={1.5} /> Monitoring</Link>
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-semibold tracking-tight">Arbitration <span className="font-serif-accent">Center</span></h1>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full lg:w-auto">
            <div className="bg-white border border-black/5 p-4 rounded-xl shadow-sm">
              <p className="text-xs text-[#8a8c91] mb-1">Total Volume</p>
              <p className="text-lg font-semibold">₦{allDeals?.total_volume?.toLocaleString() ?? 0}</p>
            </div>
            <div className="bg-accent/5 border border-accent/20 p-4 rounded-xl relative overflow-hidden">
              <p className="text-xs text-accent mb-1">Revenue</p>
              <p className="text-lg font-semibold text-accent">₦{allDeals?.realized_revenue?.toLocaleString() ?? 0}</p>
              <button
                onClick={() => {
                  const amount = allDeals?.realized_revenue ?? 0;
                  if (amount <= 0) return showToast("No revenue available.", "info");
                  showToast(`Payout of ₦${amount.toLocaleString()} initiated.`, "success");
                }}
                className="mt-2 w-full py-1.5 bg-accent text-white text-[9px] font-medium rounded-full"
              >
                Withdraw
              </button>
            </div>
            <div className="bg-white border border-black/5 p-4 rounded-xl shadow-sm">
              <p className="text-xs text-[#8a8c91] mb-1">Locked</p>
              <p className="text-lg font-semibold">₦{allDeals?.locked_volume?.toLocaleString() ?? 0}</p>
            </div>
            <div className="bg-red-50 border border-red-200 p-4 rounded-xl">
              <p className="text-xs text-red-600 mb-1">Open Cases</p>
              <p className="text-lg font-semibold text-red-600">{disputes.filter(d => d.status === 'Open').length}</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Dispute List */}
          <div className="lg:col-span-3 space-y-3">
            {disputes.length === 0 ? (
              <div className="bg-white rounded-2xl border border-black/5 p-16 text-center shadow-sm">
                <CheckCircle size={32} className="mx-auto mb-4 text-green-600" strokeWidth={1.5} />
                <p className="text-sm text-[#55575c]">No active disputes. The vault is clean.</p>
              </div>
            ) : (
              disputes.map((dispute) => (
                <motion.div
                  key={dispute.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  onClick={() => setSelectedDispute(dispute)}
                  className={`card bg-white rounded-xl p-5 cursor-pointer border border-black/5 ${selectedDispute?.id === dispute.id ? 'ring-2 ring-accent/20' : ''}`}
                >
                  <div className="flex items-center gap-4">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${dispute.status === 'Open' ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                      {dispute.status === 'Open' ? <AlertCircle size={18} strokeWidth={1.5} /> : <CheckCircle size={18} strokeWidth={1.5} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{dispute.deals.item_name}</p>
                      <p className="text-xs text-[#8a8c91] mt-0.5">Case {dispute.id.slice(0, 8)}</p>
                    </div>
                    <p className="text-sm font-semibold">₦{dispute.deals.price_naira?.toLocaleString()}</p>
                  </div>
                </motion.div>
              ))
            )}
          </div>

          {/* Resolution Panel */}
          <div className="lg:col-span-2">
            <div className="lg:sticky lg:top-24">
              <AnimatePresence mode="wait">
                {!selectedDispute ? (
                  <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="bg-white rounded-2xl border border-black/5 p-10 text-center shadow-sm">
                    <Scale size={32} className="mx-auto mb-3 text-[#8a8c91]" strokeWidth={1.5} />
                    <p className="text-sm text-[#8a8c91]">Select a case to begin arbitration</p>
                  </motion.div>
                ) : (
                  <motion.div key="details" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
                    className="bg-white rounded-2xl border border-black/5 p-6 shadow-sm space-y-6">
                    <div>
                      <h2 className="text-base font-semibold mb-4">Case Details</h2>
                      <div className="space-y-4">
                        {/* Deal summary strip */}
                        <div className="rounded-xl border border-black/5 bg-[#F4F5F5] p-4 space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="text-sm font-semibold truncate">{selectedDispute.deals.item_name}</p>
                            <p className="text-sm font-bold text-accent shrink-0 ml-3">₦{selectedDispute.deals.price_naira?.toLocaleString()}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-black/5 px-2 py-0.5 text-[10px] font-medium text-[#55575c]">
                              <Scale size={10} strokeWidth={1.5} /> {selectedDispute.deals.safe_link_id.slice(0, 12)}…
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-black/5 px-2 py-0.5 text-[10px] font-medium text-[#55575c]">
                              Buyer {selectedDispute.deals.buyer_wallet.slice(0, 6)}…{selectedDispute.deals.buyer_wallet.slice(-4)}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-black/5 px-2 py-0.5 text-[10px] font-medium text-[#55575c]">
                              Vendor {selectedDispute.deals.vendor_wallet.slice(0, 6)}…{selectedDispute.deals.vendor_wallet.slice(-4)}
                            </span>
                          </div>
                          {selectedDispute.deals.evidence_url && (
                            <EvidenceViewer url={selectedDispute.deals.evidence_url} />
                          )}
                        </div>
                        <div>
                          <p className="text-xs text-[#8a8c91] mb-1.5">Buyer Evidence</p>
                          <p className="text-sm leading-relaxed border-l-2 border-red-300 pl-3 py-1 text-[#55575c] italic">{selectedDispute.evidence_notes}</p>
                        </div>
                        <div>
                          <p className="text-xs text-[#8a8c91] mb-1.5">Vendor</p>
                          <p className="text-sm font-medium">{selectedDispute.deals.profiles?.full_name || "Unknown"}</p>
                        </div>
                      </div>
                    </div>

                    {selectedDispute.status === 'Open' ? (
                      <div className="space-y-5">
                        {/* AI Arbitrator */}
                        <div className="border border-accent/20 bg-accent/5 rounded-xl p-5 space-y-4">
                          <div className="flex items-center gap-2">
                            <Bot size={14} className="text-accent" strokeWidth={1.5} />
                            <p className="text-xs font-medium text-accent">AI Arbitrator</p>
                          </div>
                          {!aiState.result ? (
                            <button onClick={handleAIArbitrate} disabled={aiState.loading}
                              className="w-full bg-accent text-white py-3 text-xs font-medium rounded-full hover:bg-accent-dark transition flex items-center justify-center gap-2 disabled:opacity-50">
                              {aiState.loading ? <><Zap size={14} className="animate-pulse" /> Analyzing...</> : <><Bot size={14} strokeWidth={1.5} /> Invoke AI</>}
                            </button>
                          ) : (
                            <div className="space-y-3">
                              <div className={`flex items-center justify-between px-3 py-2 rounded-lg border ${aiState.result.status === 'AUTONOMOUSLY_RESOLVED'
                                  ? 'border-green-200 bg-green-50' : 'border-yellow-200 bg-yellow-50'
                                }`}>
                                <div className="flex items-center gap-2">
                                  {aiState.result.status === 'AUTONOMOUSLY_RESOLVED'
                                    ? <CheckCircle size={14} className="text-green-600" strokeWidth={1.5} />
                                    : <AlertTriangle size={14} className="text-yellow-600" strokeWidth={1.5} />}
                                  <span className={`text-[10px] font-medium ${aiState.result.status === 'AUTONOMOUSLY_RESOLVED' ? 'text-green-700' : 'text-yellow-700'
                                    }`}>
                                    {aiState.result.status === 'AUTONOMOUSLY_RESOLVED' ? 'Resolved on-chain' : 'Escalated to human'}
                                  </span>
                                </div>
                                <span className="text-xs font-semibold">{(aiState.result.analysis.confidence * 100).toFixed(0)}%</span>
                              </div>
                              <div className="px-3 py-2 bg-white/50 rounded-lg">
                                <p className="text-[9px] text-[#8a8c91] mb-0.5">Verdict</p>
                                <p className="text-xs font-medium text-accent">{aiState.result.analysis.verdict.replace(/_/g, ' ')}</p>
                              </div>
                              <p className="text-xs text-[#55575c] italic border-l-2 border-accent/30 pl-3">
                                {aiState.result.analysis.justification}
                              </p>
                              {aiState.result.txHash && (
                                <a href={`https://explorer.celo.org/tx/${aiState.result.txHash}`} target="_blank" rel="noopener noreferrer"
                                  className="flex items-center gap-1.5 text-[10px] text-accent hover:underline">
                                  <ExternalLink size={10} strokeWidth={1.5} /> View on Celo Explorer
                                </a>
                              )}
                              <button onClick={() => setAiState({ loading: false, result: null })}
                                className="text-[10px] text-[#8a8c91] hover:text-[#232427] transition uppercase">
                                Re-run
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Manual Override */}
                        <div>
                          <label className="text-xs text-[#8a8c91] font-medium block mb-1.5">Notes</label>
                          <textarea value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)}
                            className="w-full bg-[#F4F5F5] border border-black/10 p-3 text-sm rounded-xl outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 min-h-[80px] resize-none"
                            placeholder="State your findings..." />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <button onClick={() => { resolveDispute("Refunded"); WhatsAppService.sendUpdate('disputed', { itemName: selectedDispute.deals.item_name, amount: selectedDispute.deals.price_naira, id: selectedDispute.deals.safe_link_id }); }}
                            className="border border-red-200 text-red-600 py-3 text-xs font-medium rounded-full hover:bg-red-50 transition flex items-center justify-center gap-1.5">
                            <XCircle size={14} strokeWidth={1.5} /> Refund
                          </button>
                          <button onClick={() => { resolveDispute("Released"); WhatsAppService.sendUpdate('released', { itemName: selectedDispute.deals.item_name, amount: selectedDispute.deals.price_naira, id: selectedDispute.deals.safe_link_id }); }}
                            className="border border-green-200 text-green-600 py-3 text-xs font-medium rounded-full hover:bg-green-50 transition flex items-center justify-center gap-1.5">
                            <CheckCircle size={14} strokeWidth={1.5} /> Release
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-green-50 border border-green-200 p-6 text-center rounded-xl">
                        <p className="text-xs font-medium text-green-700 mb-1">CASE RESOLVED</p>
                        <p className="text-sm text-[#55575c] italic">&ldquo;{selectedDispute.admin_notes}&rdquo;</p>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
