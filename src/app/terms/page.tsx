"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#ECEDEE] py-16 px-4">
      <div className="max-w-4xl mx-auto bg-white border border-black/5 rounded-2xl p-8 sm:p-12 shadow-md">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-8">
          <ArrowLeft size={14} strokeWidth={1.5} /> Return Home
        </Link>

        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-10">
          Terms of <span className="font-serif-accent">Service</span>
        </h1>

        <div className="space-y-10 text-sm leading-relaxed text-[#55575c]">
          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">1. The Protocol</h2>
            <p>SafeTrade is a decentralized escrow protocol. By using this platform, you acknowledge that we do not hold funds directly; all assets are secured within the SafeVault smart contract on the Celo blockchain. We provide the interface and arbitration services to facilitate high-trust trade.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">2. Service Fees</h2>
            <p>A service fee is applied to every successful transaction. This fee supports the protocol maintenance and arbitration infrastructure. Fees are non-refundable once a transaction has been successfully released or resolved via arbitration.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">3. Arbitration</h2>
            <p>In the event of a dispute, SafeTrade auditors will review provided evidence. By entering into a deal, both buyer and vendor agree to abide by the final verdict rendered by our arbitration system. Our decision is final and binding within the context of the protocol.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">4. Liability</h2>
            <p>SafeTrade is provided &quot;as is&quot;. We are not responsible for blockchain network congestion, smart contract vulnerabilities beyond our control, or external marketplace interactions. Users are responsible for verifying their counterparty&apos;s identity and reputation.</p>
          </section>
        </div>

        <div className="mt-16 pt-8 border-t border-black/5 flex items-center justify-between">
          <p className="text-[10px] text-[#8a8c91] font-medium tracking-widest uppercase">Last Updated: May 2026</p>
          <Shield size={16} className="text-[#8a8c91]" strokeWidth={1.5} />
        </div>
      </div>
    </div>
  );
}
