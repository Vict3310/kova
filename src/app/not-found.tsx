"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, User, CheckCircle2, RotateCcw, ArrowLeft } from "lucide-react";

type DemoPhase = "pending" | "funded" | "released";

export default function NotFound() {
  const [phase, setPhase] = useState<DemoPhase>("pending");
  const [coinPos, setCoinPos] = useState(0);

  useEffect(() => {
    const seq = () => {
      setCoinPos(50); setPhase("funded");
      setTimeout(() => { setCoinPos(100); setPhase("released"); }, 2200);
      setTimeout(() => { setCoinPos(0); setPhase("pending"); }, 4400);
    };
    const first = setTimeout(seq, 800);
    const iv = setInterval(seq, 6800);
    return () => { clearTimeout(first); clearInterval(iv); };
  }, []);

  const pill = {
    pending: { text: "Looking for it…", cls: "bg-[#F4F5F5] text-[#55575c] border-black/10" },
    funded: { text: "Secured in the vault", cls: "bg-green-50 text-green-700 border-green-200" },
    released: { text: "Released — you found it?", cls: "bg-green-50 text-green-700 border-green-200" },
  }[phase];

  return (
    <main className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6">
      <div className="w-full max-w-md text-center">
        <div className="relative rounded-[28px] bg-white/90 border border-white/80 backdrop-blur p-8 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_30px_60px_-24px_rgba(35,36,39,0.35)]">
          <div className="flex items-center justify-between gap-3 mb-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8a8c91]">KOVA escrow</p>
            <span className={`rounded-full border px-3 py-1 text-xs font-medium ${pill.cls}`}>{pill.text}</span>
          </div>

          <h1 className="text-6xl font-semibold tracking-tight text-[#232427]">
            4<span className="font-serif-accent">0</span>4
          </h1>
          <p className="mt-3 text-sm text-[#55575c]">
            This page isn&apos;t in escrow — it doesn&apos;t exist. Even the vault can&apos;t find it.
          </p>

          {/* Mini demo stage */}
          <div className="relative h-24 mt-8">
            <div className="absolute left-[6%] right-[6%] top-1/2 h-px bg-gradient-to-r from-black/10 via-black/20 to-black/10" />
            {[0, 50, 100].map((pos) => (
              <div key={pos} className="absolute -translate-x-1/2" style={{ left: `${pos}%`, top: "50%" }}>
                <div className={`h-9 w-9 rounded-full border flex items-center justify-center shadow-sm ${
                  pos === 50 ? "bg-accent text-white border-accent" : "bg-white text-[#55575c] border-black/10"
                }`}>
                  {pos === 50 ? <Lock className="h-4 w-4" strokeWidth={1.5} /> : pos === 0 ? <User className="h-4 w-4" strokeWidth={1.5} /> : <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />}
                </div>
              </div>
            ))}
            <div className="absolute top-1/2 transition-all duration-700 ease-in-out"
              style={{ left: `calc(${coinPos}%)`, transform: "translate(-50%, -50%)" }}>
              <div className={`h-8 w-8 rounded-full bg-gradient-to-b from-yellow-300 to-amber-400 border border-amber-500/40 shadow-[0_6px_14px_-6px_rgba(180,120,0,0.6)] flex items-center justify-center text-xs font-bold text-amber-900`}>
                ₦
              </div>
            </div>
          </div>
          <div className="mt-4 min-h-[18px]">
            <p className="text-[11px] text-[#8a8c91]">
              {phase === "pending" && "Searching for that route…"}
              {phase === "funded" && "No funds lost — your vault is safe."}
              {phase === "released" && "Nothing released. Head back to the vault."}
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-3">
            <Link href="/"
              className="pressable inline-flex items-center justify-center gap-2 rounded-full bg-[#171719] px-7 py-3 text-sm font-medium text-white transition-all hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_14px_28px_-12px_rgba(23,23,25,0.75)]">
              <ArrowLeft size={14} strokeWidth={1.5} /> Back to Home
            </Link>
            <Link href="/dashboard"
              className="pressable inline-flex items-center justify-center gap-2 rounded-full border border-black/10 bg-white/90 px-7 py-3 text-sm font-medium text-[#232427] transition-all hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_10px_22px_-12px_rgba(35,36,39,0.3)]">
              <RotateCcw size={14} strokeWidth={1.5} /> Go to Vault
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}