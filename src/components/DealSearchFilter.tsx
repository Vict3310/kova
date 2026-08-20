"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  X,
  ArrowUpDown,
  Eye,
  ChevronLeft,
  ChevronRight,
  Package,
  SlidersHorizontal,
  Tag,
  TrendingUp,
  Bookmark,
} from "lucide-react";
import { useActiveAccount } from "thirdweb/react";

// ── Types ────────────────────────────────────────────────────────────────────

interface Deal {
  id: string;
  title: string;
  description: string | null;
  category: string;
  price_celo: number;
  price_naira: number;
  vendor_wallet: string;
  vendor_id: string;
  status: string;
  is_featured?: boolean;
  view_count?: number;
  created_at: string;
  vendor_name?: string;
}

interface Category {
  name: string;
  count: number;
}

interface SearchResults {
  results: Deal[];
  total: number;
  query: string;
}

interface ListResponse {
  deals: Deal[];
  total: number;
  page: number;
  totalPages: number;
}

interface DealSearchFilterProps {
  onDealSelect?: (deal: Deal) => void;
  initialCategory?: string;
  limit?: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const SORT_OPTIONS = [
  { value: "newest", label: "Newest First" },
  { value: "price_asc", label: "Price: Low → High" },
  { value: "price_desc", label: "Price: High → Low" },
];

const DEFAULT_CATEGORIES: Category[] = [
  { name: "General", count: 0 },
  { name: "Electronics", count: 0 },
  { name: "Services", count: 0 },
  { name: "Digital", count: 0 },
  { name: "Physical Goods", count: 0 },
];

const LIMIT_OPTIONS = [12, 24, 48];

function formatNaira(amount: number): string {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

// ── Skeleton card ────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-black/5 bg-white p-5 shadow-sm"
    >
      <div className="h-4 w-3/4 rounded-lg bg-[#F4F5F5] animate-pulse mb-3" />
      <div className="h-3 w-1/2 rounded-lg bg-[#F4F5F5] animate-pulse mb-4" />
      <div className="flex items-center justify-between">
        <div className="h-5 w-16 rounded-full bg-[#F4F5F5] animate-pulse" />
        <div className="h-4 w-20 rounded-lg bg-[#F4F5F5] animate-pulse" />
      </div>
    </motion.div>
  );
}

// ── Deal card ────────────────────────────────────────────────────────────────

function DealCard({
  deal,
  index,
  saved,
  onToggleSave,
  saving,
}: {
  deal: Deal;
  index: number;
  saved: boolean;
  onToggleSave: (id: string) => void;
  saving: boolean;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.2, delay: index * 0.03 }}
      whileHover={{ y: -4, boxShadow: "0 12px 28px -12px rgba(35,36,39,0.18)" }}
      className="group rounded-2xl border border-black/5 bg-white p-5 shadow-sm transition-colors hover:border-accent/30"
    >
      {/* Header: title + category badge */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <h3 className="text-sm font-semibold text-[#232427] line-clamp-2 leading-snug group-hover:text-accent transition-colors">
          {deal.title}
        </h3>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => onToggleSave(deal.id)}
            disabled={saving}
            title={saved ? "Remove from saved" : "Save deal"}
            aria-label={saved ? "Remove from saved" : "Save deal"}
            className={`flex h-7 w-7 items-center justify-center rounded-full border transition-all pressable disabled:opacity-40 ${saved
                ? "border-accent/40 bg-accent/10 text-accent"
                : "border-black/10 bg-white text-[#8a8c91] hover:text-accent hover:border-accent/30"
              }`}
          >
            <Bookmark size={13} strokeWidth={1.5} className={saved ? "fill-accent" : ""} />
          </button>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F5F5] text-[10px] font-medium text-[#55575c] px-2 py-1">
            <Tag size={10} strokeWidth={1.5} />
            {deal.category}
          </span>
        </div>
      </div>

      {/* Price */}
      <p className="text-lg font-bold text-[#232427] mb-1">
        {formatNaira(deal.price_naira)}
      </p>

      {/* Vendor + views */}
      <div className="flex items-center justify-between mt-4 pt-3 border-t border-black/5">
        <span className="text-xs text-[#8a8c91] truncate max-w-[120px]">
          {deal.vendor_name || `Vendor #${deal.vendor_id.slice(0, 6)}`}
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] text-[#8a8c91]">
          <Eye size={12} strokeWidth={1.5} />
          {deal.view_count ?? 0}
        </span>
      </div>
    </motion.div>
  );
}

// ── Main component ───────────────────────────────────────────────────────────

export default function DealSearchFilter({
  onDealSelect,
  initialCategory,
  limit: propLimit = 12,
}: DealSearchFilterProps) {
  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery, 300);
  const [searchResults, setSearchResults] = useState<Deal[]>([]);
  const [searching, setSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);

  // Filter state
  const [filterOpen, setFilterOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(
    initialCategory ?? null
  );
  const [minPrice, setMinPrice] = useState<string>("");
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("newest");
  const [minPriceNum, setMinPriceNum] = useState<number>(0);
  const [maxPriceNum, setMaxPriceNum] = useState<number>(Infinity);

  // Results state
  const [deals, setDeals] = useState<Deal[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [loading, setLoading] = useState(true);
  const [useSearchResults, setUseSearchResults] = useState(false);

  // Limit for list endpoint
  const [listLimit, setListLimit] = useState(propLimit);

  const account = useActiveAccount();

  // ── Saved deals (wishlist) ────────────────────────────────────────────
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const [saveBusyId, setSaveBusyId] = useState<string | null>(null);

  const fetchSaved = useCallback(async () => {
    if (!account?.address) { setSavedIds(new Set()); return; }
    try {
      const message = JSON.stringify({ purpose: "SAVED_DEALS", nonce: crypto.randomUUID(), timestamp: Date.now() });
      const signature = await account.signMessage({ message });
      const res = await fetch("/api/saved-deals", {
        method: "GET",
        headers: { "Content-Type": "application/json", "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }) },
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.saved)) setSavedIds(new Set(data.saved));
    } catch { /* wallet refused or offline */ }
  }, [account]);

  useEffect(() => { fetchSaved(); }, [fetchSaved]);

  const toggleSave = async (dealId: string) => {
    if (!account?.address) return;
    setSaveBusyId(dealId);
    try {
      const message = JSON.stringify({ purpose: "SAVED_DEALS", nonce: crypto.randomUUID(), timestamp: Date.now() });
      const signature = await account.signMessage({ message });
      const res = await fetch("/api/saved-deals", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-agent-auth": JSON.stringify({ wallet: account.address, signature, message }) },
        body: JSON.stringify({ deal_id: dealId }),
      });
      const data = await res.json();
      if (res.ok && typeof data.saved === 'boolean') {
        setSavedIds((prev) => {
          const next = new Set(prev);
          if (data.saved) next.add(dealId); else next.delete(dealId);
          return next;
        });
        if (data.saved && showSavedOnly) { /* stays visible */ }
      }
    } catch { /* offline */ }
    setSaveBusyId(null);
  };

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLFormElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // ── Fetch categories on mount ──────────────────────────────────────────

  useEffect(() => {
    fetch("/api/deals/categories")
      .then((r) => r.json())
      .then((data) => {
        if (data.categories && data.categories.length > 0) {
          setCategories(data.categories);
        }
      })
      .catch(() => { });
  }, []);

  // ── Debounced search ───────────────────────────────────────────────────

  useEffect(() => {
    if (!debouncedSearch || debouncedSearch.length < 2) {
      setSearchResults([]);
      return;
    }

    setSearching(true);
    fetch(`/api/deals/search?q=${encodeURIComponent(debouncedSearch)}`)
      .then((r) => r.json() as Promise<SearchResults>)
      .then((data) => {
        setSearchResults(data.results ?? []);
        setShowSearchDropdown(true);
      })
      .catch(() => { })
      .finally(() => setSearching(false));
  }, [debouncedSearch]);

  // ── Load deals (list API) ──────────────────────────────────────────────

  const loadDeals = useCallback(
    async (pageNum: number) => {
      setLoading(true);
      setUseSearchResults(false);
      setPage(pageNum);

      const params = new URLSearchParams({
        page: String(pageNum),
        limit: String(listLimit),
        sortBy,
      });

      if (selectedCategory) params.set("category", selectedCategory);
      if (minPriceNum > 0) params.set("minPrice", String(minPriceNum));
      if (maxPriceNum < Infinity) params.set("maxPrice", String(maxPriceNum));

      try {
        const res = await fetch(`/api/deals/list?${params}`);
        const data = await res.json() as ListResponse;
        setDeals(data.deals ?? []);
        setTotalPages(data.totalPages ?? 1);
        setTotalResults(data.total ?? 0);
      } catch {
        setDeals([]);
        setTotalPages(1);
        setTotalResults(0);
      } finally {
        setLoading(false);
      }
    },
    [selectedCategory, minPriceNum, maxPriceNum, sortBy, listLimit]
  );

  // Initial load
  useEffect(() => {
    loadDeals(1);
  }, [loadDeals]);

  // ── Handlers ───────────────────────────────────────────────────────────

  const handleSelectSearchResult = (deal: Deal) => {
    setSearchQuery("");
    setShowSearchDropdown(false);
    setUseSearchResults(true);
    setDeals([deal]);
    setTotalPages(1);
    setTotalResults(1);
    if (onDealSelect) onDealSelect(deal);
  };

  const handleApplyFilters = () => {
    // Parse prices
    const mp = parseFloat(minPrice);
    const xp = parseFloat(maxPrice);
    setMinPriceNum(Number.isFinite(mp) && mp > 0 ? mp : 0);
    setMaxPriceNum(Number.isFinite(xp) && xp > 0 ? xp : Infinity);
    setFilterOpen(false);
    loadDeals(1);
  };

  const handleReset = () => {
    setSearchQuery("");
    setSelectedCategory(null);
    setMinPrice("");
    setMaxPrice("");
    setSortBy("newest");
    setMinPriceNum(0);
    setMaxPriceNum(Infinity);
    setUseSearchResults(false);
    loadDeals(1);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!debouncedSearch || debouncedSearch.length < 2) return;
    setUseSearchResults(true);
    setShowSearchDropdown(false);
  };

  // ── Current display data ───────────────────────────────────────────────

  const displayDeals = useSearchResults ? deals : deals;
  const showResults = useSearchResults && debouncedSearch.length >= 2;
  const visibleDeals = showSavedOnly ? displayDeals.filter((d) => savedIds.has(d.id)) : displayDeals;

  return (
    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* ── Top bar: search + filter toggle ────────────────────────────── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-6">
        {/* Search bar */}
        <form onSubmit={handleSearchSubmit} className="flex-1 relative" ref={searchRef}>
          <div className="relative">
            <Search
              size={16}
              className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8a8c91] pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => {
                if (debouncedSearch.length >= 2) setShowSearchDropdown(true);
              }}
              placeholder="Search deals by title, category..."
              className="w-full pl-11 pr-10 py-3 rounded-xl border border-black/10 bg-white text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 placeholder:text-[#8a8c91] transition-all"
            />
            {searching && (
              <div className="absolute right-4 top-1/2 -translate-y-1/2">
                <div className="w-4 h-4 border-2 border-accent/40 border-t-accent rounded-full animate-spin" />
              </div>
            )}
          </div>

          {/* Search dropdown */}
          <AnimatePresence>
            {showSearchDropdown && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
                className="absolute left-0 right-0 top-full mt-2 bg-white rounded-xl border border-black/10 shadow-xl z-50 overflow-hidden"
              >
                {searchResults.length > 0 ? (
                  <div className="max-h-72 overflow-y-auto">
                    {searchResults.map((deal) => (
                      <button
                        key={deal.id}
                        onMouseDown={() => handleSelectSearchResult(deal)}
                        className="w-full flex items-center gap-4 px-4 py-3 text-left hover:bg-[#F4F5F5] transition-colors border-b border-black/5 last:border-0"
                      >
                        <div className="shrink-0 w-9 h-9 rounded-lg bg-[#F4F5F5] flex items-center justify-center">
                          <Package size={16} className="text-[#8a8c91]" strokeWidth={1.5} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-[#232427] truncate">{deal.title}</p>
                          <p className="text-xs text-[#8a8c91] truncate">
                            {deal.category} · {formatNaira(deal.price_naira)}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="px-4 py-6 text-center text-sm text-[#8a8c91]">
                    {searching ? "Searching..." : "No results"}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </form>

        {/* Saved deals toggle */}
        {account && (
          <button
            onClick={() => { setShowSavedOnly((v) => !v); setPage(1); }}
            className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-medium transition-all pressable ${showSavedOnly
                ? "bg-accent text-white border-accent shadow-sm"
                : "bg-white border-black/10 text-[#55575c] hover:bg-[#F4F5F5]"
              }`}
          >
            <Bookmark size={15} strokeWidth={1.5} className={showSavedOnly ? "fill-white" : ""} />
            Saved
            {savedIds.size > 0 && (
              <span className={`min-w-[18px] h-[18px] rounded-full text-[10px] font-bold flex items-center justify-center px-1 ${showSavedOnly ? "bg-white/20" : "bg-accent/10 text-accent"}`}>
                {savedIds.size}
              </span>
            )}
          </button>
        )}

        {/* Filter toggle button */}
        <div className="relative" ref={filterRef}>
          <button
            onClick={() => setFilterOpen(!filterOpen)}
            className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl border text-sm font-medium transition-all ${filterOpen
                ? "bg-[#171719] text-white border-[#171719]"
                : "bg-white border-black/10 text-[#55575c] hover:bg-[#F4F5F5]"
              }`}
          >
            <SlidersHorizontal size={16} strokeWidth={1.5} />
            Filters
            {(selectedCategory || minPriceNum > 0 || maxPriceNum < Infinity || sortBy !== "newest") && (
              <span className="w-2 h-2 rounded-full bg-accent" />
            )}
          </button>

          {/* Filter panel */}
          <AnimatePresence>
            {filterOpen && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                className="absolute right-0 top-full mt-2 w-80 bg-white rounded-2xl border border-black/10 shadow-xl p-5 z-50"
              >
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-[#232427]">Filters</h3>
                  <button
                    onClick={() => setFilterOpen(false)}
                    className="text-[#8a8c91] hover:text-[#232427] transition p-1"
                  >
                    <X size={16} strokeWidth={1.5} />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Category */}
                  <div>
                    <label className="block text-xs font-medium text-[#55575c] mb-1.5">
                      Category
                    </label>
                    <select
                      value={selectedCategory ?? ""}
                      onChange={(e) => setSelectedCategory(e.target.value || null)}
                      className="w-full px-3 py-2.5 rounded-lg border border-black/10 bg-white text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 appearance-none"
                    >
                      <option value="">All Categories</option>
                      {categories.map((cat) => (
                        <option key={cat.name} value={cat.name}>
                          {cat.name} ({cat.count})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Price range */}
                  <div>
                    <label className="block text-xs font-medium text-[#55575c] mb-1.5">
                      Price Range (₦)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={minPrice}
                        onChange={(e) => setMinPrice(e.target.value)}
                        placeholder="Min"
                        className="w-full px-3 py-2.5 rounded-lg border border-black/10 bg-white text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20"
                        min="0"
                      />
                      <span className="text-[#8a8c91]">—</span>
                      <input
                        type="number"
                        value={maxPrice}
                        onChange={(e) => setMaxPrice(e.target.value)}
                        placeholder="Max"
                        className="w-full px-3 py-2.5 rounded-lg border border-black/10 bg-white text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20"
                        min="0"
                      />
                    </div>
                  </div>

                  {/* Sort */}
                  <div>
                    <label className="block text-xs font-medium text-[#55575c] mb-1.5">
                      Sort By
                    </label>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-black/10 bg-white text-sm outline-none focus:border-accent/50 focus:ring-2 focus:ring-accent/20 appearance-none"
                    >
                      {SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Limit */}
                  <div>
                    <label className="block text-xs font-medium text-[#55575c] mb-1.5">
                      Per Page
                    </label>
                    <div className="flex gap-2">
                      {LIMIT_OPTIONS.map((l) => (
                        <button
                          key={l}
                          type="button"
                          onClick={() => setListLimit(l)}
                          className={`flex-1 py-2 text-xs font-medium rounded-lg border transition-all ${listLimit === l
                              ? "bg-[#171719] text-white border-[#171719]"
                              : "border-black/10 text-[#55575c] hover:bg-[#F4F5F5]"
                            }`}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Apply / Reset */}
                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={handleApplyFilters}
                      className="flex-1 rounded-xl bg-[#171719] text-white py-2.5 text-xs font-medium shadow-lg hover:shadow-xl transition-all"
                    >
                      Apply Filters
                    </button>
                    <button
                      onClick={() => {
                        setSelectedCategory(null);
                        setMinPrice("");
                        setMaxPrice("");
                        setSortBy("newest");
                      }}
                      className="px-4 py-2.5 text-xs font-medium text-[#8a8c91] hover:text-[#232427] transition rounded-xl border border-black/10 hover:bg-[#F4F5F5]"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── Active filter badges ───────────────────────────────────────── */}
      <AnimatePresence>
        {(selectedCategory || minPriceNum > 0 || maxPriceNum < Infinity || sortBy !== "newest") && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="flex flex-wrap items-center gap-2 mb-4"
          >
            {selectedCategory && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#232427] bg-white border border-black/10 rounded-full px-3 py-1.5">
                <Tag size={12} strokeWidth={1.5} />
                {selectedCategory}
                <button onClick={() => setSelectedCategory(null)} className="ml-1 text-[#8a8c91] hover:text-[#232427]">
                  <X size={12} strokeWidth={1.5} />
                </button>
              </span>
            )}
            {minPriceNum > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#232427] bg-white border border-black/10 rounded-full px-3 py-1.5">
                From {formatNaira(minPriceNum)}
                <button onClick={() => { setMinPrice(""); setMinPriceNum(0); }} className="ml-1 text-[#8a8c91] hover:text-[#232427]">
                  <X size={12} strokeWidth={1.5} />
                </button>
              </span>
            )}
            {maxPriceNum < Infinity && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#232427] bg-white border border-black/10 rounded-full px-3 py-1.5">
                Up to {formatNaira(maxPriceNum)}
                <button onClick={() => { setMaxPrice(""); setMaxPriceNum(Infinity); }} className="ml-1 text-[#8a8c91] hover:text-[#232427]">
                  <X size={12} strokeWidth={1.5} />
                </button>
              </span>
            )}
            {sortBy !== "newest" && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#232427] bg-white border border-black/10 rounded-full px-3 py-1.5">
                <TrendingUp size={12} strokeWidth={1.5} />
                {SORT_OPTIONS.find((s) => s.value === sortBy)?.label}
                <button onClick={() => setSortBy("newest")} className="ml-1 text-[#8a8c91] hover:text-[#232427]">
                  <X size={12} strokeWidth={1.5} />
                </button>
              </span>
            )}
            <button
              onClick={handleReset}
              className="text-xs text-accent hover:text-accent-dark font-medium transition"
            >
              Reset all
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Results header ─────────────────────────────────────────────── */}
      {!loading && totalResults > 0 && (
        <div className="flex items-center justify-between mb-4">
          <p className="text-sm text-[#8a8c91]">
            Showing <span className="font-semibold text-[#232427]">{visibleDeals.length}</span> of{" "}
            <span className="font-semibold text-[#232427]">{totalResults}</span> deals{showSavedOnly && " (saved)"}
          </p>
          <span className="inline-flex items-center gap-1 text-sm text-[#8a8c91]">
            <ArrowUpDown size={14} strokeWidth={1.5} />
            {SORT_OPTIONS.find((s) => s.value === sortBy)?.label}
          </span>
        </div>
      )}

      {/* ── Loading state ──────────────────────────────────────────────── */}
      {loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mb-8">
          {Array.from({ length: listLimit }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      )}

      {/* ── Results grid ───────────────────────────────────────────────── */}
      <AnimatePresence mode="wait">
        {!loading && (
          <motion.div
            key={`${page}-${sortBy}-${selectedCategory}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {visibleDeals.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mb-8">
                {visibleDeals.map((deal, index) => (
                  <DealCard
                    key={deal.id}
                    deal={deal}
                    index={index}
                    saved={savedIds.has(deal.id)}
                    onToggleSave={toggleSave}
                    saving={saveBusyId === deal.id}
                  />
                ))}
              </div>
            ) : (
              /* ── Empty state ────────────────────────────────────────────── */
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex flex-col items-center justify-center py-24 text-center"
              >
                <div className="w-20 h-20 rounded-2xl bg-[#F4F5F5] flex items-center justify-center mb-6">
                  <Bookmark size={32} className="text-[#8a8c91]" strokeWidth={1.5} />
                </div>
                <h3 className="text-lg font-semibold text-[#232427] mb-2">
                  {showSavedOnly ? "No saved deals yet" : showResults ? "No matching deals" : "No deals found"}
                </h3>
                <p className="text-sm text-[#8a8c91] mb-6 max-w-sm">
                  {showSavedOnly
                    ? "Tap the bookmark icon on any deal to save it here for later."
                    : showResults
                      ? `We couldn't find any deals matching "${debouncedSearch}".`
                      : "Try adjusting your filters or search terms to find what you're looking for."}
                </p>
                <button
                  onClick={showSavedOnly ? () => setShowSavedOnly(false) : handleReset}
                  className="inline-flex items-center gap-2 rounded-full bg-[#171719] text-white px-6 py-3 text-xs font-medium shadow-lg hover:shadow-xl transition-all"
                >
                  <X size={14} strokeWidth={1.5} />
                  {showSavedOnly ? "Browse all deals" : "Reset & Start Over"}
                </button>
              </motion.div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Pagination ─────────────────────────────────────────────────── */}
      {!loading && totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1}
            className="inline-flex items-center gap-1 px-4 py-2.5 rounded-xl border border-black/10 text-xs font-medium text-[#55575c] hover:bg-[#F4F5F5] transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronLeft size={14} strokeWidth={1.5} />
            Previous
          </button>

          <div className="flex items-center gap-1">
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => {
                // Show first, last, current, and neighbors
                if (p === 1 || p === totalPages) return true;
                if (Math.abs(p - page) <= 1) return true;
                return false;
              })
              .reduce<(number | "...")[]>((acc, p, idx, arr) => {
                if (idx > 0 && p - (arr[idx - 1] as number) > 1) {
                  acc.push("...");
                }
                acc.push(p);
                return acc;
              }, [])
              .map((pageNum, idx) =>
                pageNum === "..." ? (
                  <span key={`ellipsis-${idx}`} className="px-2 text-sm text-[#8a8c91]">
                    …
                  </span>
                ) : (
                  <button
                    key={pageNum}
                    onClick={() => setPage(pageNum as number)}
                    className={`w-9 h-9 rounded-xl text-xs font-medium transition-all ${page === pageNum
                        ? "bg-[#171719] text-white"
                        : "border border-black/10 text-[#55575c] hover:bg-[#F4F5F5]"
                      }`}
                  >
                    {pageNum}
                  </button>
                )
              )}
          </div>

          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page === totalPages}
            className="inline-flex items-center gap-1 px-4 py-2.5 rounded-xl border border-black/10 text-xs font-medium text-[#55575c] hover:bg-[#F4F5F5] transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Next
            <ChevronRight size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}
    </div>
  );
}
