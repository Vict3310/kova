"use client";

import { useState, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft, RefreshCw, AlertCircle, DollarSign, Users,
  ShieldCheck, TrendingUp, BarChart2, Activity,
  Clock, Scale, CheckCircle
} from "lucide-react";
import Link from "next/link";
import { useActiveAccount } from "thirdweb/react";
import Sidebar from "@/components/Sidebar";
import { useAdminShortcuts } from "@/lib/useAdminShortcuts";

/* ── Types ─────────────────────────────────────────────────────────── */

interface DailyStat {
  date: string;
  deals: number;
  payouts: number;
  disputes: number;
}

interface AnalyticsData {
  total_deals: number;
  active_deals: number;
  total_deals_volume: number;
  total_payouts: number;
  total_payout_amount: number;
  pending_payouts: number;
  disputes_open: number;
  disputes_escalated: number;
  active_users: number;
  revenue: number;
  daily_stats: DailyStat[] | null;
}

interface AnalyticsResponse {
  success?: boolean;
  analytics?: AnalyticsData;
  error?: string;
}

/* ── Helpers ───────────────────────────────────────────────────────── */

function formatNaira(value: number): string {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

function shortDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

/* ── Count-up animation for numeric stat values ──────────────────── */
function CountUp({ value, duration = 1100 }: { value: string; duration?: number }) {
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    const match = value.match(/^(.*?)(\d[\d,.]*)(.*)$/);
    if (!match) { setDisplay(value); return; }
    const [, prefix, numericStr, suffix] = match;
    const target = parseFloat(numericStr.replace(/,/g, ""));
    if (isNaN(target)) { setDisplay(value); return; }
    let start = 0;
    let raf = 0;
    const step = (ts: number) => {
      if (!start) start = ts;
      const p = Math.min((ts - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = Math.round(eased * target);
      setDisplay(`${prefix}${cur.toLocaleString()}${suffix}`);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{display}</>;
}

/* ── Components ────────────────────────────────────────────────────── */

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color = "accent",
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  sub?: string;
  color?: "accent" | "green" | "red" | "blue";
}) {
  const accentMap: Record<string, { text: string; bg: string }> = {
    accent: { text: "text-accent", bg: "bg-accent/10" },
    green: { text: "text-green-600", bg: "bg-green-100" },
    red: { text: "text-red-600", bg: "bg-red-100" },
    blue: { text: "text-blue-600", bg: "bg-blue-100" },
  };
  const colors = accentMap[color];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white border border-black/5 p-5 rounded-xl shadow-sm hover:shadow-md transition-shadow"
    >
      <div className="flex items-start justify-between mb-2">
        <p className="text-xs font-medium text-[#8a8c91]">{label}</p>
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${colors.bg}`}>
          <Icon size={14} strokeWidth={1.5} className={colors.text} />
        </div>
      </div>
      <p className={`text-xl font-semibold tracking-tight ${colors.text}`}><CountUp value={value} /></p>
      {sub && <p className="text-[10px] text-[#8a8c91] mt-0.5">{sub}</p>}
    </motion.div>
  );
}

function SparkLine({
  data,
  dataKey,
  color = "accent",
}: {
  data: DailyStat[];
  dataKey: keyof Pick<DailyStat, "deals" | "payouts" | "disputes">;
  color?: string;
}) {
  const max = Math.max(...data.map((d) => d[dataKey] || 0), 1);
  const barColors: Record<string, string> = {
    accent: "bg-accent/80",
    "green-400": "bg-green-500",
    "red-400": "bg-red-500",
  };
  const c = barColors[color] || "bg-accent/80";

  return (
    <div className="flex items-end gap-1.5 h-14">
      {data.map((d, i) => {
        const h = Math.max(((d[dataKey] || 0) / max) * 56, 2);
        return (
          <div key={i} className="flex-1 flex flex-col items-center gap-1">
            <div
              className={`w-full rounded-t ${c} transition-all duration-700 hover:opacity-80`}
              style={{ height: `${h}px` }}
              title={`${shortDate(d.date)}: ${d[dataKey] || 0}`}
            />
            <span className="text-[9px] text-[#8a8c91]">{shortDate(d.date)}</span>
          </div>
        );
      })}
    </div>
  );
}

const REFRESH_INTERVAL = 30_000;

/* ── Page ──────────────────────────────────────────────────────────── */

export default function AnalyticsPage() {
  const account = useActiveAccount();
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [countdown, setCountdown] = useState(REFRESH_INTERVAL / 1000);

  /* ── Role check ─────────────────────────────────────────────────── */
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    (async () => {
      try {
        const nonce = crypto.randomUUID();
        const timestamp = Date.now();
        const message = JSON.stringify({ purpose: "PROFILE_READ", nonce, timestamp });
        const signature = await account.signMessage({ message });
        const res = await fetch("/api/profile", {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }),
          },
        });
        if (cancelled) return;
        if (!res.ok) {
          setUserRole(null);
        } else {
          const json = await res.json();
          setUserRole(json.profile?.role ?? null);
          if (json.profile?.role) { try { localStorage.setItem('kova_role', json.profile.role); } catch { /* ignore */ } }
        }
      } catch {
        if (!cancelled) setUserRole(null);
      } finally {
        if (!cancelled) setCheckingRole(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account]);

  /* ── Fetch analytics ────────────────────────────────────────────── */
  const fetchAnalytics = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    setError(null);
    try {
      const timestamp = Date.now();
      const nonce = crypto.randomUUID();
      const message = `ADMIN_ANALYTICS:${timestamp}:${nonce}`;
      const signature = await account.signMessage({ message });
      const res = await fetch("/api/admin/analytics", {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }),
        },
      });
      const json: AnalyticsResponse = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to fetch analytics");
      }
      setAnalytics(json.analytics ?? null);
      setLastRefresh(new Date());
      setCountdown(REFRESH_INTERVAL / 1000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    if (userRole !== "admin") return;
    setTimeout(() => fetchAnalytics(), 0);
    const interval = setInterval(fetchAnalytics, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [userRole, fetchAnalytics]);

  useAdminShortcuts(fetchAnalytics, userRole === "admin");

  /* ── Countdown ──────────────────────────────────────────────────── */
  useEffect(() => {
    if (userRole !== "admin") return;
    const tick = setInterval(() => setCountdown((c) => (c > 0 ? c - 1 : REFRESH_INTERVAL / 1000)), 1000);
    return () => clearInterval(tick);
  }, [userRole]);

  /* ── Loading state ──────────────────────────────────────────────── */
  if (checkingRole) {
    return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center lg:pl-64">
      <Sidebar />
        <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
      </div>
    );
  }

  /* ── Access denied ──────────────────────────────────────────────── */
  if (!account || userRole !== "admin") {
    return (
      <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6 lg:pl-64">
      <Sidebar />
        <div className="max-w-md text-center">
          <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
            <ShieldCheck className="text-red-600" size={28} strokeWidth={1.5} />
          </div>
          <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
          <p className="text-sm text-[#55575c] mb-6">
            {account ? "Only authorized admins can access analytics." : "Connect your wallet to continue."}
          </p>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg"
          >
            Return to Vault
          </Link>
        </div>
      </div>
    );
  }

  /* ── Dashboard ──────────────────────────────────────────────────── */
  const last7Days = analytics?.daily_stats?.slice(-7) ?? [];

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-7xl mx-auto">
        {/* ── Header ───────────────────────────────────────────────── */}
        <div className="flex flex-col lg:flex-row justify-between lg:items-end gap-6 mb-10">
          <div>
            <Link
              href="/admin/monitoring"
              className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-3"
            >
              <ArrowLeft size={14} strokeWidth={1.5} /> Monitor
            </Link>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              Platform <span className="font-serif-accent">Analytics</span>
            </h1>
            <p className="text-sm text-[#8a8c91] mt-1">
              Real-time overview of deals, payouts, disputes &amp; revenue.
            </p>
          </div>
          <div className="flex items-center gap-4">
            {lastRefresh && (
              <p className="text-xs text-[#8a8c91]">
                Updated {lastRefresh.toLocaleTimeString()} · refresh in {countdown}s
              </p>
            )}
            <button
              onClick={fetchAnalytics}
              disabled={loading}
              className="inline-flex items-center gap-2 border border-black/10 px-4 py-2 text-xs font-medium rounded-full hover:bg-white transition disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} strokeWidth={1.5} /> Refresh
            </button>
          </div>
        </div>

        {/* ── Error ────────────────────────────────────────────────── */}
        {error && (
          <div className="border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700 rounded-xl flex items-center gap-2">
            <AlertCircle size={14} /> {error}
          </div>
        )}

        {/* ── Skeleton ─────────────────────────────────────────────── */}
        {loading && !analytics ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="bg-white border border-black/5 p-5 h-24 rounded-xl animate-pulse" />
            ))}
            <div className="col-span-2 lg:col-span-4 bg-white border border-black/5 p-6 h-56 rounded-xl animate-pulse" />
          </div>
        ) : analytics && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ staggerChildren: 0.06 }}
            className="space-y-8"
          >
            {/* ── Overview ─────────────────────────────────────────── */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <Activity size={12} strokeWidth={1.5} /> Overview
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  icon={ShieldCheck}
                  label="Total Deals"
                  value={analytics.total_deals.toLocaleString()}
                />
                <StatCard
                  icon={Activity}
                  label="Active Deals"
                  value={analytics.active_deals.toLocaleString()}
                  sub="Pending + Funded + Disputed"
                  color="accent"
                />
                <StatCard
                  icon={DollarSign}
                  label="Revenue"
                  value={formatNaira(analytics.revenue)}
                  sub="Service fees"
                  color="green"
                />
                <StatCard
                  icon={Users}
                  label="Active Users"
                  value={analytics.active_users.toLocaleString()}
                  color="blue"
                />
              </div>
            </section>

            {/* ── Payouts ──────────────────────────────────────────── */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <DollarSign size={12} strokeWidth={1.5} /> Payouts
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  icon={Clock}
                  label="Pending"
                  value={analytics.pending_payouts.toLocaleString()}
                  color="accent"
                />
                <StatCard
                  icon={CheckCircle}
                  label="Completed"
                  value={
                    (analytics.total_payouts - analytics.pending_payouts).toLocaleString()
                  }
                />
                <StatCard
                  icon={TrendingUp}
                  label="Total Amount"
                  value={formatNaira(analytics.total_payout_amount)}
                  color="green"
                />
                <StatCard
                  icon={BarChart2}
                  label="Total Payouts"
                  value={analytics.total_payouts.toLocaleString()}
                />
              </div>
            </section>

            {/* ── Disputes ─────────────────────────────────────────── */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <Scale size={12} strokeWidth={1.5} /> Disputes
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  icon={AlertCircle}
                  label="Open"
                  value={analytics.disputes_open.toLocaleString()}
                  color="red"
                />
                <StatCard
                  icon={AlertCircle}
                  label="Escalated"
                  value={analytics.disputes_escalated.toLocaleString()}
                  color="red"
                />
                <StatCard
                  icon={TrendingUp}
                  label="Total Volume"
                  value={formatNaira(analytics.total_deals_volume)}
                  sub="All deals"
                  color="blue"
                />
                <StatCard
                  icon={ShieldCheck}
                  label="Total Deals"
                  value={analytics.total_deals.toLocaleString()}
                />
              </div>
            </section>

            {/* ── Daily Stats Charts ───────────────────────────────── */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-4 flex items-center gap-2">
                <BarChart2 size={12} strokeWidth={1.5} /> Daily Stats — Last 7 Days
              </p>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm">
                  <p className="text-xs text-[#8a8c91] font-medium mb-4 flex items-center gap-2">
                    <ShieldCheck size={12} strokeWidth={1.5} /> Deals
                  </p>
                  {last7Days.length > 0 ? (
                    <SparkLine data={last7Days} dataKey="deals" />
                  ) : (
                    <p className="text-xs text-[#8a8c91] text-center py-8">No data</p>
                  )}
                </div>
                <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm">
                  <p className="text-xs text-[#8a8c91] font-medium mb-4 flex items-center gap-2">
                    <DollarSign size={12} strokeWidth={1.5} /> Payouts
                  </p>
                  {last7Days.length > 0 ? (
                    <SparkLine data={last7Days} dataKey="payouts" color="green-400" />
                  ) : (
                    <p className="text-xs text-[#8a8c91] text-center py-8">No data</p>
                  )}
                </div>
                <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm">
                  <p className="text-xs text-[#8a8c91] font-medium mb-4 flex items-center gap-2">
                    <Scale size={12} strokeWidth={1.5} /> Disputes
                  </p>
                  {last7Days.length > 0 ? (
                    <SparkLine data={last7Days} dataKey="disputes" color="red-400" />
                  ) : (
                    <p className="text-xs text-[#8a8c91] text-center py-8">No data</p>
                  )}
                </div>
              </div>
            </section>

            <p className="text-[10px] text-[#8a8c91] text-right">
              Data as of {new Date().toLocaleString()}
            </p>
          </motion.div>
        )}
      </div>
      </div>
    </div>
  );
}
