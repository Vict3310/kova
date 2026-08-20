"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useActiveAccount, useActiveWallet, useDisconnect } from "thirdweb/react";
import {
  Lock, LayoutDashboard, Store, Settings,
  Shield, Activity, BarChart2, Power, Wallet, LogOut
} from "lucide-react";

interface ProfileData { role?: string }

const NAV_LINKS = [
  { href: "/dashboard", label: "Vault", icon: LayoutDashboard, match: (p: string) => p === '/dashboard' || p.startsWith('/dashboard/') },
  { href: "/deals", label: "Marketplace", icon: Store, match: (p: string) => p === '/deals' || p.startsWith('/deal/') || p.startsWith('/receipt/') || p.startsWith('/payouts/') || p === '/refund-status' },
  { href: "/settings", label: "Settings", icon: Settings, match: (p: string) => p === '/settings' || p.startsWith('/profile') },
] as const;

const ADMIN_LINKS = [
  { href: "/admin/disputes", label: "Disputes", icon: Shield },
  { href: "/admin/monitoring", label: "Monitoring", icon: Activity },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart2 },
] as const;

export default function Sidebar() {
  const account = useActiveAccount();
  const activeWallet = useActiveWallet();
  const { disconnect } = useDisconnect();
  const pathname = usePathname() || '';
  const [role, setRole] = useState<string | undefined>(() => {
    try { return localStorage.getItem('kova_role') || undefined; } catch { return undefined; }
  });

  // If we're already on an admin page, the server gating is the real gate —
  // show admin links regardless so the section can't be hidden by a bad fetch.
  const onAdminPath = pathname.startsWith('/admin');

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const fetchRole = async () => {
      if (!account) return;
      try {
        const nonce = crypto.randomUUID();
        const timestamp = Date.now();
        const message = JSON.stringify({ purpose: "PROFILE_READ", nonce, timestamp });
        const signature = await account.signMessage({ message });
        // Timeout so a hanging wallet (or network) can never block the UI.
        const res = await Promise.race([
          fetch("/api/profile", {
            method: "GET",
            headers: { "Content-Type": "application/json", "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }) },
          }),
          new Promise<Response>((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000)),
        ]);
        if (!res.ok) return;
        const json = (await res.json()) as ProfileData;
        if (cancelled) return;
        setRole(json.role);
        try { localStorage.setItem('kova_role', json.role || ''); } catch { /* ignore */ }
      } catch {
        // Transient failure — retry once shortly after; keep cached role meanwhile.
        retryTimer = setTimeout(fetchRole, 2000);
      }
    };

    fetchRole();
    return () => { cancelled = true; if (retryTimer) clearTimeout(retryTimer); };
  }, [account?.address, account]);

  const isAdmin = role === 'admin' || onAdminPath;
  const resetSession = () => {
    localStorage.removeItem('wallet');
    sessionStorage.clear();
    window.location.reload();
  };

  return (
    <>
      {/* ═══════════ SIDEBAR (desktop) ═══════════ */}
      <aside className="hidden lg:flex fixed left-0 top-0 bottom-0 z-30 w-64 flex-col border-r border-black/5 bg-white/90 backdrop-blur-xl">
        <div className="p-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171719] text-white">
              <Lock size={16} strokeWidth={1.5} />
            </span>
            <span className="text-lg font-semibold tracking-tight">
              K<span className="text-accent">OVA</span>
            </span>
          </Link>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {NAV_LINKS.map(({ href, label, icon: Icon, match }) => {
            const active = match(pathname);
            return (
              <Link key={href} href={href}
                className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition ${active ? 'bg-[#171719] text-white shadow-sm' : 'text-[#55575c] hover:bg-black/5 hover:text-[#232427]'}`}>
                <Icon size={16} strokeWidth={1.5} /> {label}
              </Link>
            );
          })}

          {isAdmin && (
            <>
              <p className="px-4 pt-5 pb-1 text-[10px] font-semibold uppercase tracking-widest text-[#8a8c91]">Admin</p>
              {ADMIN_LINKS.map(({ href, label, icon: Icon }) => {
                const active = pathname.startsWith(href);
                return (
                  <Link key={href} href={href}
                    className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition ${active ? 'bg-[#171719] text-white shadow-sm' : 'text-[#55575c] hover:bg-black/5 hover:text-[#232427]'}`}>
                    <Icon size={16} strokeWidth={1.5} /> {label}
                  </Link>
                );
              })}
            </>
          )}
        </nav>

        <div className="border-t border-black/5 p-4">
          {account ? (
            <>
              <div className="flex items-center gap-2.5 rounded-xl bg-[#F4F5F5] px-3 py-2.5 mb-2">
                <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse shrink-0" />
                <span className="text-xs font-medium text-[#232427] truncate">
                  {account.address.slice(0, 6)}…{account.address.slice(-4)}
                </span>
              </div>
              <button onClick={resetSession}
                className="pressable w-full rounded-full border border-red-200 text-red-500 py-2 text-xs font-medium hover:bg-red-50 hover:text-red-600 transition">
                <span className="inline-flex items-center gap-1.5"><Power size={12} strokeWidth={1.5} /> Reset Session</span>
              </button>
            </>
          ) : (
            <Link href="/dashboard"
              className="flex items-center justify-center gap-2 rounded-full bg-[#171719] text-white py-2.5 text-xs font-medium shadow-lg pressable">
              <Wallet size={13} strokeWidth={1.5} /> Connect Wallet
            </Link>
          )}
        </div>
      </aside>

      {/* ═══════════ BOTTOM BAR (mobile) ═══════════ */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-black/5 bg-white/90 backdrop-blur-xl px-3 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-2">
        <div className="flex items-center justify-around max-w-md mx-auto">
          {NAV_LINKS.map(({ href, label, icon: Icon, match }) => {
            const active = match(pathname);
            return (
              <Link key={href} href={href}
                className={`flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[10px] font-medium transition ${active ? 'text-[#232427]' : 'text-[#8a8c91]'}`}>
                <Icon size={18} strokeWidth={1.5} className={active ? 'text-accent' : ''} /> {label}
              </Link>
            );
          })}
          {isAdmin && (
            <>
              {ADMIN_LINKS.slice(0, 2).map(({ href, label, icon: Icon }) => {
                const active = pathname.startsWith(href);
                return (
                  <Link key={href} href={href}
                    className={`flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[10px] font-medium transition ${active ? 'text-[#232427]' : 'text-[#8a8c91]'}`}>
                    <Icon size={18} strokeWidth={1.5} className={active ? 'text-accent' : ''} /> {label}
                  </Link>
                );
              })}
            </>
          )}
          {account && (
            <button onClick={() => { if (activeWallet) disconnect(activeWallet); }}
              title="Disconnect"
              className="flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[10px] font-medium text-[#8a8c91]">
              <LogOut size={18} strokeWidth={1.5} /> Exit
            </button>
          )}
        </div>
      </nav>
    </>
  );
}