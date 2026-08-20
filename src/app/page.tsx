"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useActiveAccount } from "thirdweb/react";
import {
  Zap, ArrowRight, Lock, Globe, CheckCircle, CheckCircle2,
  FileText, Handshake, User, XCircle, CreditCard, Landmark, RotateCcw, Sun, Moon
} from "lucide-react";

/* ── Intersection Observer hook (replaces GSAP ScrollTrigger) ── */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setVisible(true); obs.unobserve(el); } },
      { threshold: 0.15 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return { ref, visible };
}

/* ── Reveal wrapper ── */
function Reveal({ children, className = "", delay = 0 }: {
  children: React.ReactNode; className?: string; delay?: number;
}) {
  const { ref, visible } = useReveal();
  return (
    <div
      ref={ref}
      className={[
        visible ? "reveal-visible" : "",
        delay ? `transition-all duration-700` : "",
        className
      ].filter(Boolean).join(" ")}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}

/* ── Hero rise-in wrapper ── */
function RiseIn({ children, delay = 0 }: {
  children: React.ReactNode; delay?: number;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 100 + delay);
    return () => clearTimeout(t);
  }, [delay]);
  return (
    <div className={shown ? "animate" : ""} data-rise style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/* ── Interactive escrow demo (hero left panel) ── */
type DemoPhase = "pending" | "funded" | "disputed" | "refunded" | "released";

function EscrowDemo() {
  const [phase, setPhase] = useState<DemoPhase>("pending");
  const [coinPos, setCoinPos] = useState(0);
  const [touched, setTouched] = useState(false);
  const [visible, setVisible] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setVisible(true); obs.disconnect(); } },
      { threshold: 0.4 }
    );
    if (boxRef.current) obs.observe(boxRef.current);
    return () => obs.disconnect();
  }, []);

  // Auto-demo loop — stops the moment the visitor interacts
  useEffect(() => {
    if (!visible || touched) return;
    const seq = () => {
      setCoinPos(50); setPhase("funded");
      setTimeout(() => { setCoinPos(100); setPhase("released"); }, 2400);
      setTimeout(() => { setCoinPos(0); setPhase("pending"); }, 4600);
    };
    const first = setTimeout(seq, 900);
    const iv = setInterval(seq, 7000);
    return () => { clearTimeout(first); clearInterval(iv); };
  }, [visible, touched]);

  const fund = () => { if (phase !== "pending") return; setTouched(true); setCoinPos(50); setPhase("funded"); };
  const release = () => { if (phase !== "funded") return; setTouched(true); setCoinPos(100); setPhase("released"); };
  const dispute = () => {
    if (phase !== "funded") return;
    setTouched(true); setPhase("disputed");
    setTimeout(() => { setCoinPos(0); setPhase("refunded"); }, 1700);
  };
  const reset = () => { setTouched(true); setCoinPos(0); setPhase("pending"); };

  const pill = {
    pending: { text: "Awaiting funds", cls: "bg-[#F4F5F5] text-[#55575c] border-black/10" },
    funded: { text: "Secured in the vault", cls: "bg-green-50 text-green-700 border-green-200" },
    disputed: { text: "Dispute — AI arbitrating", cls: "bg-orange-50 text-orange-700 border-orange-200" },
    refunded: { text: "Refunded to buyer", cls: "bg-red-50 text-red-600 border-red-200" },
    released: { text: "Released to seller", cls: "bg-green-50 text-green-700 border-green-200" },
  }[phase];

  return (
    <div ref={boxRef} className="w-full max-w-md mx-auto lg:mx-0">
      <div className="relative rounded-[28px] bg-white/90 border border-white/80 backdrop-blur p-6 sm:p-8 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_30px_60px_-24px_rgba(35,36,39,0.35)]">
        <div className="flex items-center justify-between gap-3 mb-8">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#8a8c91] flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-60 animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
            </span>
            Live escrow demo
          </p>
          <span className={`rounded-full border px-3 py-1 text-xs font-medium ${pill.cls}`}>{pill.text}</span>
        </div>

        {/* Stage */}
        <div className="relative h-28">
          <div className="absolute left-[6%] right-[6%] top-1/2 h-px bg-gradient-to-r from-black/10 via-black/20 to-black/10" />
          {[0, 50, 100].map((pos) => (
            <div key={pos} className="absolute -translate-x-1/2" style={{ left: `${pos}%`, top: "50%" }}>
              <div className={`h-10 w-10 rounded-full border flex items-center justify-center shadow-sm ${
                pos === 50 ? "bg-accent text-white border-accent" : "bg-white text-[#55575c] border-black/10"
              }`}>
                {pos === 50 ? <Lock className="h-4.5 w-4.5" strokeWidth={1.5} /> : pos === 0 ? <User className="h-4 w-4" strokeWidth={1.5} /> : <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />}
              </div>
            </div>
          ))}
          <div className="absolute -translate-x-1/2 text-center" style={{ left: "0%" }}>
            <p className="mt-2 text-xs font-medium text-[#232427]">Buyer</p>
          </div>
          <div className="absolute -translate-x-1/2 text-center" style={{ left: "50%" }}>
            <p className="mt-2 text-xs font-medium text-[#232427]">SafeVault</p>
          </div>
          <div className="absolute -translate-x-1/2 text-center" style={{ left: "100%" }}>
            <p className="mt-2 text-xs font-medium text-[#232427]">Seller</p>
          </div>

          {/* The coin */}
          <div className="absolute top-1/2 transition-all duration-700 ease-in-out"
            style={{ left: `calc(${coinPos}%)`, transform: `translate(-50%, -50%) translateY(${phase === "funded" ? -2 : 0}px)` }}>
            <div className={`h-9 w-9 rounded-full bg-gradient-to-b from-yellow-300 to-amber-400 border border-amber-500/40 shadow-[0_6px_14px_-6px_rgba(180,120,0,0.6)] flex items-center justify-center text-xs font-bold text-amber-900 ${phase === "disputed" ? "animate-pulse" : ""}`}>
              ₦
            </div>
          </div>
        </div>

        {/* Status caption */}
        <div className="mt-5 min-h-[20px] text-center">
          {phase === "disputed" && (
            <p className="text-xs text-orange-700 animate-pulse">AI arbitrator is reviewing the evidence…</p>
          )}
          {phase === "refunded" && (
            <p className="text-xs text-red-600">AI ruled in the buyer&apos;s favor — funds returned.</p>
          )}
          {phase === "released" && (
            <p className="text-xs text-green-700">Seller confirmed delivery — funds released instantly.</p>
          )}
          {(phase === "pending" || phase === "funded") && (
            <p className="text-xs text-[#8a8c91]">Funds never leave the vault until both parties confirm.</p>
          )}
        </div>

        {/* Controls */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button onClick={fund} disabled={phase !== "pending"}
            className="pressable rounded-full bg-[#171719] text-white py-2.5 text-xs font-medium hover:-translate-y-0.5 transition-all disabled:opacity-30 disabled:hover:translate-y-0">
            Fund deal
          </button>
          <button onClick={release} disabled={phase !== "funded"}
            className="pressable rounded-full bg-green-600 text-white py-2.5 text-xs font-medium hover:-translate-y-0.5 transition-all disabled:opacity-30 disabled:hover:translate-y-0">
            Release funds
          </button>
          <button onClick={dispute} disabled={phase !== "funded"}
            className="pressable rounded-full border border-orange-200 text-orange-600 py-2.5 text-xs font-medium hover:bg-orange-50 transition-all disabled:opacity-30">
            Raise dispute
          </button>
          <button onClick={reset}
            className="pressable rounded-full border border-black/10 text-[#55575c] py-2.5 text-xs font-medium hover:bg-[#F4F5F5] transition-all">
            <span className="inline-flex items-center gap-1.5"><RotateCcw className="h-3 w-3" strokeWidth={1.5} /> Reset</span>
          </button>
        </div>

        {/* Payment rails */}
        <div className="mt-4 flex items-center justify-center gap-2">
          <span className="text-[11px] font-medium text-[#8a8c91] uppercase tracking-widest mr-1">Rails</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-black/5 bg-[#F4F5F5] px-2.5 py-1 text-[11px] font-medium text-[#55575c]">
            <Globe className="h-3 w-3" strokeWidth={1.5} /> Celo
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-black/5 bg-[#F4F5F5] px-2.5 py-1 text-[11px] font-medium text-[#55575c]">
            <CreditCard className="h-3 w-3" strokeWidth={1.5} /> Card
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-black/5 bg-[#F4F5F5] px-2.5 py-1 text-[11px] font-medium text-[#55575c]">
            <Landmark className="h-3 w-3" strokeWidth={1.5} /> ALAT
          </span>
        </div>

        <p className="mt-5 text-[11px] text-[#8a8c91] text-center">
          Click through — every deal on KOVA moves exactly like this.
        </p>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const account = useActiveAccount();
  const shortAddress = account?.address
    ? `${account.address.slice(0, 6)}…${account.address.slice(-4)}`
    : '';
  const [isMounted, setIsMounted] = useState(false);

  /* ── Dark mode (landing scope, persisted) ── */
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const stored = localStorage.getItem("kova-landing-dark");
    if (stored === "1") setDark(true);
  }, []);
  useEffect(() => {
    localStorage.setItem("kova-landing-dark", dark ? "1" : "0");
  }, [dark]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  /* ── Counter animation ── */
  const [countersVisible, setCountersVisible] = useState(false);
  const counterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setCountersVisible(true); },
      { threshold: 0.3 }
    );
    if (counterRef.current) obs.observe(counterRef.current);
    return () => obs.disconnect();
  }, []);

  const [volume, setVolume] = useState("0");
  const [users, setUsers] = useState("0");
  const [markets, setMarkets] = useState("0");

  useEffect(() => {
    if (!countersVisible) return;
    const animate = (target: string, setter: (v: string) => void, duration = 1200) => {
      let start = 0;
      const step = (ts: number) => {
        if (!start) start = ts;
        const progress = Math.min((ts - start) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = Math.round(eased * parseFloat(target));
        setter(target.includes("M") ? `${current}M+` : current.toString());
        if (progress < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    animate("4.2", (v) => setVolume(v + "+"), 1400);
    animate("128", (v) => setUsers(v + "K"), 1600);
    animate("24", setMarkets, 1000);
  }, [countersVisible]);

  return (
    <div className={`relative min-h-screen flex flex-col ${dark ? "landing-dark" : ""}`}>
      {/* ═══════════ HERO ═══════════ */}
      <section className="relative overflow-hidden rounded-b-[28px] sm:rounded-b-[40px] bg-[#F4F5F5] shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_20px_60px_-30px_rgba(35,36,39,0.25)] min-h-[100svh] flex flex-col">
        {/* Dark mode toggle */}
        <button
          onClick={() => setDark(!dark)}
          aria-label="Toggle dark mode"
          className="pressable absolute top-5 right-5 sm:top-7 sm:right-7 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-black/10 bg-white/80 text-[#232427] shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_10px_22px_-12px_rgba(35,36,39,0.3)] backdrop-blur"
        >
          {dark ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
        </button>

        {/* Atmospheric blurs (animated mesh) */}
        <div className="pointer-events-none absolute -right-20 sm:-right-40 top-0 h-[520px] sm:h-[720px] w-[520px] sm:w-[720px] rounded-full opacity-60 blur-3xl mesh-blob"
          style={{ background: "radial-gradient(circle at 55% 45%, rgba(227,74,50,0.45), rgba(240,120,70,0.25) 40%, rgba(244,245,245,0) 70%)" }} />
        <div className="pointer-events-none absolute -left-40 -top-20 h-[640px] w-[640px] rounded-full opacity-50 blur-3xl mesh-blob-slow"
          style={{ background: "radial-gradient(circle at 50% 50%, rgba(227,74,50,0.30), rgba(240,150,90,0.18) 45%, rgba(244,245,245,0) 72%)" }} />

        {/* HERO CONTENT */}
        <div className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-12 px-6 pb-20 pt-20 sm:pt-28 lg:grid-cols-2 lg:gap-16">

          {/* RIGHT: copy (left-aligned) */}
          <div className="flex flex-col items-start text-left lg:order-2">
          {/* Badge */}
          <RiseIn delay={0}>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/80 bg-white/80 px-4 py-2 text-sm font-medium text-accent backdrop-blur shadow-[0_6px_16px_-8px_rgba(35,36,39,0.25)]">
              <Zap className="h-4 w-4" strokeWidth={1.5} />
              Escrow Protection for Peer-to-Peer Commerce
            </div>
          </RiseIn>

          {/* Headline */}
          <RiseIn delay={150}>
            <h1 className="mt-7 text-4xl font-semibold leading-[1.05] text-[#232427] sm:text-6xl lg:text-7xl">
              Trade with
              <br />
              <span className="font-serif-accent">complete confidence</span>
            </h1>
          </RiseIn>

          {/* Paragraph */}
          <RiseIn delay={300}>
            <p className="mt-8 max-w-xl text-base leading-relaxed text-[#55575c] sm:text-lg">
              KOVA holds funds securely in escrow until both buyer and seller
              confirm — protecting high-value transactions with cryptographic certainty.
            </p>
          </RiseIn>

          {/* CTAs */}
          <RiseIn delay={500}>
            <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row">
              {!isMounted ? (
                <Link href="/dashboard">
                  <button className="pressable group inline-flex items-center gap-2 rounded-full bg-[#171719] px-7 py-3.5 text-base font-medium text-white transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_14px_28px_-12px_rgba(23,23,25,0.75)]">
                    Launch Dashboard
                    <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" strokeWidth={1.5} />
                  </button>
                </Link>
              ) : account ? (
                <>
                  <div className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/80 border border-black/10 text-sm font-medium text-[#232427]">
                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                    Connected as {shortAddress}
                  </div>
                  <Link href="/dashboard">
                    <button className="group inline-flex items-center gap-2 rounded-full bg-[#171719] px-7 py-3.5 text-base font-medium text-white transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_14px_28px_-12px_rgba(23,23,25,0.75)]">
                      Go to Vault
                      <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" strokeWidth={1.5} />
                    </button>
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/dashboard">
                    <button className="group inline-flex items-center gap-2 rounded-full bg-[#171719] px-7 py-3.5 text-base font-medium text-white transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_14px_28px_-12px_rgba(23,23,25,0.75)]">
                      Launch Dashboard
                      <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" strokeWidth={1.5} />
                    </button>
                  </Link>
                  <Link href="/dashboard">
                    <button className="pressable inline-flex items-center gap-2 rounded-full border border-black/10 bg-white/90 px-7 py-3.5 text-base font-medium text-[#232427] transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_10px_22px_-12px_rgba(35,36,39,0.3)]">
                      Learn How It Works
                    </button>
                  </Link>
                </>
              )}
            </div>
          </RiseIn>

          {/* Stats */}
          <RiseIn delay={700}>
            <div className="mt-12 w-full max-w-lg">
              <p className="text-xs font-medium uppercase tracking-widest text-[#8a8c91]">
                Trusted by thousands of traders
              </p>
              <div ref={counterRef} className="mt-5 grid grid-cols-3 gap-4 sm:gap-6">
                {[
                  { label: "Volume Secured", val: `${volume}`, icon: <Lock className="h-4 w-4" strokeWidth={1.5} /> },
                  { label: "Active Users", val: `${users}`, icon: <Globe className="h-4 w-4" strokeWidth={1.5} /> },
                  { label: "Markets", val: `${markets}`, icon: <Zap className="h-4 w-4" strokeWidth={1.5} /> },
                ].map((stat, i) => (
                  <div key={i} className="text-left">
                    <p className="text-2xl font-semibold text-[#232427] sm:text-3xl tracking-tight">{stat.val}</p>
                    <p className="text-xs text-[#55575c] mt-1">{stat.label}</p>
                  </div>
                ))}
              </div>
            </div>
          </RiseIn>
          </div>

          {/* LEFT: interactive escrow demo */}
          <div className="lg:order-1">
            <RiseIn delay={200}>
              <EscrowDemo />
            </RiseIn>
          </div>
        </div>
      </section>

      {/* ═══════════ RAILS MARQUEE ═══════════ */}
      <div className="relative overflow-hidden py-4 border-y border-black/5 bg-white/50">
        <div className="flex w-max animate-marquee gap-3 pr-3">
          {[...Array(2)].flatMap((_, dup) =>
            [
              { icon: <Globe className="h-4 w-4" strokeWidth={1.5} />, label: "Celo stablecoin rails" },
              { icon: <CreditCard className="h-4 w-4" strokeWidth={1.5} />, label: "Card payments via Paystack" },
              { icon: <Landmark className="h-4 w-4" strokeWidth={1.5} />, label: "ALAT direct debit" },
              { icon: <Lock className="h-4 w-4" strokeWidth={1.5} />, label: "Multi-sig escrow vaults" },
              { icon: <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />, label: "AI dispute arbitration" },
              { icon: <FileText className="h-4 w-4" strokeWidth={1.5} />, label: "Instant payouts" },
            ].map((item, i) => (
              <span key={`${dup}-${i}`} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-black/5 bg-[#F4F5F5] px-4 py-2 text-sm font-medium text-[#55575c]">
                <span className="text-accent">{item.icon}</span>
                {item.label}
              </span>
            ))
          )}
        </div>
      </div>

      {/* ═══════════ WHY / EXPLAINER ═══════════ */}
      <section className="px-4 py-20 sm:px-6 lg:px-10 lg:py-28">
        <div className="page-container">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <Reveal>
              <div>
                <p className="text-sm font-semibold text-accent">Why escrow</p>
                <h2 className="mt-3 text-3xl sm:text-4xl lg:text-5xl">
                  P2P trade is broken.
                  <br />
                  <span className="font-serif-accent">Trust is the missing layer.</span>
                </h2>
                <p className="mt-4 text-base leading-relaxed text-[#55575c] sm:text-lg">
                  Every day, buyers pay in advance and receive nothing — sellers ship and never get paid.
                  No refunds, no recourse, no proof. KOVA replaces hope with a vault: money sits
                  locked in escrow until both sides confirm, and an AI arbitrator settles the fights
                  humans drag out for weeks.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] border border-black/5 px-3 py-1.5 text-xs font-medium text-[#55575c]">
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.5} /> Pay with Celo stablecoin
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] border border-black/5 px-3 py-1.5 text-xs font-medium text-[#55575c]">
                    <CreditCard className="h-3.5 w-3.5" strokeWidth={1.5} /> Pay with naira (card)
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] border border-black/5 px-3 py-1.5 text-xs font-medium text-[#55575c]">
                    <Landmark className="h-3.5 w-3.5" strokeWidth={1.5} /> Pay with ALAT direct debit
                  </span>
                </div>
              </div>
            </Reveal>

            <div className="flex flex-col gap-4">
              <Reveal>
                <div className="rounded-3xl border border-red-100 bg-red-50/60 p-6 sm:p-7">
                  <p className="text-sm font-semibold text-red-700 mb-4">Peer-to-peer trade today</p>
                  <ul className="space-y-3 text-sm text-[#55575c]">
                    {[
                      "Buyers pay in advance and the seller vanishes — no refunds, no recourse",
                      "Sellers ship goods and never see a naira — no proof of delivery",
                      "Disputes drag for weeks with no neutral party to arbitrate",
                      "No financial record either side can verify or recover",
                    ].map((item, i) => (
                      <li key={i} className="flex gap-2.5">
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" strokeWidth={1.5} />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>
              <Reveal delay={150}>
                <div className="rounded-3xl bg-[#171719] text-white p-6 sm:p-7 shadow-[0_1px_0_rgba(255,255,255,0.15)_inset,0_24px_50px_-24px_rgba(23,23,25,0.7)]">
                  <p className="text-sm font-semibold text-accent-light mb-4">With KOVA escrow</p>
                  <ul className="space-y-3 text-sm text-white/80">
                    {[
                      "Funds locked in a multi-signature vault — no single party can touch them",
                      "Release happens only when both buyer and seller confirm the deal",
                      "AI arbitration settles disputes in hours, not weeks — humans in the loop",
                      "Every payment verified on-chain, every refund trackable",
                    ].map((item, i) => (
                      <li key={i} className="flex gap-2.5">
                        <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-green-400" strokeWidth={1.5} />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════ PRODUCT PREVIEW (browser mockup) ═══════════ */}
      <section className="px-4 pb-4 sm:px-6 lg:px-10">
        <div className="page-container">
          <Reveal>
            <div className="overflow-hidden rounded-[24px] border border-black/10 bg-white shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_30px_70px_-28px_rgba(35,36,39,0.35)]">
              {/* Browser chrome */}
              <div className="flex items-center gap-3 border-b border-black/5 bg-[#F4F5F5] px-4 py-3">
                <div className="flex gap-1.5">
                  <span className="h-3 w-3 rounded-full bg-red-400" />
                  <span className="h-3 w-3 rounded-full bg-yellow-400" />
                  <span className="h-3 w-3 rounded-full bg-green-400" />
                </div>
                <div className="flex-1 max-w-md mx-auto rounded-full bg-white border border-black/5 px-4 py-1.5 text-xs text-[#8a8c91] flex items-center gap-2">
                  <Lock className="h-3 w-3" strokeWidth={1.5} />
                  kova.ng/dashboard
                </div>
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-green-50 border border-green-200 px-2.5 py-1 text-[11px] font-medium text-green-700">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-60 animate-ping" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-green-500" />
                  </span>
                  Vault online
                </span>
              </div>

              {/* Mock dashboard */}
              <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr]">
                <div className="hidden lg:flex flex-col gap-1 border-r border-black/5 bg-[#F7F7F5] p-4">
                  <p className="mb-3 text-sm font-semibold text-[#232427]">KOVA</p>
                  {["Dashboard", "Create Deal", "Escrow Vault", "Disputes", "Analytics", "Settings"].map((label, i) => (
                    <span key={label} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${i === 0 ? "bg-[#171719] text-white" : "text-[#55575c]"}`}>
                      {label}
                    </span>
                  ))}
                </div>
                <div className="p-5 sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#232427]">Your deals</p>
                      <p className="text-xs text-[#8a8c91]">Live escrow summary</p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent">
                      + Create deal
                    </span>
                  </div>

                  {/* Summary tiles */}
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      { label: "Locked in escrow", val: "₦248,500", accent: true },
                      { label: "Active deals", val: "12" },
                      { label: "Open disputes", val: "1" },
                      { label: "Fees earned", val: "₦3,728" },
                    ].map((s) => (
                      <div key={s.label} className="rounded-2xl border border-black/5 bg-[#F4F5F5] p-3">
                        <p className={`text-lg font-semibold ${s.accent ? "text-accent" : "text-[#232427]"}`}>{s.val}</p>
                        <p className="text-[11px] text-[#8a8c91]">{s.label}</p>
                      </div>
                    ))}
                  </div>

                  {/* Deal rows */}
                  <div className="mt-4 space-y-2">
                    {[
                      { name: "iPhone 15 Pro — Lagos", price: "₦980,000", status: "Funded", cls: "bg-blue-50 text-blue-700 border-blue-200" },
                      { name: "Rolex Submariner — Abuja", price: "₦2,400,000", status: "Pending", cls: "bg-yellow-50 text-yellow-700 border-yellow-200" },
                      { name: "PS5 + 2 controllers — Ibadan", price: "₦620,000", status: "Released", cls: "bg-green-50 text-green-700 border-green-200" },
                    ].map((d) => (
                      <div key={d.name} className="flex items-center justify-between gap-3 rounded-2xl border border-black/5 bg-white p-3.5 shadow-[0_8px_18px_-12px_rgba(35,36,39,0.2)]">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4F5F5] border border-black/5 text-accent">
                            <Lock className="h-4 w-4" strokeWidth={1.5} />
                          </span>
                          <div>
                            <p className="text-xs font-medium text-[#232427]">{d.name}</p>
                            <p className="text-[11px] text-[#8a8c91]">Deal #K-{1000 + d.name.length * 137}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="hidden sm:inline text-xs font-semibold text-[#232427]">{d.price}</span>
                          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-medium ${d.cls}`}>{d.status}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ═══════════ HOW IT WORKS ═══════════ */}
      <section className="px-4 py-20 sm:px-6 lg:px-10 lg:py-28">
        <div className="page-container">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold text-accent">How It Works</p>
            <h2 className="mt-3 text-3xl sm:text-4xl lg:text-5xl">
              Four steps. Zero guesswork.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[#55575c] sm:text-lg">
              A deterministic escrow pipeline ensuring funds are mathematically
              protected until both parties confirm.
            </p>
          </div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { num: "01", title: "Initiate", desc: "Buyer & seller agree on precise terms and create a deal.", icon: <Handshake className="h-5 w-5" strokeWidth={1.5} /> },
              { num: "02", title: "Secure", desc: "Funds are locked immutably in the SafeVault.", icon: <Lock className="h-5 w-5" strokeWidth={1.5} /> },
              { num: "03", title: "Verify", desc: "Physical or digital fulfillment is confirmed by both parties.", icon: <CheckCircle2 className="h-5 w-5" strokeWidth={1.5} /> },
              { num: "04", title: "Release", desc: "Smart contract executes the payout to the seller.", icon: <FileText className="h-5 w-5" strokeWidth={1.5} /> },
            ].map((step, i) => (
              <Reveal key={i} delay={i * 100}>
                <div className="card rounded-3xl p-6 sm:p-7 h-full">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F5F5] border border-black/5 text-accent">
                    {step.icon}
                  </span>
                  <h3 className="mt-5 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#55575c]">{step.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ═══════════ PROOF / METRICS ═══════════ */}
      <section className="px-4 pb-16 sm:px-6 lg:px-10 lg:pb-24">
        <div className="page-container">
          <div className="relative rounded-[28px] sm:rounded-[32px] bg-[#F7F7F5] border border-white p-6 sm:p-10 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_20px_50px_-30px_rgba(35,36,39,0.3)]">
            <div className="grid grid-cols-1 gap-4 items-stretch lg:grid-cols-3 lg:gap-6 lg:items-center">
              <Reveal className="rounded-full border border-black/5 bg-white px-6 py-7 text-center shadow-[0_14px_30px_-16px_rgba(35,36,39,0.3)] lg:-rotate-1">
                <p className="text-4xl font-semibold text-[#232427] sm:text-5xl tracking-tight">
                  8
                  <span className="text-accent">hours</span>
                </p>
                <p className="mt-1.5 text-sm text-[#55575c]">to create a deal</p>
              </Reveal>
              <Reveal delay={150} className="rounded-full border border-black/5 bg-white px-6 py-7 text-center shadow-[0_14px_30px_-16px_rgba(35,36,39,0.3)] lg:z-10 lg:scale-105">
                <p className="text-4xl font-semibold text-[#232427] sm:text-5xl tracking-tight">
                  100%
                </p>
                <p className="mt-1.5 text-sm text-[#55575c]">dispute resolution rate</p>
              </Reveal>
              <Reveal delay={300} className="rounded-full border border-black/5 bg-white px-6 py-7 text-center shadow-[0_14px_30px_-16px_rgba(35,36,39,0.3)] lg:rotate-1">
                <p className="text-4xl font-semibold text-[#232427] sm:text-5xl tracking-tight">
                  3
                  <span className="text-accent">ways</span>
                </p>
                <p className="mt-1.5 text-sm text-[#55575c]">to pay — Celo, card or ALAT</p>
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════ SECURITY FEATURES ═══════════ */}
      <section className="px-4 pb-20 sm:px-6 lg:px-10 lg:pb-28">
        <div className="page-container">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16">
            <div className="lg:col-span-5">
              <Reveal>
                <div className="sticky top-28">
                  <p className="text-sm font-semibold text-accent">Security Model</p>
                  <h2 className="mt-3 text-3xl sm:text-4xl lg:text-5xl">
                    Built on
                    <br />
                    <span className="font-serif-accent">Celo blockchain</span>
                  </h2>
                  <p className="mt-4 text-base leading-relaxed text-[#55575c]">
                    Smart contracts guarantee that funds are mathematically
                    protected until conditions are met — no single party
                    can access the funds alone.
                  </p>
                  <div className="mt-8 flex flex-wrap gap-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] px-3 py-1.5 text-xs font-medium text-[#55575c]">
                      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z" /></svg>
                      On-chain verification
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F5] px-3 py-1.5 text-xs font-medium text-[#55575c]">
                      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" /></svg>
                      Multi-signature auth
                    </span>
                  </div>
                </div>
              </Reveal>
            </div>

            <div className="lg:col-span-7 flex flex-col gap-4">
              {[
                { title: "Multi-Sig Security", text: "Requires cryptographic signatures from multiple parties to authorize exception handling or disputes.", icon: <Lock className="h-5 w-5" strokeWidth={1.5} /> },
                { title: "Automated Dispute Resolution", text: "Integrated arbitration to resolve conflicts fairly — no centralized bias, transparent process.", icon: <User className="h-5 w-5" strokeWidth={1.5} /> },
                { title: "Cross-Border Settlement", text: "Fiat-to-crypto rails allowing seamless international value transfer with Paystack support.", icon: <Globe className="h-5 w-5" strokeWidth={1.5} /> },
              ].map((feat, i) => (
                <Reveal key={i} delay={i * 100}>
                  <div className="card rounded-3xl p-7 sm:p-8">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F5F5] border border-black/5 text-accent mb-5">
                      {feat.icon}
                    </span>
                    <h3 className="text-xl font-semibold mb-2">{feat.title}</h3>
                    <p className="text-sm leading-relaxed text-[#55575c]">{feat.text}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════ PRICING ═══════════ */}
      <section id="packages" className="px-4 pb-20 sm:px-6 lg:px-10 lg:pb-28">
        <div className="page-container">
          <div className="relative overflow-hidden rounded-[28px] sm:rounded-[36px] bg-[#F7F7F5] border border-white px-6 py-14 sm:px-10 lg:py-18 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_24px_60px_-30px_rgba(35,36,39,0.3)]">
            {/* Subtle blur */}
            <div className="pointer-events-none absolute -top-24 left-1/2 h-64 w-[500px] -translate-x-1/2 rounded-full opacity-30 blur-3xl"
              style={{ background: "radial-gradient(circle, rgba(227,74,50,0.25), transparent 70%)" }} />

            <div className="relative mx-auto max-w-2xl text-center">
              <Reveal>
                <p className="text-sm font-semibold text-accent">Pricing</p>
                <h2 className="mt-3 text-3xl sm:text-4xl lg:text-5xl">
                  Simple, transparent fees.
                </h2>
                <p className="mt-4 text-base leading-relaxed text-[#55575c]">
                  A small service fee protects both parties. No hidden charges.
                </p>
              </Reveal>
            </div>

            <div className="relative mt-12 grid gap-4 lg:grid-cols-3 lg:items-center">
              {[
                {
                  name: "Standard Deal",
                  fee: "1.5%",
                  desc: "Single payment",
                  features: ["Up to ₦500,000 deal value", "Standard dispute resolution", "Fiat & crypto support"],
                  cta: "Start a Deal",
                  highlighted: false,
                },
                {
                  name: "High-Value Deal",
                  fee: "1%",
                  desc: "Up to ₦5,000,000",
                  features: ["Higher deal limits", "Priority dispute resolution", "Multi-sig verification", "SMS & email notifications"],
                  cta: "Get Started",
                  highlighted: true,
                },
                {
                  name: "Enterprise",
                  fee: "Custom",
                  desc: "Unlimited volume",
                  features: ["API access", "Dedicated support", "Custom dispute workflows", "Volume discounts"],
                  cta: "Contact Sales",
                  highlighted: false,
                },
              ].map((plan, i) => (
                <Reveal key={i} delay={i * 100}>
                  <div className={[
                    "rounded-[26px] p-7 sm:p-8 h-full flex flex-col",
                    plan.highlighted
                      ? "bg-[#171719] text-white shadow-[0_1px_0_rgba(255,255,255,0.15)_inset,0_30px_60px_-24px_rgba(23,23,25,0.7)] lg:scale-[1.03] z-10"
                      : "border border-black/5 bg-white shadow-[0_16px_36px_-20px_rgba(35,36,39,0.3)]"
                  ].join(" ")}>
                    {plan.highlighted && (
                      <span className="inline-flex w-fit rounded-full bg-accent px-3 py-1 text-xs font-medium text-white mb-4">
                        Most Popular
                      </span>
                    )}
                    <h3 className={`text-lg font-semibold ${plan.highlighted ? "text-white" : ""}`}>{plan.name}</h3>
                    <p className={`mt-1 text-sm ${plan.highlighted ? "text-white/50" : "text-[#8a8c91]"}`}>{plan.desc}</p>
                    <p className="mt-5 text-4xl font-semibold tracking-tight">{plan.fee}
                      <span className={`text-base font-medium ml-1 ${plan.highlighted ? "text-white/50" : "text-[#8a8c91]"}`}> service fee</span>
                    </p>
                    <ul className="mt-6 space-y-3 text-sm flex-1">
                      {plan.features.map((f, j) => (
                        <li key={j} className="flex gap-2.5">
                          <CheckCircle className={`mt-0.5 h-4 w-4 shrink-0 ${plan.highlighted ? "text-accent-light" : "text-accent"}`} strokeWidth={1.5} />
                          <span className={plan.highlighted ? "text-white/75" : "text-[#55575c]"}>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <button className={[
                      "pressable mt-8 w-full flex items-center justify-center gap-2 rounded-full py-3 text-sm font-medium transition-all hover:-translate-y-0.5",
                      plan.highlighted
                        ? "bg-white text-[#171719] shadow-[0_14px_28px_-12px_rgba(0,0,0,0.6)]"
                        : "border border-black/10 bg-white shadow-[0_8px_18px_-10px_rgba(35,36,39,0.3)] text-[#232427]"
                    ].join(" ")}>
                      {plan.cta} <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════ FOOTER CTA ═══════════ */}
      <section className="px-2 pb-4 sm:px-0">
        <div className="relative overflow-hidden rounded-[28px] sm:rounded-[40px] bg-[#F4F5F5] px-6 py-16 sm:px-12 lg:py-24 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_20px_60px_-30px_rgba(35,36,39,0.25)]">
          <div className="pointer-events-none absolute -left-32 bottom-0 h-[420px] w-[420px] rounded-full opacity-50 blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(227,74,50,0.3), transparent 70%)" }} />
          <div className="pointer-events-none absolute -right-32 -top-16 h-[320px] w-[320px] rounded-full opacity-30 blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(46,48,52,0.2), transparent 70%)" }} />

          <div className="relative mx-auto max-w-3xl text-center">
            <Reveal>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-semibold leading-tight text-[#232427]">
                Ready to trade
                <br className="hidden sm:block" />
                <span className="font-serif-accent">without the risk?</span>
              </h2>
              <p className="mt-5 text-base leading-relaxed text-[#55575c] sm:text-lg">
                Create your first deal in under 5 minutes. No account required to browse.
              </p>
              <div className="mt-8">
                <Link href="/dashboard">
                  <button className="group inline-flex items-center gap-2 rounded-full bg-[#171719] px-7 py-3.5 text-base font-medium text-white transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_14px_28px_-12px_rgba(23,23,25,0.75)]">
                    Get Started — It&apos;s Free
                    <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" strokeWidth={1.5} />
                  </button>
                </Link>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Bottom spacing */}
      <div className="h-16" />
    </div>
  );
}
