"use client";

import React, { useEffect, useState, use } from "react";
import { Shield, CheckCircle, Printer, Download, ArrowLeft } from "lucide-react";
import Link from "next/link";
import Sidebar from "@/components/Sidebar";

interface ReceiptDeal {
  item_name: string;
  safe_link_id: string;
  price_naira: number;
  price_celo: number;
  created_at: string;
  service_fee: number;
  payout_naira: number;
  vendor_wallet: string;
  buyer_wallet: string;
  status: string;
}

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
   const { id } = use(params);
   const [deal, setDeal] = useState<ReceiptDeal | null>(null);
   const [loading, setLoading] = useState(true);

   useEffect(() => {
      const fetchDeal = async () => {
         try {
            const res = await fetch(`/api/deals/${encodeURIComponent(id)}`);
            const data = await res.json();
            if (res.ok && data.deal) setDeal(data.deal);
         } catch {
            // deal stays null → "Receipt Not Available" state
         }
         setLoading(false);
      };
      fetchDeal();
   }, [id]);

   if (loading) return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center">
         <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
      </div>
   );

   if (!deal || deal.status !== 'Released') {
      return (
         <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6">
            <div className="max-w-md text-center">
               <div className="w-16 h-16 rounded-2xl bg-[#F4F5F5] flex items-center justify-center mx-auto mb-5">
                  <Shield className="text-[#8a8c91]" size={28} strokeWidth={1.5} />
               </div>
               <h2 className="text-xl font-semibold mb-2">Receipt Not Available</h2>
               <p className="text-sm text-[#55575c] mb-6">Receipts are only generated for completed transactions.</p>
               <Link href="/" className="text-sm text-accent font-medium hover:underline">← Back to Home</Link>
            </div>
         </div>
      );
   }

   return (
      <div className="min-h-screen bg-[#ECEDEE]">
         <Sidebar />
         <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
            <div className="max-w-2xl mx-auto">
            <Link href={`/deal/${id}`} className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] mb-8 transition">
               <ArrowLeft size={14} strokeWidth={1.5} /> Back to deal
            </Link>

            <div className="bg-white rounded-2xl border border-black/5 p-8 sm:p-12 shadow-md">
               {/* Header */}
               <div className="flex justify-between items-start mb-10 pb-8 border-b border-black/5">
                  <div>
                     <h1 className="text-xl font-semibold tracking-tight">
                        Safe<span className="text-accent">Trade</span>
                     </h1>
                     <p className="text-xs text-[#8a8c91] mt-1">Proof of Transaction</p>
                  </div>
                  <div className="text-right">
                     <CheckCircle size={28} className="text-green-600 ml-auto mb-2" strokeWidth={1.5} />
                     <span className="badge badge-released text-xs">Secured</span>
                  </div>
               </div>

               {/* Details */}
               <div className="space-y-8 mb-10">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                     <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-1.5">Item</p>
                        <p className="text-base font-semibold">{deal.item_name}</p>
                     </div>
                     <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-1.5">Deal ID</p>
                        <p className="text-sm font-mono text-[#55575c]">{deal.safe_link_id}</p>
                     </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                     <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-1.5">Amount Paid</p>
                        <p className="text-2xl font-semibold tracking-tight">₦{deal.price_naira?.toLocaleString()}</p>
                        <p className="text-xs text-[#8a8c91] mt-1">~{deal.price_celo?.toFixed(4)} CELO</p>
                     </div>
                     <div>
                        <p className="text-xs text-[#8a8c91] font-medium mb-1.5">Date</p>
                        <p className="text-sm font-medium">{new Date(deal.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</p>
                     </div>
                  </div>
               </div>

               {/* Breakdown */}
               <div className="bg-[#F4F5F5] rounded-xl p-5 mb-10 space-y-3">
                  <div className="flex justify-between text-sm">
                     <span className="text-[#55575c]">Service Fee</span>
                     <span className="font-medium">₦{deal.service_fee?.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                     <span className="text-[#55575c]">Net Payout</span>
                     <span className="font-medium">₦{deal.payout_naira?.toLocaleString()}</span>
                  </div>
               </div>

               {/* Wallets */}
               <div className="space-y-2 text-xs text-[#8a8c91] font-mono mb-10">
                  <p>Vendor: {deal.vendor_wallet}</p>
                  {deal.buyer_wallet && <p>Buyer: {deal.buyer_wallet}</p>}
               </div>

               {/* Actions */}
               <div className="no-print flex items-center gap-4 border-t border-black/5 pt-6">
                  <button onClick={() => window.print()}
                     className="inline-flex items-center gap-2 text-sm text-[#55575c] hover:text-[#232427] transition pressable">
                     <Printer size={14} strokeWidth={1.5} /> Print / Save as PDF
                  </button>
                  <button onClick={() => window.print()}
                     className="inline-flex items-center gap-2 text-sm text-[#55575c] hover:text-[#232427] transition pressable">
                     <Download size={14} strokeWidth={1.5} /> Download PDF
                  </button>
               </div>
            </div>

            <p className="text-center text-[11px] text-[#8a8c91] mt-6 no-print">
               Tip: choose &quot;Save as PDF&quot; in the print dialog for a clean, shareable receipt file.
            </p>
         </div>
         </div>
      </div>
   );
}
