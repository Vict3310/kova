"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// Admin keyboard shortcuts:
//   1 → /admin      2 → /admin/disputes
//   3 → /admin/monitoring   4 → /admin/analytics
//   r → refresh current page data
export function useAdminShortcuts(refresh: () => void, enabled: boolean) {
  const router = useRouter();
  const refreshRef = useRef(refresh);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') router.push('/admin');
      else if (e.key === '2') router.push('/admin/disputes');
      else if (e.key === '3') router.push('/admin/monitoring');
      else if (e.key === '4') router.push('/admin/analytics');
      else if (e.key.toLowerCase() === 'r') refreshRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, router]);
}