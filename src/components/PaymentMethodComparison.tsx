"use client";

import { useEffect, useState } from "react";
import { CreditCard, Zap, Shield, HelpCircle, Loader2 } from "lucide-react";

interface ComparisonData {
  baseAmountNaira: number;
  escrowFeeNaira: number;
  celoRate: number;
  paystack: {
    gatewayFeeNaira: number;
    totalNaira: number;
    estimatedTime: string;
  };
  crypto: {
    networkFeeNaira: number;
    networkFeeCelo: number;
    totalNaira: number;
    totalCelo: number;
    estimatedTime: string;
  };
}

export function PaymentMethodComparison({ amountNaira }: { amountNaira: number }) {
  const [data, setData] = useState<ComparisonData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!amountNaira || amountNaira <= 0) return;
    
    setLoading(true);
    fetch(`/api/prices/convert?amountNaira=${amountNaira}`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch rates");
        return res.json();
      })
      .then((data) => {
        setData(data);
      })
      .catch((err) => {
        setError(err.message);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [amountNaira]);

  const formatNaira = (amount: number) =>
    new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      minimumFractionDigits: 2,
    }).format(amount);

  if (loading) {
    return (
      <div className="bg-[#F4F5F5] rounded-xl p-6 flex flex-col items-center justify-center gap-3 animate-pulse border border-black/5">
        <Loader2 className="w-5 h-5 text-[#8a8c91] animate-spin" />
        <p className="text-xs text-[#8a8c91] font-medium tracking-wide uppercase">Calculating live rates...</p>
      </div>
    );
  }

  if (error || !data) {
    return null; // Fail silently to not disrupt the main deal flow
  }

  const { paystack, crypto } = data;

  return (
    <div className="bg-white rounded-2xl border border-black/10 overflow-hidden shadow-sm mb-6">
      <div className="px-5 py-4 border-b border-black/10 bg-[#FAFAFA] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-accent" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#232427]">Payment Comparison</h3>
        </div>
        <div className="group relative">
          <HelpCircle className="w-4 h-4 text-[#8a8c91] hover:text-[#232427] cursor-pointer transition-colors" />
          <div className="absolute right-0 bottom-full mb-2 w-48 p-2 bg-[#232427] text-white text-[10px] rounded-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all pointer-events-none">
            Compare total costs including gateway and network fees.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-black/10">
        {/* Paystack Option */}
        <div className="p-5 min-w-0">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-6 h-6 rounded-md bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
              <CreditCard size={12} strokeWidth={2} />
            </div>
            <span className="text-sm font-semibold text-[#232427]">Bank Transfer</span>
          </div>

          <div className="space-y-2 mb-5">
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-[#8a8c91]">Item Price</span>
              <span className="font-medium text-[#232427] text-right break-words">{formatNaira(data.baseAmountNaira)}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-[#8a8c91]">SafeTrade Escrow (1.5% — seller pays)</span>
              <span className="font-medium text-[#232427] text-right">− {formatNaira(data.escrowFeeNaira)}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs text-red-500/80">
              <span className="flex items-center gap-1">Gateway Fee <HelpCircle size={10} /></span>
              <span className="font-medium text-right">{formatNaira(paystack.gatewayFeeNaira)}</span>
            </div>
          </div>

          <div className="pt-3 border-t border-black/5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase font-bold tracking-wider text-[#8a8c91] mb-0.5">Total Cost</p>
              <p className="text-lg font-bold text-[#232427] break-words">{formatNaira(paystack.totalNaira)}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase font-bold tracking-wider text-[#8a8c91] mb-0.5">Speed</p>
              <p className="text-xs font-medium text-[#232427]">{paystack.estimatedTime}</p>
            </div>
          </div>
        </div>

        {/* Crypto Option */}
        <div className="p-5 min-w-0 bg-[#FAFAFA]/50 relative overflow-hidden">
          {/* Highlight Badge */}
          <div className="absolute top-4 right-4">
            <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-widest bg-green-100 text-green-700 px-2 py-1 rounded-full">
              <Zap size={10} fill="currentColor" /> Lowest Fees
            </span>
          </div>

          <div className="flex items-center gap-2 mb-4">
            <div className="w-6 h-6 rounded-md bg-accent/10 flex items-center justify-center text-accent shrink-0">
              <Zap size={12} strokeWidth={2} />
            </div>
            <span className="text-sm font-semibold text-[#232427]">Celo On-Chain</span>
          </div>

          <div className="space-y-2 mb-5">
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-[#8a8c91]">Item Price</span>
              <span className="font-medium text-[#232427] text-right break-words">{formatNaira(data.baseAmountNaira)}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-[#8a8c91]">SafeTrade Escrow (1.5% — seller pays)</span>
              <span className="font-medium text-[#232427] text-right">− {formatNaira(data.escrowFeeNaira)}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs text-green-600/80">
              <span className="flex items-center gap-1">Network Fee <HelpCircle size={10} /></span>
              <span className="font-medium text-right">~ {formatNaira(crypto.networkFeeNaira)}</span>
            </div>
          </div>

          <div className="pt-3 border-t border-black/5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase font-bold tracking-wider text-[#8a8c91] mb-0.5">Total Cost</p>
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
                <p className="text-lg font-bold text-accent">{crypto.totalCelo.toFixed(2)} CELO</p>
                <span className="text-[10px] font-medium text-[#8a8c91]">({formatNaira(crypto.totalNaira)})</span>
              </div>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase font-bold tracking-wider text-[#8a8c91] mb-0.5">Speed</p>
              <p className="text-xs font-medium text-[#232427]">{crypto.estimatedTime}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
