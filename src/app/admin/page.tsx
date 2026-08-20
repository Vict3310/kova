"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldAlert, CheckCircle, XCircle, ExternalLink, Scale, Activity } from "lucide-react";
import { ConnectButton, useActiveAccount } from 'thirdweb/react';
import { inAppWallet, createWallet } from "thirdweb/wallets";
import { prepareContractCall } from "thirdweb";
import { SAFETRADE_CONTRACT_ADDRESS, SAFETRADE_ABI } from "@/lib/contracts";
import { useToast } from "@/components/Toast";
import { useCallback } from "react";
import Link from "next/link";
import { useReadContract, useSendTransaction } from "thirdweb/react";
import { getContract, toEther } from "thirdweb";
import { client } from "@/lib/thirdweb";
import { celo } from "thirdweb/chains";
import Sidebar from "@/components/Sidebar";
import { useAdminShortcuts } from "@/lib/useAdminShortcuts";
import EvidenceViewer from "@/components/EvidenceViewer";

const wallets = [
  createWallet("com.opera"),
  inAppWallet({ auth: { options: ["email", "phone", "google"] } }),
];

interface Deal {
  id: string | number;
  safe_link_id: string;
  item_name: string;
  price_celo: number;
  price_naira: number;
  status: string;
  buyer_wallet?: string;
  vendor_wallet?: string;
  blockchain_deal_id?: string | number;
  evidence_url?: string;
  dispute_id?: string;
}

export default function AdminDashboard() {
  const { showToast } = useToast();
  const [disputedDeals, setDisputedDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Deal[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedDeal, setSelectedDeal] = useState<Deal | null>(null);
  const account = useActiveAccount();

  const fetchUserRole = useCallback(async () => {
    if (!account?.address) { setCheckingRole(false); return; }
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
  }, [account]);

  const contract = getContract({ client, address: SAFETRADE_CONTRACT_ADDRESS, chain: celo, abi: SAFETRADE_ABI });

  const { data: accumulatedFees, isLoading: loadingFees } = useReadContract({
    contract, method: "accumulatedFees", params: [],
  });

  const { mutate: sendTransaction, isPending: isTxPending } = useSendTransaction();

  const fetchDisputes = useCallback(async (query: string = "") => {
    setLoading(true);
    try {
      const nonce = crypto.randomUUID();
      const timestamp = Date.now();
      const message = `KOVA_ADMIN_DISPUTES:${timestamp}:${nonce}`;
      const signature = await account!.signMessage({ message });
      const res = await fetch(`/api/admin/disputes?q=${encodeURIComponent(query)}`, {
        method: "GET",
        headers: {
          "x-agent-auth": JSON.stringify({ wallet: account!.address, signature, message }),
        },
      });
      if (res.ok) {
        const json = await res.json();
        setDisputedDeals(json.deals ?? []);
      }
    } catch {
      // leave previous list intact
    }
    setLoading(false);
  }, [account]);

  const handleSearch = async (query: string) => {
    setSearchQuery(query);
    if (query.length < 3) { setSearchResults([]); return; }
    setIsSearching(true);
    try {
      const nonce = crypto.randomUUID();
      const timestamp = Date.now();
      const message = `KOVA_ADMIN_DISPUTES:${timestamp}:${nonce}`;
      const signature = await account!.signMessage({ message });
      const res = await fetch(`/api/admin/disputes?q=${encodeURIComponent(query)}`, {
        method: "GET",
        headers: {
          "x-agent-auth": JSON.stringify({ wallet: account!.address, signature, message }),
        },
      });
      if (res.ok) {
        const json = await res.json();
        setSearchResults(json.deals ?? []);
      }
    } catch {
      setSearchResults([]);
    }
    setIsSearching(false);
  };

  useEffect(() => {
    if (!account?.address) { setCheckingRole(false); return; }
    fetchUserRole();
    fetchDisputes();
    // Poll instead of realtime — anon RLS blocks channels.
    const poller = setInterval(() => fetchDisputes(), 30000);
    return () => clearInterval(poller);
  }, [account?.address, fetchUserRole, fetchDisputes]);

  useAdminShortcuts(fetchDisputes, userRole === 'admin');

  const handleResolve = async (winner: 'Buyer' | 'Vendor', blockchainId: string | number | null) => {
    if (!selectedDeal || !account) return;
    const winnerAddress = winner === 'Buyer' ? selectedDeal.buyer_wallet : selectedDeal.vendor_wallet;
    if (!winnerAddress) { showToast("No wallet address found.", "error"); return; }
    try {
      if (blockchainId) {
        const transaction = prepareContractCall({ contract, method: "resolveDispute", params: [BigInt(blockchainId), winnerAddress] });
        sendTransaction(transaction);
      } else {
        const nonce = crypto.randomUUID();
        const timestamp = Date.now();
        const message = `KOVA_ADMIN_RESOLVE:${timestamp}:${nonce}`;
        const signature = await account.signMessage({ message });
        const res = await fetch('/api/admin/resolve-dispute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-agent-auth': JSON.stringify({ wallet: account.address, signature, message }) },
          body: JSON.stringify({
            dealId: selectedDeal.id,
            disputeId: selectedDeal.dispute_id ?? null,
            status: winner === 'Buyer' ? 'Refunded' : 'Released',
            adminNotes: `Resolved in favour of ${winner} via arbitration center`,
            winnerId: winnerAddress,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to resolve dispute');
        }
        showToast(`Resolved in favour of ${winner}.`, "success");
        setSelectedDeal(null);
        fetchDisputes();
      }
    } catch (err: unknown) {
      showToast(`Error: ${err instanceof Error ? err.message : 'Unknown'}`, "error");
    }
  };

  const handleWithdrawFees = async () => {
    try {
      const transaction = prepareContractCall({ contract, method: "withdrawFees", params: [] });
      sendTransaction(transaction);
    } catch (err: unknown) {
      showToast(`Error: ${err instanceof Error ? err.message : 'Unknown'}`, "error");
    }
  };

  if (!account) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6 lg:pl-64">
      <Sidebar />
      <div className="max-w-md text-center">
        <div className="w-16 h-16 rounded-2xl bg-[#F4F5F5] flex items-center justify-center mx-auto mb-5">
          <ShieldAlert className="text-[#8a8c91]" size={28} strokeWidth={1.5} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Admin Access</h2>
        <p className="text-sm text-[#55575c] mb-6">Connect your auditor wallet to enter the Arbitration Center.</p>
        <div className="flex justify-center">
          <ConnectButton client={client} wallets={wallets} />
        </div>
      </div>
    </div>
  );

  if (loading || checkingRole) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center lg:pl-64">
      <Sidebar />
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  if (userRole !== 'admin') return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6 lg:pl-64">
      <Sidebar />
      <div className="max-w-md text-center">
        <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
          <ShieldAlert className="text-red-600" size={28} strokeWidth={1.5} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
        <p className="text-sm text-[#55575c] mb-6">Only authorized auditors can enter.</p>
        <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg">
          Back to Vault
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-end gap-6 mb-10">
          <div>
            <div className="flex items-center gap-2 bg-red-100 border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 w-fit mb-4">
              <ShieldAlert size={12} strokeWidth={1.5} /> Arbitration Center
            </div>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">Trust is <span className="text-accent">the Command</span></h1>
            <div className="flex items-center gap-4 mt-3">
              <Link href="/admin/disputes" className="text-sm text-[#55575c] hover:text-[#232427] transition flex items-center gap-1.5"><Scale size={14} strokeWidth={1.5} /> Disputes</Link>
              <span className="opacity-20">·</span>
              <Link href="/admin/monitoring" className="text-sm text-[#55575c] hover:text-[#232427] transition flex items-center gap-1.5"><Activity size={14} strokeWidth={1.5} /> Monitoring</Link>
              <span className="opacity-20">·</span>
              <Link href="/admin/analytics" className="text-sm text-[#55575c] hover:text-[#232427] transition flex items-center gap-1.5"><Activity size={14} strokeWidth={1.5} /> Analytics</Link>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-8">
            <div>
              <p className="text-xs text-[#8a8c91] mb-1">Protocol Revenue</p>
              <div className="flex items-center gap-3">
                <p className="text-2xl font-semibold text-accent">
                  {loadingFees ? "..." : toEther(accumulatedFees || 0n)} <span className="text-xs text-[#8a8c91]">CELO</span>
                </p>
                <button onClick={handleWithdrawFees} disabled={!accumulatedFees || accumulatedFees === 0n || isTxPending}
                  className="bg-accent text-white px-4 py-2 text-xs font-medium rounded-full hover:bg-accent-dark transition disabled:opacity-50">
                  {isTxPending ? "..." : "Withdraw"}
                </button>
              </div>
            </div>
            <div>
              <p className="text-xs text-[#8a8c91] mb-1">Disputes</p>
              <p className="text-2xl font-semibold">{disputedDeals.length}</p>
            </div>
          </div>
        </div>

        {/* Search */}
        <div className="mb-10 relative">
          <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-[#8a8c91]">
            <ShieldAlert size={18} strokeWidth={1.5} />
          </div>
          <input type="text" value={searchQuery} onChange={(e) => handleSearch(e.target.value)}
            placeholder="Search by deal ID or wallet address..."
            className="w-full bg-white border border-black/10 py-3.5 pl-12 pr-8 text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 rounded-xl" />
          {isSearching && <div className="absolute right-4 top-1/2 -translate-y-1/2"><div className="animate-spin h-4 w-4 border-2 border-black/10 border-t-accent rounded-full" /></div>}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Deals list */}
          <div className="lg:col-span-3 space-y-3">
            {searchQuery.length >= 3 && searchResults.length > 0 && (
              <div className="mb-4">
                <h3 className="text-xs text-[#8a8c91] font-medium mb-3">Search Results ({searchResults.length})</h3>
                {searchResults.map((deal) => (
                  <div key={deal.id}
                    className={`card bg-white rounded-xl p-4 border border-black/5 cursor-pointer ${selectedDeal?.id === deal.id ? 'ring-2 ring-accent/20' : ''}`}
                    onClick={() => setSelectedDeal(deal)}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${deal.status === 'Disputed' ? 'bg-red-100 text-red-600' : 'bg-[#F4F5F5]'}`}>
                          <ExternalLink size={14} strokeWidth={1.5} />
                        </div>
                        <div>
                          <p className="text-sm font-medium">{deal.item_name}</p>
                          <p className="text-xs text-[#8a8c91]">{deal.safe_link_id}</p>
                        </div>
                      </div>
                      <span className={`badge ${deal.status === 'Funded' ? 'badge-in-escrow' : deal.status === 'Disputed' ? 'badge-disputed' : 'badge-completed'}`}>
                        {deal.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Disputes table */}
            <div className="bg-white rounded-2xl border border-black/5 overflow-hidden shadow-md">
              <div className="grid grid-cols-12 px-5 py-3 bg-[#F4F5F5] text-[10px] font-medium text-[#8a8c91] uppercase tracking-widest">
                <div className="col-span-6">Deal</div>
                <div className="col-span-3 text-center">Amount</div>
                <div className="col-span-3 text-right">Action</div>
              </div>
              {loading ? (
                <div className="p-12 text-center text-sm text-[#8a8c91]">Scanning...</div>
              ) : disputedDeals.length === 0 ? (
                <div className="p-12 text-center text-sm text-[#8a8c91]">No active disputes</div>
              ) : (
                disputedDeals.map((deal) => (
                  <div key={deal.id}
                    className={`grid grid-cols-12 px-5 py-4 border-t border-black/5 cursor-pointer hover:bg-[#F4F5F5] transition ${selectedDeal?.id === deal.id ? 'bg-[#F4F5F5]' : ''}`}
                    onClick={() => setSelectedDeal(deal)}>
                    <div className="col-span-6 flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-red-100 flex items-center justify-center text-red-600">
                        <Scale size={14} strokeWidth={1.5} />
                      </div>
                      <div>
                        <p className="text-sm font-medium">{deal.item_name}</p>
                        <p className="text-xs text-[#8a8c91]">{deal.safe_link_id}</p>
                      </div>
                    </div>
                    <div className="col-span-3 text-center text-sm font-medium">{deal.price_celo} CELO</div>
                    <div className="col-span-3 text-right">
                      <button className="text-xs text-accent font-medium hover:underline">Review</button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Case review */}
          <div className="lg:col-span-2">
            <div className="sticky top-24">
              <AnimatePresence mode="wait">
                {selectedDeal ? (
                  <motion.div key="details" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
                    className="bg-white rounded-2xl border border-red-200 p-6 shadow-md">
                    <h2 className="text-base font-semibold mb-5 flex items-center gap-2">
                      <ShieldAlert size={16} className="text-red-600" strokeWidth={1.5} /> Case Review
                    </h2>
                    <div className="space-y-4 mb-6">
                      <div>
                        <p className="text-xs text-[#8a8c91] mb-1">Item</p>
                        <p className="text-sm font-semibold">{selectedDeal.item_name}</p>
                      </div>
                      <div className="flex justify-between text-sm border-t border-black/5 pt-3">
                        <span className="text-[#8a8c91]">Amount</span>
                        <span className="font-semibold">{selectedDeal.price_celo} CELO</span>
                      </div>
                    </div>
                    {selectedDeal.evidence_url && (
                      <div className="mb-6 bg-[#F4F5F5] p-4 rounded-xl">
                        <p className="text-xs text-[#8a8c91] mb-2">Evidence</p>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-mono text-[#55575c] break-all">{selectedDeal.evidence_url}</span>
                          <EvidenceViewer url={selectedDeal.evidence_url} />
                        </div>
                      </div>
                    )}
                    {!selectedDeal.blockchain_deal_id && (
                      <div className="mb-4 bg-yellow-50 border border-yellow-200 px-3 py-2 rounded-lg">
                        <p className="text-[10px] text-yellow-700 font-medium">Fiat Deal — Manual resolution required</p>
                      </div>
                    )}
                    <div className="space-y-3">
                      <button onClick={() => handleResolve('Vendor', selectedDeal.blockchain_deal_id || null)}
                        className="w-full bg-white border border-black/10 py-3 text-xs font-medium rounded-full hover:bg-[#F4F5F5] transition flex items-center justify-center gap-2">
                        <CheckCircle size={14} strokeWidth={1.5} /> Rule for Vendor
                      </button>
                      <button onClick={() => handleResolve('Buyer', selectedDeal.blockchain_deal_id || null)}
                        className="w-full bg-red-600 text-white py-3 text-xs font-medium rounded-full hover:bg-red-700 transition flex items-center justify-center gap-2">
                        <XCircle size={14} strokeWidth={1.5} /> Refund Buyer
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    className="bg-white rounded-2xl border border-black/5 p-8 text-center shadow-md">
                    <ShieldAlert size={32} className="mx-auto mb-3 text-[#8a8c91]" strokeWidth={1.5} />
                    <p className="text-xs text-[#8a8c91]">Select a case to begin resolution</p>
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
