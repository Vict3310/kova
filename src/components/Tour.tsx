"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, X, HelpCircle } from "lucide-react";

const TOUR_STORAGE_KEY = "hasSeenSafeTradeTour";
const TOUR_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const steps = [
  {
    target: "new-link-btn",
    title: "Create Your First Deal",
    content: "Start here to generate a secure escrow link for your buyer. No login required for them!"
  },
  {
    target: "vault-stats",
    title: "Track Your Wealth",
    content: "Monitor your locked funds and realized income in real-time as transactions progress."
  },
  {
    target: "ledger-section",
    title: "The Immutable Ledger",
    content: "Every successful transaction is recorded here with a downloadable receipt."
  }
];

/** Safely read from localStorage, returns null on any failure (quota, SI mode, corruption). */
function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Safely write to localStorage with TTL metadata. Returns false if storage is unavailable. */
function safeSetItemWithTTL(key: string, value: string, ttlMs: number): boolean {
  try {
    const payload = JSON.stringify({ value, expiresAt: Date.now() + ttlMs });
    localStorage.setItem(key, payload);
    return true;
  } catch {
    return false;
  }
}

/** Check whether the tour storage entry is still valid (not expired). */
function hasValidTourSeenFlag(): boolean {
  const raw = safeGetItem(TOUR_STORAGE_KEY);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed.expiresAt === "number" && parsed.expiresAt > Date.now();
  } catch {
    // Corrupted entry — treat as not seen so user gets a fresh tour next time
    return false;
  }
}

/** Check whether a DOM target element exists and is visible. */
function isTargetVisible(id: string): boolean {
  try {
    const el = document.getElementById(id);
    if (!el) return false;
    // Ensure the element is actually rendered and not hidden
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  } catch {
    return false;
  }
}

/** Wait for a DOM target to appear, with timeout. Returns true if found. */
function waitForTarget(id: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    if (isTargetVisible(id)) {
      resolve(true);
      return;
    }

    const start = Date.now();
    const check = () => {
      if (isTargetVisible(id)) {
        resolve(true);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        resolve(false);
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

export default function Tour() {
  const [showTour, setShowTour] = useState(false);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const [isTourReady, setIsTourReady] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    if (!hasValidTourSeenFlag()) {
      timerRef.current = setTimeout(async () => {
        if (!mountedRef.current) return;

        // Validate that at least the first target exists before showing tour
        const firstTarget = steps[0]?.target;
        if (firstTarget) {
          const found = await waitForTarget(firstTarget);
          if (!mountedRef.current) return;
          // If target not found, skip tour silently — don't show broken UI
          if (!found) return;
        }

        setIsTourReady(true);
        setShowTour(true);
        setActiveStep(0);
      }, 2000);
    }

    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleClose = useCallback(() => {
    setShowTour(false);
    setActiveStep(null);
    setIsTourReady(false);
    safeSetItemWithTTL(TOUR_STORAGE_KEY, "true", TOUR_TTL_MS);
  }, []);

  const handleNext = useCallback(async () => {
    if (activeStep === null) return;
    if (activeStep < steps.length - 1) {
      const nextIdx = activeStep + 1;
      const nextTarget = steps[nextIdx]?.target;
      // Validate next target exists before advancing
      if (nextTarget && !isTargetVisible(nextTarget)) {
        const found = await waitForTarget(nextTarget);
        if (!found) return; // Skip this step if target missing
      }
      setActiveStep(nextIdx);
    } else {
      handleClose();
    }
  }, [activeStep, handleClose]);

  // Keyboard: Escape closes, ArrowRight advances
  useEffect(() => {
    if (!showTour) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
      else if (e.key === "ArrowRight") handleNext();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showTour, handleClose, handleNext]);

  if (!isTourReady || !showTour || activeStep === null) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[300] pointer-events-none">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-black/60 backdrop-blur-[2px] pointer-events-auto"
          onClick={handleClose}
        />

        <motion.div
          initial={{ opacity: 0, scale: 0.9, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="absolute bottom-12 left-1/2 -translate-x-1/2 w-full max-w-sm bg-white text-black p-8 shadow-2xl pointer-events-auto"
        >
          <div className="flex justify-between items-start mb-6">
            <div className="p-2 bg-accent/10 text-accent">
              <HelpCircle size={20} />
            </div>
            <button onClick={handleClose} className="opacity-20 hover:opacity-100 transition-opacity" aria-label="Close tour">
              <X size={20} />
            </button>
          </div>

          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-accent mb-2">Step {activeStep + 1} of {steps.length}</p>
          <h3 className="text-2xl font-extrabold uppercase mb-4 tracking-tighter leading-none">{steps[activeStep].title}</h3>
          <p className="text-sm opacity-60 leading-relaxed mb-8">{steps[activeStep].content}</p>

          <button
            onClick={handleNext}
            className="w-full bg-black text-white py-4 text-[10px] font-black uppercase tracking-[0.2em] flex items-center justify-center gap-3 hover:bg-accent transition-colors"
          >
            {activeStep === steps.length - 1 ? "Finish Tour" : "Next Step"} <ArrowRight size={14} />
          </button>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
