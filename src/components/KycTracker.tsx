"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle,
  XCircle,
  Clock,
  Shield,
  ArrowUpRight,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type KycStatus = "pending" | "approved" | "rejected";

export interface KycTier {
  /** 1-based index */
  tier: number;
  label: string;
  description: string;
  /** lucide icon rendered inside the circle */
  icon: ReactNode;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TIER_COLORS = {
  accent: "#E34A32",
  green: "#16a34a",
  red: "#dc2626",
  amber: "#d97706",
  neutral: "#9ca3af",
  cardBg: "#ffffff",
  surface: "#f4f5f5",
  textPrimary: "#232427",
  textSecondary: "#55575c",
  textMuted: "#8a8c91",
};

const TIERS: KycTier[] = [
  {
    tier: 1,
    label: "Basic",
    description: "Wallet signature + name",
    icon: <Shield size={16} strokeWidth={2} />,
  },
  {
    tier: 2,
    label: "Verified",
    description: "BVN / NIN verification",
    icon: <Shield size={16} strokeWidth={2} />,
  },
  {
    tier: 3,
    label: "Enterprise",
    description: "Business registration",
    icon: <Shield size={16} strokeWidth={2} />,
  },
];

const FADE_IN = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.35, ease: "easeOut" },
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: KycStatus }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-1 text-[11px] font-medium text-green-700">
        <CheckCircle size={12} /> Approved
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700">
        <XCircle size={12} /> Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700">
      <Clock size={12} /> Pending
    </span>
  );
}

interface TierRowProps {
  tierDef: KycTier;
  tierStatus: KycStatus;
  isCurrent: boolean;
  isPast: boolean;
  rejectionReason?: string;
  index: number;
}

function TierRow({
  tierDef,
  tierStatus,
  isCurrent,
  isPast,
  rejectionReason,
  index,
}: TierRowProps) {
  const { tier, label, description, icon } = tierDef;

  // Circle visual state
  let circleBg = TIER_COLORS.surface;
  let circleBorder = TIER_COLORS.neutral;
  let circleIconColor = TIER_COLORS.neutral;
  let labelColor = TIER_COLORS.textMuted;
  let descColor = TIER_COLORS.textMuted;

  if (isPast && tierStatus === "approved") {
    circleBg = TIER_COLORS.green;
    circleBorder = TIER_COLORS.green;
    circleIconColor = "#ffffff";
    labelColor = TIER_COLORS.green;
    descColor = "#15803d";
  } else if (isCurrent) {
    circleBg = "#fef2f2";
    circleBorder = TIER_COLORS.accent;
    circleIconColor = TIER_COLORS.accent;
    labelColor = TIER_COLORS.textPrimary;
    descColor = TIER_COLORS.textSecondary;
  } else if (tierStatus === "rejected") {
    circleBg = "#fef2f2";
    circleBorder = TIER_COLORS.red;
    circleIconColor = TIER_COLORS.red;
    labelColor = TIER_COLORS.red;
    descColor = TIER_COLORS.textMuted;
  }

  return (
    <motion.div
      variants={FADE_IN}
      custom={index}
      initial="initial"
      animate="animate"
      className="flex items-start gap-4"
    >
      {/* Step circle */}
      <div className="relative flex-shrink-0">
        <motion.div
          animate={{
            scale: isCurrent ? [1, 1.08, 1] : 1,
          }}
          transition={{
            duration: 2,
            repeat: isCurrent ? Infinity : 0,
            ease: "easeInOut",
          }}
          className="relative flex h-10 w-10 items-center justify-center rounded-full border-2 transition-colors duration-300"
          style={{
            backgroundColor: circleBg,
            borderColor: circleBorder,
          }}
        >
          {tierStatus === "approved" ? (
            <CheckCircle size={18} color="#ffffff" strokeWidth={2.5} />
          ) : tierStatus === "rejected" ? (
            <XCircle size={18} color="#ffffff" strokeWidth={2.5} />
          ) : (
            <span style={{ color: circleIconColor }}>{icon}</span>
          )}
        </motion.div>

        {/* Connector line — only render if not the last tier */}
        {!isCurrent && (
          <div
            className="absolute left-1/2 top-full h-8 w-0.5 -translate-x-1/2 translate-y-0.5"
            style={{
              backgroundColor: isPast && tierStatus === "approved"
                ? TIER_COLORS.green
                : TIER_COLORS.neutral,
              opacity: 0.3,
            }}
          />
        )}
      </div>

      {/* Text content */}
      <div className="flex-1 pt-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <span
              className="text-sm font-semibold transition-colors duration-300"
              style={{ color: labelColor }}
            >
              Tier {tier} — {label}
            </span>
            <span
              className="text-xs transition-colors duration-300"
              style={{ color: descColor }}
            >
              {description}
            </span>
          </div>
          <StatusBadge status={tierStatus} />
        </div>

        {/* Rejection reason */}
        {tierStatus === "rejected" && rejectionReason && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            className="mt-1.5 text-xs text-red-600"
          >
            Reason: {rejectionReason}
          </motion.p>
        )}
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export interface KycTrackerProps {
  /** Current tier (1, 2, or 3) — the tier the user is on */
  tier: number;
  /** Verification status of the current tier */
  status: KycStatus;
  /** Optional reason shown when the current tier is rejected */
  rejectionReason?: string;
  /** Callback fired when user clicks the upgrade button */
  onUpgrade?: () => void;
  /** Optional approval statuses for past tiers (defaults to "approved") */
  pastTierStatuses?: Record<number, KycStatus>;
  /** Optional rejection reasons for past tiers */
  pastTierReasons?: Record<number, string>;
  /** Optional rejection reason for future tiers */
  futureTierReasons?: Record<number, string>;
  /** Custom title (defaults to "KYC Verification Progress") */
  title?: string;
  /** Optional subtitle */
  subtitle?: string;
}

/**
 * KYC Progress Tracker
 *
 * Displays a 3-tier KYC verification pipeline with:
 *  - Green checkmark for approved tiers
 *  - Amber/pending state for the current tier
 *  - Red rejection state with reason when applicable
 *
 * Uses `#E34A32` (SafeTrade accent) for the active tier highlight.
 */
export function KycTracker({
  tier,
  status,
  rejectionReason,
  onUpgrade,
  pastTierStatuses = {},
  pastTierReasons = {},
  futureTierReasons = {},
  title = "KYC Verification Progress",
  subtitle,
}: KycTrackerProps) {
  return (
    <motion.div
      variants={FADE_IN}
      initial="initial"
      animate="animate"
      className="w-full max-w-md rounded-xl border border-black/5 bg-white p-6 shadow-sm"
    >
      {/* Header */}
      <div className="mb-5">
        <h3 className="text-base font-semibold text-[#232427]">{title}</h3>
        {subtitle && (
          <p className="mt-0.5 text-xs text-[#8a8c91]">{subtitle}</p>
        )}
      </div>

      {/* Tiers */}
      <div className="flex flex-col gap-0">
        {TIERS.map((tierDef) => {
          const isPast = tierDef.tier < tier;
          const isCurrent = tierDef.tier === tier;
          const isFuture = tierDef.tier > tier;

          let tierStatus: KycStatus = "pending";
          if (isPast) {
            tierStatus = pastTierStatuses[tierDef.tier] ?? "approved";
          } else if (isCurrent) {
            tierStatus = status;
          } else if (isFuture && futureTierReasons[tierDef.tier]) {
            tierStatus = "rejected";
          }

          return (
            <TierRow
              key={tierDef.tier}
              tierDef={tierDef}
              tierStatus={tierStatus}
              isCurrent={isCurrent}
              isPast={isPast}
              rejectionReason={
                isCurrent ? rejectionReason : pastTierReasons[tierDef.tier]
              }
              index={tierDef.tier - 1}
            />
          );
        })}
      </div>

      {/* Upgrade CTA */}
      {(status === "pending" || status === "rejected") && onUpgrade && (
        <motion.button
          variants={FADE_IN}
          onClick={onUpgrade}
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#171719] py-3 text-sm font-medium text-white shadow-lg transition-all hover:shadow-xl"
        >
          {status === "rejected" ? "Resubmit" : "Upgrade"}{" "}
          <ArrowUpRight size={14} />
        </motion.button>
      )}
    </motion.div>
  );
}

export default KycTracker;
