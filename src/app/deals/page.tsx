"use client";

import React from "react";
import DealSearchFilter from "@/components/DealSearchFilter";
import Sidebar from "@/components/Sidebar";

export default function DealsPage() {
  return (
    <main className="min-h-screen bg-[#ECEDEE]">
      <Sidebar />
      <div className="lg:pl-64 py-10 px-4 pb-28 lg:pb-10">
        <div className="max-w-[1440px] mx-auto">
          <div className="mb-8 px-4 sm:px-6 lg:px-8">
            <h1 className="text-3xl font-semibold text-[#232427] mb-2">Marketplace</h1>
            <p className="text-[#8a8c91]">Browse and search for active deals on SafeTrade.</p>
          </div>

          <DealSearchFilter />
        </div>
      </div>
    </main>
  );
}
