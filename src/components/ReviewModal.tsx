"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Star, CheckCircle, MessageSquare, ThumbsUp } from "lucide-react";
import { useActiveAccount } from "thirdweb/react";

// ── Types ────────────────────────────────────────────────────────────────

type ReviewCategory = "item_quality" | "communication" | "delivery" | "overall";

const CATEGORY_LABELS: Record<ReviewCategory, string> = {
  item_quality: "Item Quality",
  communication: "Communication",
  delivery: "Delivery",
  overall: "Overall Experience",
};

const MAX_COMMENT_LENGTH = 500;

// ── Variants ─────────────────────────────────────────────────────────────

const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
  exit: { opacity: 0 },
};

const modalVariants = {
  hidden: { opacity: 0, scale: 0.92, y: 24 },
  visible: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.25, ease: "easeOut" as const } },
  exit: { opacity: 0, scale: 0.92, y: 24, transition: { duration: 0.2 } },
};

const starHoverVariants = {
  hover: { scale: 1.3, rotate: -10 },
  tap: { scale: 0.95 },
};

const successBounce = {
  hidden: { opacity: 0, scale: 0 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 200, damping: 12 },
  },
};

// ── Props ────────────────────────────────────────────────────────────────

interface ReviewModalProps {
  isOpen: boolean;
  dealId: string;
  ratedWallet: string;
  onClose: () => void;
  onSubmit?: () => void;
}

// ── Star Rating Row ──────────────────────────────────────────────────────

function StarRating({
  rating,
  hoverRating,
  onRate,
  onHover,
  onClear,
}: {
  rating: number;
  hoverRating: number;
  onRate: (r: number) => void;
  onHover: (r: number) => void;
  onClear: () => void;
}) {
  const displayRating = hoverRating || rating;

  return (
    <div className="flex items-center gap-1.5">
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= displayRating;
        return (
          <motion.button
            key={star}
            type="button"
            variants={starHoverVariants}
            whileHover="hover"
            whileTap="tap"
            onClick={() => onRate(star)}
            onMouseEnter={() => onHover(star)}
            onMouseLeave={() => onHover(0)}
            className="p-0.5 focus:outline-none"
            aria-label={`${star} star${star > 1 ? "s" : ""}`}
          >
            <Star
              size={32}
              className={`transition-colors duration-150 ${filled ? "fill-amber-400 text-amber-400" : "text-stone-300"
                }`}
              strokeWidth={1.5}
            />
          </motion.button>
        );
      })}

      {rating > 0 && (
        <motion.button
          type="button"
          onClick={onClear}
          className="ml-2 text-[10px] font-medium uppercase tracking-wider text-stone-400 hover:text-red-500 transition-colors"
        >
          Clear
        </motion.button>
      )}
    </div>
  );
}

// ── Form State ───────────────────────────────────────────────────────────

function ReviewForm({
  dealId,
  ratedWallet,
  account,
  onSubmit: _onSubmit,
  onClose,
}: {
  dealId: string;
  ratedWallet: string;
  account: ReturnType<typeof useActiveAccount>;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [category, setCategory] = useState<ReviewCategory>("overall");
  const [comment, setComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Focus textarea on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const handleSubmit = useCallback(async () => {
    if (rating < 1) {
      setError("Please select a star rating.");
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (!account?.address) {
        setError("Wallet not connected. Please connect your wallet.");
        return;
      }

      // Build signature payload (same pattern as KYC/deal creation)
      const nonce = crypto.randomUUID();
      const message = JSON.stringify({ nonce, timestamp: Date.now() });
      let signature: string;
      try {
        signature = await account.signMessage({ message });
      } catch {
        setError("Signature rejected. Please try again.");
        return;
      }

      const res = await fetch("/api/reviews/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deal_id: dealId,
          rated_wallet: ratedWallet,
          rating,
          category,
          comment: comment || null,
          wallet: account.address,
          signature,
          message,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setError(data?.error ?? "Failed to submit review. Please try again.");
        return;
      }

      _onSubmit();
      onClose();
    } catch {
      setError("Network error. Please check your connection.");
    } finally {
      setIsSubmitting(false);
    }
  }, [rating, category, comment, dealId, ratedWallet, account, _onSubmit, onClose]);

  return (
    <>
      {/* Star Rating */}
      <div className="mb-6">
        <label className="block text-[10px] font-black uppercase tracking-[0.3em] text-stone-500 mb-3">
          Your Rating
        </label>
        <StarRating
          rating={rating}
          hoverRating={hoverRating}
          onRate={setRating}
          onHover={setHoverRating}
          onClear={() => setRating(0)}
        />
        <p className="mt-2 text-sm font-medium text-stone-600">
          {rating > 0 ? `${rating} / 5` : "How was your experience?"}
        </p>
      </div>

      {/* Category */}
      <div className="mb-5">
        <label
          htmlFor="review-category"
          className="block text-[10px] font-black uppercase tracking-[0.3em] text-stone-500 mb-2"
        >
          <ThumbsUp size={12} className="inline mr-1.5 -mt-0.5" />
          Category
        </label>
        <select
          id="review-category"
          value={category}
          onChange={(e) => setCategory(e.target.value as ReviewCategory)}
          className="w-full bg-stone-50 border border-stone-200 rounded-lg px-4 py-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent/50 transition-colors appearance-none cursor-pointer"
        >
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Comment */}
      <div className="mb-5">
        <label
          htmlFor="review-comment"
          className="block text-[10px] font-black uppercase tracking-[0.3em] text-stone-500 mb-2"
        >
          <MessageSquare size={12} className="inline mr-1.5 -mt-0.5" />
          Comment{" "}
          <span className="font-normal tracking-normal text-stone-400">(optional)</span>
        </label>
        <textarea
          ref={textareaRef}
          id="review-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          rows={4}
          placeholder="Share details about your experience..."
          className="w-full bg-stone-50 border border-stone-200 rounded-lg px-4 py-3 text-sm leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent/50 transition-colors placeholder:text-stone-400"
        />
        <p
          className={`mt-1.5 text-[10px] font-medium tracking-wider text-right ${comment.length >= MAX_COMMENT_LENGTH ? "text-red-500" : "text-stone-400"
            }`}
        >
          {comment.length}/{MAX_COMMENT_LENGTH}
        </p>
      </div>

      {/* Error */}
      {error && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-5 p-3 bg-red-50 border border-red-200 rounded-lg"
        >
          <p className="text-xs font-medium text-red-700">{error}</p>
        </motion.div>
      )}

      {/* Submit */}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={isSubmitting || rating < 1}
        className="w-full bg-black text-white py-4 text-[10px] font-black uppercase tracking-[0.2em] rounded-xl hover:bg-accent transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {isSubmitting ? (
          <>
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
              className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full"
            />
            Submitting...
          </>
        ) : (
          <>
            <ThumbsUp size={14} />
            Submit Review
          </>
        )}
      </button>
    </>
  );
}

// ── Success State ────────────────────────────────────────────────────────

function SuccessState({ onClose }: { onClose: () => void }) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      exit="hidden"
      variants={successBounce}
      className="flex flex-col items-center justify-center py-8 text-center"
    >
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ delay: 0.1, type: "spring", stiffness: 200, damping: 12 }}
        className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mb-5"
      >
        <CheckCircle size={40} className="text-green-600" strokeWidth={1.5} />
      </motion.div>
      <h3 className="text-xl font-extrabold uppercase tracking-tight mb-2">Review Submitted!</h3>
      <p className="text-sm text-stone-500 leading-relaxed mb-6 max-w-xs">
        Thank you for your feedback. Your rating helps build trust in the SafeTrade community.
      </p>
      <motion.button
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.97 }}
        onClick={onClose}
        className="bg-black text-white px-8 py-3 text-[10px] font-black uppercase tracking-[0.2em] rounded-xl hover:bg-accent transition-colors"
      >
        Done
      </motion.button>
    </motion.div>
  );
}

// ── Modal ────────────────────────────────────────────────────────────────

export function ReviewModal({
  isOpen,
  dealId,
  ratedWallet,
  onClose,
  onSubmit,
}: ReviewModalProps) {
  const account = useActiveAccount();
  const [showSuccess, setShowSuccess] = useState(false);

  const handleClose = useCallback(() => {
    setShowSuccess(false);
    onClose();
  }, [onClose]);

  const handleSubmitSuccess = useCallback(() => {
    setShowSuccess(true);
    onSubmit?.();
  }, [onSubmit]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, handleClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[400] pointer-events-none">
          {/* Backdrop */}
          <motion.div
            variants={backdropVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px] pointer-events-auto"
            onClick={handleClose}
          />

          {/* Modal */}
          <motion.div
            variants={modalVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="absolute inset-0 flex items-center justify-center p-4 pointer-events-auto"
          >
            <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between px-6 py-5 border-b border-stone-100">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-amber-50 rounded-lg">
                    <Star size={18} className="text-amber-500 fill-amber-400 text-amber-400" strokeWidth={1.5} />
                  </div>
                  <h2 className="text-base font-extrabold uppercase tracking-tight">Rate This Deal</h2>
                </div>
                <motion.button
                  whileHover={{ rotate: 90 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={handleClose}
                  className="p-2 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition-colors"
                  aria-label="Close"
                >
                  <X size={18} strokeWidth={1.5} />
                </motion.button>
              </div>

              {/* Body */}
              <div className="px-6 py-6 max-h-[60vh] overflow-y-auto">
                {showSuccess ? (
                  <SuccessState onClose={handleClose} />
                ) : (
                  <ReviewForm
                    dealId={dealId}
                    ratedWallet={ratedWallet}
                    account={account}
                    onSubmit={handleSubmitSuccess}
                    onClose={handleClose}
                  />
                )}
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

// ── Export types for consumers ───────────────────────────────────────────

export type { ReviewCategory };
export type { ReviewModalProps };
