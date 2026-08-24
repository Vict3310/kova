"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { useActiveAccount, useDisconnect, useActiveWallet } from "thirdweb/react";
import { ToastProvider } from "@/components/Toast";
import {
  Shield, Settings,
  MessageSquare, X, WifiOff, Menu,
  ChevronDown, LogOut, ExternalLink
} from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  const account = useActiveAccount();
  const activeWallet = useActiveWallet();
  const { disconnect } = useDisconnect();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const walletMenuRef = useRef<HTMLDivElement>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [feedbackCategory, setFeedbackCategory] = useState("Bug");
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const updateOnlineStatus = () => setIsOffline(!navigator.onLine);
    updateOnlineStatus();
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    return () => {
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (walletMenuRef.current && !walletMenuRef.current.contains(e.target as Node)) {
        setWalletMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setShowInstallBanner(true);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      setShowInstallBanner(false);
    }
  };

  const submitFeedback = async () => {
    if (!feedbackMsg || !account) return;
    setSubmittingFeedback(true);

    try {
      const nonce = crypto.randomUUID();
      const timestamp = Date.now();
      const envelope = JSON.stringify({ purpose: "FEEDBACK_SUBMIT", nonce, timestamp });
      const signature = await account.signMessage({ message: envelope });
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: feedbackCategory,
          message: feedbackMsg,
          wallet: account.address,
          signature,
          envelope,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to submit feedback");
      }
      alert("Feedback received! Thank you for helping us improve KOVA.");
      setShowFeedbackModal(false);
      setFeedbackMsg("");
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to submit feedback. Please try again.");
    }
    setSubmittingFeedback(false);
  };

  if (!mounted) return <div className="bg-[#ECEDEE] min-h-screen" />;

  const isMaintenanceMode = process.env.NEXT_PUBLIC_MAINTENANCE_MODE === 'true';
  // App pages own their navigation via the sidebar — the landing flow (home,
  // legal pages) keeps the global pill nav. Everything else hides it.
  const isLandingRoute = !!pathname && (pathname === '/' || pathname === '/terms' || pathname === '/privacy');
  const hideGlobalNav = !!pathname && !isLandingRoute;

  if (isMaintenanceMode) {
    return (
      <div className="min-h-screen bg-[#F4F5F5] flex flex-col items-center justify-center text-center p-6">
        <Shield size={64} className="text-accent/40 mb-8" />
        <h1 className="text-4xl lg:text-6xl font-semibold text-[#2E3034] mb-4">
          Vault <span className="font-serif-accent">Locked</span>
        </h1>
        <p className="text-sm text-[#55575c] max-w-md">
          KOVA is currently undergoing scheduled maintenance. Our systems are secure. We&apos;ll be back online shortly.
        </p>
      </div>
    );
  }

  return (
    <ToastProvider>
      {/* ================= FLOATING NAV (hidden on /dashboard — it has a sidebar) ================= */}
      {!hideGlobalNav && (
        <div className="sticky top-3 z-50 flex justify-center px-3">
        <nav className="flex w-full max-w-[880px] items-center justify-between rounded-full border border-white/70 bg-white/75 py-2.5 pl-5 pr-2.5 backdrop-blur-xl transition-shadow duration-500 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_10px_30px_-14px_rgba(35,36,39,0.25)]">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2.5">
            <span className="text-lg font-semibold tracking-tight">
              Safe<span className="text-accent">Trade</span>
            </span>
          </Link>

          {/* Desktop nav */}
          <div className="hidden md:flex items-center gap-1 text-sm font-medium text-[#4b4d52]">
            <Link href="/" className="rounded-full px-3.5 py-2 hover:bg-black/5 transition">
              Home
            </Link>
            <Link href="/deals" className="rounded-full px-3.5 py-2 hover:bg-black/5 transition">
              Marketplace
            </Link>
            <Link href="/dashboard" className="rounded-full px-3.5 py-2 hover:bg-black/5 transition">
              Vault
            </Link>
            <Link href="/settings" className="rounded-full px-3.5 py-2 hover:bg-black/5 transition flex items-center gap-2">
              <Settings size={14} /> Access
            </Link>
          </div>

          {/* Right side */}
          <div className="flex items-center gap-2">
            {account ? (
              <div className="relative" ref={walletMenuRef}>
                <button
                  onClick={() => setWalletMenuOpen(!walletMenuOpen)}
                  className="group flex items-center gap-1.5 rounded-full bg-white border border-black/10 px-4 py-2.5 text-sm font-medium text-[#232427] transition-all hover:border-accent/50 shadow-sm"
                >
                  <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                  {account.address.slice(0, 6)}…{account.address.slice(-4)}
                  <ChevronDown size={14} className={`transition-transform ${walletMenuOpen ? 'rotate-180' : ''}`} />
                </button>
                <AnimatePresence>
                  {walletMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="absolute right-0 top-full mt-2 w-48 bg-white rounded-xl border border-black/10 shadow-lg overflow-hidden z-50"
                    >
                      <button
                        onClick={() => {
                          if (activeWallet) disconnect(activeWallet);
                          setWalletMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-4 py-3 text-sm text-red-600 hover:bg-red-50 transition"
                      >
                        <LogOut size={14} strokeWidth={1.5} /> Disconnect
                      </button>
                      <Link
                        href="/dashboard"
                        onClick={() => setWalletMenuOpen(false)}
                        className="w-full flex items-center gap-2 px-4 py-3 text-sm text-[#232427] hover:bg-[#F4F5F5] transition"
                      >
                        <ExternalLink size={14} strokeWidth={1.5} /> Go to Vault
                      </Link>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <Link
                href="/dashboard"
                className="group hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[#171719] px-5 py-2.5 text-sm font-medium text-white transition-all duration-300 hover:-translate-y-0.5 shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_10px_22px_-10px_rgba(23,23,25,0.7)] hover:shadow-[0_1px_0_rgba(255,255,255,0.3)_inset,0_16px_28px_-10px_rgba(23,23,25,0.8)]"
              >
                Connect Wallet
                <svg className="h-4 w-4 opacity-0 -ml-4 transition-all duration-300 group-hover:opacity-100 group-hover:ml-0" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" /></svg>
              </Link>
            )}
            <button
              id="menuBtn"
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden flex h-10 w-10 items-center justify-center rounded-full border border-black/5 bg-white shadow-sm"
            >
              <Menu className="h-5 w-5" strokeWidth={1.5} />
            </button>
          </div>
        </nav>
      </div>
      )}

      {/* ================= MOBILE SHEET ================= */}
      <AnimatePresence>
        {!hideGlobalNav && isMobileMenuOpen && (
          <motion.div
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -20, opacity: 0 }}
            transition={{ type: 'tween', duration: 0.25 }}
            className="fixed left-4 right-4 top-[60px] z-40 rounded-3xl border border-white/70 bg-white/95 p-4 backdrop-blur-xl shadow-lg md:hidden"
          >
            <div className="flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <span className="text-lg font-semibold tracking-tight">
                  Safe<span className="text-accent">Trade</span>
                </span>
                <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 hover:bg-black/5 rounded-full transition">
                  <X size={20} strokeWidth={1.5} />
                </button>
              </div>
              <div className="flex flex-col gap-1">
                <Link href="/" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-3 rounded-2xl p-4 text-base font-medium text-[#4b4d52] hover:bg-black/5 transition">
                  Home
                </Link>
                <Link href="/deals" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-3 rounded-2xl p-4 text-base font-medium text-[#4b4d52] hover:bg-black/5 transition">
                  Marketplace
                </Link>
                <Link href="/dashboard" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-3 rounded-2xl p-4 text-base font-medium text-[#4b4d52] hover:bg-black/5 transition">
                  Vault
                </Link>
                <Link href="/settings" onClick={() => setIsMobileMenuOpen(false)} className="rounded-xl px-4 py-3 hover:bg-black/5 transition font-medium flex items-center gap-2"><Settings size={16} /> Access</Link>
              </div>
              {account ? (
                <div className="mt-3 pt-3 border-t border-black/5">
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#F4F5F5]">
                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                    <span className="text-sm font-medium text-[#232427]">{account.address.slice(0, 6)}…{account.address.slice(-4)}</span>
                  </div>
                  <button
                    onClick={() => {
                      if (activeWallet) disconnect(activeWallet);
                      setIsMobileMenuOpen(false);
                    }}
                    className="mt-2 w-full rounded-full bg-red-50 text-red-600 px-5 py-3 text-center font-medium border border-red-200"
                  >
                    Disconnect
                  </button>
                </div>
              ) : (
                <Link
                  href="/dashboard"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="mt-3 w-full rounded-full bg-[#171719] px-5 py-3 text-center text-white font-medium shadow-lg"
                >
                  Connect Wallet
                </Link>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= OFFLINE GUARD ================= */}
      <AnimatePresence>
        {isOffline && (
          <motion.div
            initial={{ y: -100 }}
            animate={{ y: 0 }}
            exit={{ y: -100 }}
            className="fixed top-0 left-0 right-0 z-[70] flex justify-center px-4 pt-20"
          >
            <div className="inline-flex items-center gap-2 rounded-full bg-red-600/90 text-white px-5 py-2.5 backdrop-blur-sm shadow-lg text-xs font-medium">
              <WifiOff size={14} />
              No connection — vault actions require network access
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= PWA INSTALL ================= */}
      <AnimatePresence>
        {showInstallBanner && (
          <motion.div
            initial={{ y: 100 }}
            animate={{ y: 0 }}
            exit={{ y: 100 }}
            className="fixed bottom-24 left-4 right-4 md:left-auto md:right-6 md:w-96 z-[60] rounded-2xl bg-white p-6 border border-black/5 shadow-lg"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Install KOVA</p>
                <p className="text-xs text-[#55575c] mt-0.5">Add to home screen for faster vault access.</p>
              </div>
              <button onClick={() => setShowInstallBanner(false)} className="text-[#8a8c91] hover:text-[#232427] transition p-1">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex gap-3 mt-4">
              <button onClick={handleInstallClick} className="flex-1 rounded-full bg-[#171719] text-white py-2.5 text-xs font-medium shadow-lg">Install</button>
              <button onClick={() => setShowInstallBanner(false)} className="px-4 py-2.5 text-xs font-medium text-[#8a8c91] hover:text-[#232427] transition">Dismiss</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= MAIN CONTENT ================= */}
      {children}

      {/* ================= FOOTER (landing routes only) ================= */}
      {!hideGlobalNav && (
      <footer className="bg-[#F4F5F5] py-16 px-6 border-t border-black/5 mt-auto">
        <div className="max-w-[1440px] mx-auto flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="text-center md:text-left">
            <span className="text-lg font-semibold tracking-tight">
              Safe<span className="text-accent">Trade</span>
            </span>
            <p className="text-xs text-[#8a8c91] mt-1">© 2026 KOVA. All Rights Reserved.</p>
          </div>
          <div className="flex items-center gap-8 text-sm font-medium text-[#55575c]">
            <Link href="/" className="hover:text-[#232427] transition">Home</Link>
            <Link href="/terms" className="hover:text-[#232427] transition">Terms</Link>
            <Link href="/privacy" className="hover:text-[#232427] transition">Privacy</Link>
            <button onClick={() => setShowFeedbackModal(true)} className="hover:text-[#232427] transition flex items-center gap-2">
              <MessageSquare size={14} strokeWidth={1.5} /> Support
            </button>
          </div>
        </div>
      </footer>
      )}

      {/* ================= FEEDBACK MODAL ================= */}
      <AnimatePresence>
        {showFeedbackModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              onClick={() => setShowFeedbackModal(false)}
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-md bg-white rounded-2xl border border-black/5 p-8 shadow-xl"
            >
              <div className="flex justify-between items-start mb-6">
                <h3 className="text-xl font-semibold text-[#232427]">
                  Report an issue
                </h3>
                <button onClick={() => setShowFeedbackModal(false)} className="text-[#8a8c91] hover:text-[#232427] transition">
                  <X size={20} strokeWidth={1.5} />
                </button>
              </div>

              <div className="space-y-5">
                <div className="flex gap-3">
                  {['Bug', 'Feature', 'Support'].map(cat => (
                    <button
                      key={cat}
                      onClick={() => setFeedbackCategory(cat)}
                      className={`px-4 py-2 text-xs font-medium rounded-full border transition-all ${feedbackCategory === cat
                        ? 'bg-[#171719] text-white border-[#171719]'
                        : 'border-black/10 text-[#55575c] hover:bg-[#F4F5F5]'
                        }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <textarea
                  value={feedbackMsg}
                  onChange={(e) => setFeedbackMsg(e.target.value)}
                  placeholder="Describe the issue..."
                  className="w-full bg-[#F4F5F5] border border-black/10 p-4 text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 h-28 resize-none rounded-xl"
                />
                <button
                  onClick={submitFeedback}
                  disabled={submittingFeedback || !feedbackMsg}
                  className="w-full rounded-full bg-[#171719] text-white py-3 text-xs font-medium shadow-lg hover:shadow-xl transition-all disabled:opacity-20 disabled:cursor-not-allowed"
                >
                  {submittingFeedback ? "Submitting..." : "Submit Feedback"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </ToastProvider>
  );
}
