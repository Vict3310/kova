"use client";

import { useState, useEffect, useCallback, startTransition } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Star, Loader2, AlertCircle } from "lucide-react";

// ── Types ────────────────────────────────────────────────────────────────

interface ReviewEntry {
  id: string;
  rating: number;
  category: string;
  comment: string | null;
  reviewer_name: string | null;
  created_at: string;
}

interface ReviewApiResponse {
  reviews: ReviewEntry[];
}

interface ReviewListProps {
  dealId: string;
  className?: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<string, string> = {
  item_quality: "Item Quality",
  communication: "Communication",
  delivery: "Delivery",
  overall: "Overall Experience",
};

function formatRelativeDate(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

// ── Star Distribution Bar ────────────────────────────────────────────────

function StarDistribution({
  distribution,
  total,
}: {
  distribution: Record<number, number>;
  total: number;
}) {
  if (total === 0) return null;

  return (
    <div className="space-y-1.5">
      {[5, 4, 3, 2, 1].map((star) => {
        const count = distribution[star] ?? 0;
        const pct = total > 0 ? (count / total) * 100 : 0;
        return (
          <div key={star} className="flex items-center gap-2">
            <span className="text-xs font-bold text-stone-500 w-3 text-right">{star}</span>
            <Star size={10} className="text-amber-400 fill-amber-400 shrink-0" />
            <div className="flex-1 h-2 bg-stone-100 rounded-full overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.5, ease: "easeOut" }}
                className="h-full bg-amber-400 rounded-full"
              />
            </div>
            <span className="text-xs font-medium text-stone-400 w-6 text-right">{count}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── Average Rating Badge ─────────────────────────────────────────────────

function AverageRating({ rating, count }: { rating: number; count: number }) {
  return (
    <div className="flex items-center gap-4">
      <div className="text-center">
        <p className="text-4xl font-extrabold text-stone-900 leading-none">
          {count > 0 ? rating.toFixed(1) : "—"}
        </p>
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-stone-400 mt-1">
          {count} review{count !== 1 ? "s" : ""}
        </p>
      </div>

      {count > 0 && (
        <div className="flex-1">
          <div className="flex gap-0.5 mb-2">
            {[1, 2, 3, 4, 5].map((star) => (
              <Star
                key={star}
                size={16}
                className={
                  star <= Math.round(rating)
                    ? "text-amber-400 fill-amber-400"
                    : "text-stone-300"
                }
                strokeWidth={1.5}
              />
            ))}
          </div>
          <StarDistribution
            distribution={Object.fromEntries(
              Array.from({ length: 5 }, (_, i) => {
                const star = i + 1;
                // distribution will be populated below
                return [star, 0];
              })
            )}
            total={0}
          />
        </div>
      )}
    </div>
  );
}

// ── Individual Review Card ───────────────────────────────────────────────

function ReviewCard({ review }: { review: ReviewEntry }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="p-4 bg-stone-50 rounded-xl border border-stone-100"
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-stone-800 truncate">
            {review.reviewer_name || "Anonymous"}
          </p>
          <p className="text-[10px] font-medium uppercase tracking-wider text-stone-400">
            {CATEGORY_LABELS[review.category] ?? review.category}
          </p>
        </div>
        <div className="flex gap-0.5 shrink-0">
          {[1, 2, 3, 4, 5].map((star) => (
            <Star
              key={star}
              size={14}
              className={
                star <= review.rating
                  ? "text-amber-400 fill-amber-400"
                  : "text-stone-200"
              }
              strokeWidth={1.5}
            />
          ))}
        </div>
      </div>

      {review.comment && (
        <p className="text-xs text-stone-600 leading-relaxed mt-2">{review.comment}</p>
      )}

      <p className="text-[10px] font-medium text-stone-400 mt-2 tracking-wider">
        {formatRelativeDate(review.created_at)}
      </p>
    </motion.div>
  );
}

// ── Main ReviewList ──────────────────────────────────────────────────────

export function ReviewList({ dealId, className = "" }: ReviewListProps) {
  const [reviews, setReviews] = useState<ReviewEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchReviews = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/reviews/deal/${dealId}`);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "Failed to fetch reviews");
      }
      const data: ReviewApiResponse = await res.json();
      setReviews(data.reviews ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }, [dealId]);

  useEffect(() => {
    let mounted = true;
    startTransition(() => {
      setLoading(true);
      setError(null);
    });
    fetch(`/api/reviews/deal/${dealId}`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch reviews");
        return res.json() as Promise<ReviewApiResponse>;
      })
      .then((data) => {
        if (mounted) setReviews(data.reviews ?? []);
      })
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : "Unknown error");
      })
      .finally(() => {
        if (mounted) startTransition(() => setLoading(false));
      });
    return () => {
      mounted = false;
    };
  }, [dealId]);

  // Derived stats
  const total = reviews.length;
  const avgRating =
    total > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / total
      : 0;
  const distribution: Record<number, number> = {};
  for (const r of reviews) {
    distribution[r.rating] = (distribution[r.rating] ?? 0) + 1;
  }

  return (
    <div className={`w-full max-w-lg mx-auto ${className}`}>
      {/* Header */}
      <div className="mb-6">
        <h3 className="text-base font-extrabold uppercase tracking-tight text-stone-900 mb-1">
          Reviews
        </h3>
        <p className="text-xs text-stone-500">
          What buyers are saying about this deal
        </p>
      </div>

      {/* Stats */}
      <div className="p-4 bg-white rounded-xl border border-stone-200 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:gap-6 gap-4">
          <AverageRating rating={avgRating} count={total} />

          {/* Star breakdown next to average */}
          {total > 0 && (
            <StarDistribution distribution={distribution} total={total} />
          )}
        </div>
      </div>

      {/* Reviews List */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-12 text-stone-400 gap-3">
          <Loader2 size={24} className="animate-spin" />
          <p className="text-xs font-medium uppercase tracking-wider">Loading reviews...</p>
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center py-12 text-red-400 gap-3">
          <AlertCircle size={24} />
          <p className="text-xs font-medium">{error}</p>
          <button
            onClick={fetchReviews}
            className="text-xs font-bold uppercase tracking-wider text-red-600 hover:text-red-800 transition-colors underline underline-offset-2"
          >
            Retry
          </button>
        </div>
      ) : total === 0 ? (
        <div className="text-center py-12 text-stone-400">
          <p className="text-sm font-medium">No reviews yet</p>
          <p className="text-xs mt-1">Be the first to review this deal</p>
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence mode="popLayout">
            {reviews.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
