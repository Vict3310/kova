"use client";

import React, { useState, useEffect } from "react";
import { User, Store, Phone, ShieldCheck, Save, ArrowLeft } from "lucide-react";
import { useActiveAccount } from "thirdweb/react";
import { useToast } from "@/components/Toast";
import Sidebar from "@/components/Sidebar";
import { useCallback } from "react";
import Link from "next/link";

interface ProfileData {
  full_name: string;
  phone_number: string;
  shop_name: string;
  wallet_address: string;
}

export default function ProfilePage() {
  const account = useActiveAccount();
  const address = account?.address;
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState<ProfileData>({
    full_name: "",
    phone_number: "",
    shop_name: "",
    wallet_address: ""
  });

  const signEnvelope = useCallback(async (purpose: string) => {
    if (!account) return null;
    const message = JSON.stringify({ purpose, nonce: crypto.randomUUID(), timestamp: Date.now() });
    const signature = await account.signMessage({ message });
    return { signature, message };
  }, [account]);

  const fetchProfile = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    try {
      const signed = await signEnvelope("PROFILE_READ");
      if (!signed) return;
      const params = new URLSearchParams({ wallet: address, ...signed });
      const res = await fetch(`/api/profile?${params.toString()}`);
      const data = await res.json();
      if (res.ok && data.profile) {
        setProfile({
          full_name: data.profile.full_name || "",
          phone_number: data.profile.phone_number || "",
          shop_name: data.profile.shop_name || "",
          wallet_address: address
        });
      }
    } catch (err) {
      console.error('[Profile] fetchProfile failed:', err);
    } finally {
      setLoading(false);
    }
  }, [address, signEnvelope]);

  useEffect(() => {
    if (address) fetchProfile();
  }, [address, fetchProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.address) return showToast("Connect your wallet first.", "error");
    setSaving(true);
    try {
      const signed = await signEnvelope("PROFILE_UPDATE");
      if (!signed) return;
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: account.address,
          ...signed,
          full_name: profile.full_name,
          phone_number: profile.phone_number,
          shop_name: profile.shop_name,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update profile");
      }
      showToast("Profile updated!", "success");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Failed to update profile.", "error");
    }
    setSaving(false);
  };

  if (loading) return (
    <div className="min-h-screen bg-[#ECEDEE] flex items-center justify-center">
      <div className="h-8 w-8 rounded-full border-2 border-accent/30 border-t-accent animate-spin" />
    </div>
  );

  return (
    <div className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-16 px-4 pb-28 lg:pb-16">
      <div className="max-w-4xl mx-auto">
        <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm text-[#8a8c91] hover:text-[#232427] transition mb-8">
          <ArrowLeft size={14} strokeWidth={1.5} /> Back to Vault
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
          {/* Profile card */}
          <div className="lg:col-span-2">
            <div className="bg-white border border-black/5 rounded-2xl p-8 text-center shadow-sm">
              <div className="w-24 h-24 rounded-2xl bg-accent/10 flex items-center justify-center mx-auto mb-4">
                <User size={36} className="text-accent" strokeWidth={1.5} />
              </div>
              <h3 className="text-lg font-semibold">{profile.full_name || "New Trader"}</h3>
              <p className="text-xs text-[#8a8c91] font-mono mt-1">{address?.slice(0, 6)}...{address?.slice(-4)}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-100 text-green-700 text-xs font-medium rounded-full">
                <ShieldCheck size={12} strokeWidth={1.5} /> Wallet Verified
              </div>
            </div>
          </div>

          {/* Edit form */}
          <div className="lg:col-span-3">
            <form onSubmit={handleSave} className="bg-white border border-black/5 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label className="flex items-center gap-2 text-xs text-[#8a8c91] font-medium mb-2">
                    <User size={12} strokeWidth={1.5} /> Full Name
                  </label>
                  <input type="text" value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
                    className="w-full bg-[#F4F5F5] border border-black/10 p-3 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 rounded-xl text-sm font-medium"
                    placeholder="Your name" />
                </div>
                <div>
                  <label className="flex items-center gap-2 text-xs text-[#8a8c91] font-medium mb-2">
                    <Phone size={12} strokeWidth={1.5} /> Phone
                  </label>
                  <input type="text" value={profile.phone_number} onChange={(e) => setProfile({ ...profile, phone_number: e.target.value })}
                    className="w-full bg-[#F4F5F5] border border-black/10 p-3 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 rounded-xl text-sm font-medium"
                    placeholder="+234..." />
                </div>
              </div>
              <div>
                <label className="flex items-center gap-2 text-xs text-[#8a8c91] font-medium mb-2">
                  <Store size={12} strokeWidth={1.5} /> Shop Name
                </label>
                <input type="text" value={profile.shop_name} onChange={(e) => setProfile({ ...profile, shop_name: e.target.value })}
                  className="w-full bg-[#F4F5F5] border border-black/10 p-3 outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/10 rounded-xl text-sm font-medium"
                  placeholder="e.g. Victor's Electronics" />
              </div>
              <button type="submit" disabled={saving}
                className="w-full bg-[#171719] text-white py-3 text-xs font-medium rounded-full shadow-lg hover:shadow-xl flex items-center justify-center gap-2 disabled:opacity-50">
                <Save size={12} strokeWidth={1.5} /> {saving ? "Saving..." : "Update Profile"}
              </button>
            </form>
              </div>
          </div>
        </div>
      </div>
      </div>
  );
}
