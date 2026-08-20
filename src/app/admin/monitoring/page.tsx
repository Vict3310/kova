"use client";

import { useState, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import { Users, ShieldCheck, TrendingUp, AlertCircle, RefreshCw, ArrowLeft, Activity, DollarSign, Package, BarChart2, Pause, Play, Keyboard } from "lucide-react";
import Link from "next/link";
import { useActiveAccount } from "thirdweb/react";
import Sidebar from "@/components/Sidebar";
import { useAdminShortcuts } from "@/lib/useAdminShortcuts";

interface Metrics {
  total_users: number;
  new_users_today: number;
  new_users_week: number;
  vendors: number;
  total_deals: number;
  pending_deals: number;
  funded_deals: number;
  released_deals: number;
  disputed_deals: number;
  refunded_deals: number;
  deals_today: number;
  deals_week: number;
  total_volume_naira: number;
  released_volume_naira: number;
  locked_volume_naira: number;
  volume_today_naira: number;
  volume_week_naira: number;
  total_revenue_naira: number;
  revenue_week_naira: number;
  open_disputes: number;
  resolved_disputes: number;
  dispute_rate: number;
  daily_deals: { date: string; count: number }[] | null;
  top_items: { item: string; count: number }[] | null;
  generated_at: string;
}

function StatCard({ icon: Icon, label, value, sub, accent }: {
  icon: React.ElementType;
  label: string;
  value: string | number;
  sub?: string;
  accent?: string;
}) {
  const accentColors: Record<string, string> = {
    accent: "text-accent bg-accent/10",
    "red-500": "text-red-600 bg-red-100",
    green: "text-green-600 bg-green-100",
    yellow: "text-yellow-600 bg-yellow-100",
  };
  return (
    <div className="bg-white border border-black/5 p-5 rounded-xl shadow-sm">
      <div className="flex items-start justify-between mb-2">
        <p className={`text-xs font-medium ${accent ? 'text-[#8a8c91]' : 'text-[#8a8c91]'}`}>{label}</p>
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${accent ? accentColors[accent] : 'bg-[#F4F5F5] text-[#8a8c91]'}`}>
          <Icon size={14} strokeWidth={1.5} />
        </div>
      </div>
      <p className={`text-xl font-semibold tracking-tight ${accent ? 'text-[#232427]' : ''}`}>{value}</p>
      {sub && <p className="text-[10px] text-[#8a8c91] mt-0.5">{sub}</p>}
    </div>
  );
}

function MiniBar({ label, value, max, color = "accent" }: { label: string; value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const colorMap: Record<string, string> = {
    accent: "bg-accent",
    "green-400": "bg-green-500",
    "red-400": "bg-red-500",
    "yellow-400": "bg-yellow-500",
  };
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs font-medium">
        <span className="text-[#8a8c91] truncate max-w-[60%]">{label}</span>
        <span>{value}</span>
      </div>
      <div className="h-1.5 bg-[#F4F5F5] w-full rounded-full overflow-hidden">
        <div className={`h-full ${colorMap[color] || 'bg-accent'} transition-all duration-700 rounded-full`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SparkLine({ data }: { data: { date: string; count: number }[] }) {
  const max = Math.max(...data.map(d => d.count), 1);
  return (
    <div className="flex items-end gap-1 h-12">
      {data.map((d, i) => (
        <div key={i} className="flex-1 flex flex-col items-center gap-1">
          <div className="w-full bg-accent/80 rounded-t transition-all duration-700"
            style={{ height: `${Math.round((d.count / max) * 48)}px` }}
            title={`${d.date}: ${d.count} deals`} />
          <span className="text-[8px] text-[#8a8c91]">{d.date.slice(5)}</span>
        </div>
      ))}
    </div>
  );
}

const REFRESH_INTERVAL = 30_000;

export default function MonitoringPage() {
  const account = useActiveAccount();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [countdown, setCountdown] = useState(REFRESH_INTERVAL / 1000);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!account) { setCheckingRole(false); return; }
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

  const fetchMetrics = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    setError(null);
    try {
      const nonce = crypto.randomUUID();
      const message = `KOVA_ADMIN_METRICS:${Date.now()}:${nonce}`;
      const signature = await account.signMessage({ message });
      const res = await fetch('/api/admin/metrics', {
        headers: { 'x-agent-auth': JSON.stringify({ wallet: account.address, signature, message }) },
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed');
      setMetrics(await res.json());
      setLastRefresh(new Date());
      setCountdown(REFRESH_INTERVAL / 1000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally { setLoading(false); }
  }, [account]);

  useEffect(() => {
    if (userRole !== 'admin') return;
    setTimeout(() => fetchMetrics(), 0);
    const interval = setInterval(() => { if (!paused) fetchMetrics(); }, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [userRole, fetchMetrics, paused]);

  useEffect(() => {
    if (userRole !== 'admin') return;
    const tick = setInterval(() => setCountdown(c => (paused || c <= 0) ? c : c - 1), 1000);
    return () => clearInterval(tick);
  }, [userRole, paused]);

  useAdminShortcuts(fetchMetrics, userRole === 'admin');

  if (checkingRole) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center lg:pl-64">
      <Sidebar />
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  if (!account || userRole !== 'admin') return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center px-6 lg:pl-64">
      <Sidebar />
      <div className="max-w-md text-center">
        <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-5">
          <ShieldCheck className="text-red-600" size={28} strokeWidth={1.5} />
        </div>
        <h2 className="text-xl font-semibold mb-2">Access Denied</h2>
        <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-2.5 text-sm font-medium shadow-lg">
          Return to Vault
        </Link>
      </div>
    </div>
  );

  const dealStatusMax = metrics ? Math.max(metrics.released_deals, metrics.funded_deals, metrics.pending_deals, metrics.disputed_deals, 1) : 1;

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col lg:flex-row justify-between lg:items-end gap-6 mb-10">
          <div>
            <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-3">
              <ArrowLeft size={14} strokeWidth={1.5} /> Admin
            </Link>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Platform <span className="font-serif-accent">Monitor</span></h1>
          </div>
          <div className="flex items-center gap-4 flex-wrap">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white border border-black/5 px-3 py-1.5 text-[10px] text-[#8a8c91]">
              <Keyboard size={11} strokeWidth={1.5} /> 1–4 switch pages · R refresh
            </span>
            {lastRefresh && (
              <p className="text-xs text-[#8a8c91]">
                Updated {lastRefresh.toLocaleTimeString()} · {paused ? "paused" : `refresh in ${countdown}s`}
              </p>
            )}
            <button onClick={() => setPaused(p => !p)}
              className="inline-flex items-center gap-2 border border-black/10 px-4 py-2 text-xs font-medium rounded-full hover:bg-white transition">
              {paused ? <Play size={12} strokeWidth={1.5} /> : <Pause size={12} strokeWidth={1.5} />}
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button onClick={() => { setPaused(false); fetchMetrics(); }} disabled={loading}
              className="inline-flex items-center gap-2 border border-black/10 px-4 py-2 text-xs font-medium rounded-full hover:bg-white transition disabled:opacity-50">
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} strokeWidth={1.5} /> Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700 rounded-xl">
            {error}
          </div>
        )}

        {loading && !metrics ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="bg-white border border-black/5 p-5 h-24 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : metrics && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-8">

            {/* System status */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <Activity size={12} strokeWidth={1.5} /> System Status
              </p>
              <div className="flex flex-wrap gap-2">
                {["API Gateway", "Database", "Escrow Vault", "Paystack", "ALATPay", "Celo RPC", "Webhooks"].map(s => (
                  <span key={s} className="inline-flex items-center gap-2 rounded-full border border-black/5 bg-white px-3.5 py-2 text-xs font-medium text-[#55575c] shadow-sm">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-60 animate-ping" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" />
                    </span>
                    {s}
                    <span className="text-[10px] text-[#8a8c91]">· {lastRefresh ? lastRefresh.toLocaleTimeString() : "—"}</span>
                  </span>
                ))}
              </div>
            </section>

            {/* Users */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <Users size={12} strokeWidth={1.5} /> Users
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard icon={Users} label="Total Users" value={metrics.total_users.toLocaleString()} />
                <StatCard icon={Activity} label="New Today" value={metrics.new_users_today} sub="24h" accent="accent" />
                <StatCard icon={TrendingUp} label="New This Week" value={metrics.new_users_week} sub="7 days" />
                <StatCard icon={Package} label="Vendors" value={metrics.vendors} />
              </div>
            </section>

            {/* Deals */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <ShieldCheck size={12} strokeWidth={1.5} /> Escrow Deals
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard icon={ShieldCheck} label="Total Deals" value={metrics.total_deals.toLocaleString()} />
                <StatCard icon={Activity} label="Today" value={metrics.deals_today} sub="24h" accent="accent" />
                <StatCard icon={TrendingUp} label="This Week" value={metrics.deals_week} sub="7 days" />
                <StatCard icon={AlertCircle} label="Open Disputes" value={metrics.open_disputes} accent="red-500" />
              </div>
            </section>

            {/* Volume & Revenue */}
            <section>
              <p className="text-xs text-[#8a8c91] font-medium mb-3 flex items-center gap-2">
                <DollarSign size={12} strokeWidth={1.5} /> Volume & Revenue
              </p>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard icon={DollarSign} label="Total Volume" value={`₦${metrics.total_volume_naira.toLocaleString()}`} />
                <StatCard icon={DollarSign} label="Locked" value={`₦${metrics.locked_volume_naira.toLocaleString()}`} sub="funded deals" />
                <StatCard icon={DollarSign} label="Released" value={`₦${metrics.released_volume_naira.toLocaleString()}`} />
                <StatCard icon={TrendingUp} label="Revenue" value={`₦${metrics.total_revenue_naira.toLocaleString()}`} sub="fees collected" accent="accent" />
              </div>
            </section>

            {/* Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm space-y-4">
                <p className="text-xs text-[#8a8c91] font-medium flex items-center gap-2">
                  <BarChart2 size={12} strokeWidth={1.5} /> Deal Status
                </p>
                <MiniBar label="Released" value={metrics.released_deals} max={dealStatusMax} color="green-400" />
                <MiniBar label="Funded" value={metrics.funded_deals} max={dealStatusMax} color="accent" />
                <MiniBar label="Pending" value={metrics.pending_deals} max={dealStatusMax} />
                <MiniBar label="Disputed" value={metrics.disputed_deals} max={dealStatusMax} color="red-400" />
                <MiniBar label="Refunded" value={metrics.refunded_deals} max={dealStatusMax} color="yellow-400" />
                <div className="pt-3 border-t border-black/5 flex justify-between text-xs">
                  <span className="text-[#8a8c91]">Dispute Rate</span>
                  <span className={`font-semibold ${metrics.dispute_rate > 10 ? 'text-red-600' : 'text-green-600'}`}>
                    {metrics.dispute_rate}%
                  </span>
                </div>
              </div>

              <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm">
                <p className="text-xs text-[#8a8c91] font-medium mb-4 flex items-center gap-2">
                  <Activity size={12} strokeWidth={1.5} /> Deals — Last 7 Days
                </p>
                {metrics.daily_deals && metrics.daily_deals.length > 0 ? (
                  <SparkLine data={metrics.daily_deals} />
                ) : (
                  <p className="text-xs text-[#8a8c91] text-center py-8">No data yet</p>
                )}
                <div className="mt-4 flex justify-between text-xs text-[#8a8c91]">
                  <span>Volume this week</span>
                  <span className="font-semibold">₦{metrics.volume_week_naira.toLocaleString()}</span>
                </div>
              </div>

              <div className="bg-white border border-black/5 p-6 rounded-xl shadow-sm space-y-4">
                <p className="text-xs text-[#8a8c91] font-medium flex items-center gap-2">
                  <Package size={12} strokeWidth={1.5} /> Top Items
                </p>
                {metrics.top_items && metrics.top_items.length > 0 ? (
                  metrics.top_items.map((item, i) => (
                    <MiniBar key={i} label={item.item} value={item.count} max={metrics.top_items![0].count} color="accent" />
                  ))
                ) : (
                  <p className="text-xs text-[#8a8c91] text-center py-8">No data yet</p>
                )}
              </div>
            </div>

            <p className="text-[10px] text-[#8a8c91] text-right">
              Data as of {new Date(metrics.generated_at).toLocaleString()}
            </p>
          </motion.div>
        )}
      </div>
      </div>
    </div>
  );
}
