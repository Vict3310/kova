"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, Lock } from "lucide-react";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#ECEDEE] py-16 px-4">
      <div className="max-w-4xl mx-auto bg-white border border-black/5 rounded-2xl p-8 sm:p-12 shadow-md">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-8">
          <ArrowLeft size={14} strokeWidth={1.5} /> Return Home
        </Link>

        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-10">
          Privacy <span className="font-serif-accent">Policy</span>
        </h1>

        <div className="space-y-10 text-sm leading-relaxed text-[#55575c]">
          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">1. Data Philosophy</h2>
            <p>Privacy is a human right. SafeTrade is designed to collect the minimum amount of data required to facilitate secure trade. Most transaction data exists publicly on the Celo blockchain, where it is pseudonymized by your wallet address.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">2. Collected Information</h2>
            <p>We store your wallet address, provided phone number (for WhatsApp notifications), and business name in our secure Supabase instance. We do not track your IP address, geolocation, or browser fingerprinting beyond what is necessary for security and performance.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">3. Third-Party Services</h2>
            <p>We utilize Thirdweb for blockchain interaction and Supabase for database management. These services have their own privacy protocols. We do not sell your data to third parties; our revenue is strictly derived from the protocol service fee.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-[#232427] mb-3">4. Your Rights</h2>
            <p>You can request to wipe your profile data at any time via the Settings panel. Please note that blockchain transaction history is immutable and cannot be deleted from the Celo network.</p>
          </section>
        </div>

        <div className="mt-16 pt-8 border-t border-black/5 flex items-center justify-between">
          <p className="text-[10px] text-[#8a8c91] font-medium tracking-widest uppercase">Safe-Data Standard Active</p>
          <Lock size={16} className="text-[#8a8c91]" strokeWidth={1.5} />
        </div>
      </div>
    </div>
  );
}
