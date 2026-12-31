import React, { useEffect, useMemo, useRef, useState } from "react";
import { BACK_PRIORITY, useAndroidBackLayer } from "../lib/androidBackButton.ts";
import { Search, ScanLine, Map as MapIcon, X, BookOpen, ArrowLeftRight, MapPin, Layers, ChevronDown, ChevronUp, ArrowUpDown } from "lucide-react";
import type { BookDoc, BorrowerDoc, CabinetDoc, LibraryMetaDoc, LoanDoc } from "../types.ts";
import {
  searchMobileBooks,
  groupMobileSetBySubSeries,
  formatBookDisplayParts,
  isVolumeRedundantWithGlobalRange,
  compareCatalogBooks,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  resolveBookAuthors,
  normalizeAuthorFilterKey,
  pickPreferredUnifiedAuthorLabel,
  joinAuthorsDisplay,
  isMultiAuthorBook,
  resolveBookTitles,
  joinTitlesDisplay,
  resolveBookCategories,
  normalizeCategoriesList,
  joinCategoriesDisplay,
  type MobileSetSubSeriesSection,
  type MobileSetVolumeGroup,
} from "../lib/torahSearch.ts";
import { useStrings } from "../lib/stringsContext.tsx";
import { setBugContextBarcode, setBugContextSearch } from "../lib/bugReportContext.ts";
import { LibraryMap2D } from "./LibraryMap2D.tsx";
import { OverflowShelfWallDiagram } from "./OverflowShelfWallDiagram.tsx";
import type { UnifiedShelfDoc } from "../../shared/torah/shelfModel.ts";
import {
  buildShiftedShelfVisualRows,
  computeProportionalNeighborRowSegments,
  computeShelfIncomingCoverage,
  detectTopRowNeighborOnlyShift,
  findIncomingShelfOverlaps,
  resolveCompactShelfTargetLayout,
  normalizeOverflowConfig,
} from "../../shared/torah/overflowShelfGeometry.ts";
import { BarcodeScannerModal } from "./BarcodeScannerModal.tsx";
import { SearchableSelect } from "./SearchableSelect.tsx";
import {
  computeCascadingFacets,
  reconcileCascadingFilterChange,
  type CascadingFilterState,
  type FacetBookItem,
  type FacetCabinetDef,
  type FacetDimension,
} from "../../shared/torah/cascadingFilters.ts";
import { compareHebrewStrings } from "../../shared/torah/volumeAndCoverage.ts";

interface SearchAndMapTabProps {
  books: BookDoc[];
  cabinets: CabinetDoc[];
  cabinetShelves?: UnifiedShelfDoc[];
  borrowers: BorrowerDoc[];
  loans: LoanDoc[];
  meta: LibraryMetaDoc;
  onJumpToCirculation: (action: "checkout" | "return", book: BookDoc) => void;
}

type StatusFilter = "all" | "available" | "loaned" | "reference";

function formatHeDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("he-IL");
}

function statusMeta(status: string): { label: string; dotClass: string; textClass: string } {
  switch (status) {
    case "available":
      return { label: "זמין", dotClass: "bg-emerald-500", textClass: "text-emerald-700 dark:text-emerald-400" };
    case "loaned":
      return { label: "מושאל", dotClass: "bg-amber-500", textClass: "text-amber-700 dark:text-amber-400" };
    case "reference":
      return { label: "לעיון בלבד", dotClass: "bg-sky-500", textClass: "text-sky-700 dark:text-sky-400" };
    case "lost":
      return { label: "חסר / אבד", dotClass: "bg-rose-500", textClass: "text-rose-700 dark:text-rose-400" };
    default:
      return { label: status || "לא ידוע", dotClass: "bg-slate-400", textClass: "text-[var(--otzar-text-muted)]" };
  }
}

export const SearchAndMapTab: React.FC<SearchAndMapTabProps> = ({
  books,
  cabinets,
  cabinetShelves = [],
  borrowers,
  loans,
  meta,
  onJumpToCirculation,
}) => {
  const { t } = useStrings();
  const [queryText, setQueryText] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedCabinetId, setSelectedCabinetId] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedBook, setSelectedBook] = useState<BookDoc | null>(null);

  useEffect(() => {
    setBugContextBarcode(selectedBook?.barcode || null);
  }, [selectedBook]);

  useEffect(() => {
    setBugContextSearch(queryText || null);
  }, [queryText]);

  useAndroidBackLayer(selectedBook !== null, BACK_PRIORITY.DIALOG_OR_MODAL, () => {
    setSelectedBook(null);
    return true;
  });
  const [sheetShowMap, setSheetShowMap] = useState(true);
  const [expandedVolGroup, setExpandedVolGroup] = useState<string | null>(null);
  const ALLOWED_MOBILE_SORTS = [
    "default", "volumes_asc", "volumes_desc", "torah_order",
    "title_asc", "title_desc", "author_asc", "publisher_asc",
    "year_desc", "location_asc",
  ] as const;
  const sanitizeMobileSortBy = (val: unknown): string =>
    ALLOWED_MOBILE_SORTS.find((k) => k === val) ?? "default";

  const [sortBy, setSortBy] = useState<string>(() => {
    try {
      return sanitizeMobileSortBy(localStorage.getItem("otzar_mobile_search_sort"));
    } catch {
      return "default";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("otzar_mobile_search_sort", sanitizeMobileSortBy(sortBy));
    } catch {}
  }, [sortBy]);
  const [shelfFilter, setShelfFilter] = useState<string>("all");
  const [setTypeFilter, setSetTypeFilter] = useState<"all" | "set_only" | "single_only">("all");
  const [specificSetFilter, setSpecificSetFilter] = useState<string>("all");
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [filterResetToast, setFilterResetToast] = useState<string | null>(null);
  const filterToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (filterToastTimerRef.current) {
        window.clearTimeout(filterToastTimerRef.current);
      }
    };
  }, []);

  const booksBySetMap = useMemo(() => {
    const map = new Map<string, BookDoc[]>();
    for (const b of books) {
      const sn = String(b.set_name || "").trim();
      if (!sn) continue;
      const arr = map.get(sn) || [];
      arr.push(b);
      map.set(sn, arr);
    }
    return map;
  }, [books]);

  const queryScoredBooks = useMemo(
    () => searchMobileBooks(books, queryText),
    [books, queryText]
  );

  const cascadingState: CascadingFilterState = useMemo(
    () => ({
      status: statusFilter,
      category: categoryFilter,
      cabinet: selectedCabinetId || "all",
      shelf: shelfFilter,
      setType: setTypeFilter,
      specificSet: specificSetFilter,
      missingSetOnly: false,
      author: authorFilter,
      publisher: "all",
      format: "all",
      aiChecked: "all",
    }),
    [statusFilter, categoryFilter, selectedCabinetId, shelfFilter, setTypeFilter, specificSetFilter, authorFilter]
  );

  const facetCabinets: FacetCabinetDef[] = useMemo(
    () =>
      cabinets.map((c) => ({
        key: c.sync_id,
        code: c.code,
        mainSubject: c.main_subject,
        shelvesCount: c.shelves_count || 5,
      })),
    [cabinets]
  );

  const facetItems: FacetBookItem<(typeof queryScoredBooks)[number]>[] = useMemo(
    () =>
      queryScoredBooks.map((scoredItem) => {
        const b = scoredItem.book;
        const rawSet = String(b.set_name || "").trim();
        const authorsList = resolveBookAuthors(b);
        return {
          raw: scoredItem,
          cabinetKey: b.cabinet_sync_id || "unassigned",
          shelfKey: b.shelf_number != null ? String(b.shelf_number) : "",
          setName: rawSet,
          hasSet: Boolean(rawSet),
          hasMissingVolumes: false,
          authors: authorsList
            .map((rawName) => ({
              key: normalizeAuthorFilterKey(rawName) || rawName.toLowerCase(),
              label: rawName,
            }))
            .filter((a) => Boolean(a.key)),
          isMultiAuthor: isMultiAuthorBook(b),
          publisher: String(b.publisher || "").trim(),
          format: "",
          categories: resolveBookCategories(b),
          status: b.status || "available",
          aiCsvStatus: "unchecked",
        };
      }),
    [queryScoredBooks]
  );

  const facets = useMemo(
    () => computeCascadingFacets(facetItems, cascadingState, facetCabinets, pickPreferredUnifiedAuthorLabel),
    [facetItems, cascadingState, facetCabinets]
  );

  const bookCountsByCabinet = useMemo(() => {
    const map: Record<string, number> = {};
    for (const opt of facets.cabinetOptions) {
      map[opt.value] = opt.count;
    }
    return map;
  }, [facets.cabinetOptions]);

  const filterDimensionLabels: Partial<Record<FacetDimension, string>> = useMemo(
    () => ({
      status: t("search.filterStatusLabel"),
      category: t("search.filterCategoryLabel"),
      cabinet: t("search.filterCabinetLabel"),
      shelf: t("search.filterShelfLabel"),
      setType: t("search.filterSetTypeLabel"),
      specificSet: t("search.filterSpecificSetLabel"),
      author: t("search.filterAuthorLabel"),
    }),
    [t]
  );

  const applyCascadingFilterChange = <K extends FacetDimension>(
    dim: K,
    nextVal: CascadingFilterState[K]
  ) => {
    const { nextState, resetLabels } = reconcileCascadingFilterChange(
      facetItems,
      cascadingState,
      dim,
      nextVal,
      filterDimensionLabels
    );
    if (nextState.status !== statusFilter) setStatusFilter(nextState.status as StatusFilter);
    if (nextState.category !== categoryFilter) setCategoryFilter(nextState.category);
    const nextCabId = nextState.cabinet === "all" ? null : nextState.cabinet;
    if (nextCabId !== selectedCabinetId) setSelectedCabinetId(nextCabId);
    const nextShelf = !nextCabId || nextCabId === "unassigned" ? "all" : nextState.shelf;
    if (nextShelf !== shelfFilter) setShelfFilter(nextShelf);
    if (nextState.setType !== setTypeFilter) setSetTypeFilter(nextState.setType as "all" | "set_only" | "single_only");
    if (nextState.specificSet !== specificSetFilter) setSpecificSetFilter(nextState.specificSet);
    if (nextState.author !== authorFilter) setAuthorFilter(nextState.author);

    if (resetLabels.length > 0) {
      setFilterResetToast(t("search.filterResetNotice", { filters: resetLabels.join(", ") }));
      if (filterToastTimerRef.current) {
        window.clearTimeout(filterToastTimerRef.current);
      }
      filterToastTimerRef.current = window.setTimeout(() => {
        setFilterResetToast(null);
      }, 4500);
    }
  };

  const activeFacetFilterCount = useMemo(() => {
    let n = 0;
    if (statusFilter !== "all") n++;
    if (selectedCabinetId) n++;
    if (shelfFilter !== "all") n++;
    if (setTypeFilter !== "all") n++;
    if (specificSetFilter !== "all") n++;
    if (categoryFilter !== "all") n++;
    if (authorFilter !== "all") n++;
    return n;
  }, [statusFilter, selectedCabinetId, shelfFilter, setTypeFilter, specificSetFilter, categoryFilter, authorFilter]);

  const resetAllMobileFilters = () => {
    setStatusFilter("all");
    setSelectedCabinetId(null);
    setShelfFilter("all");
    setSetTypeFilter("all");
    setSpecificSetFilter("all");
    setCategoryFilter("all");
    setAuthorFilter("all");
    setFilterResetToast(null);
  };

  const activeLoanByBook = useMemo(() => {
    const map = new Map<string, LoanDoc>();
    for (const l of loans) {
      if (l.return_date) continue;
      if (l.book_sync_id) map.set(l.book_sync_id, l);
      if (l.book_barcode) map.set(`bc:${l.book_barcode}`, l);
    }
    return map;
  }, [loans]);

  const borrowerById = useMemo(() => {
    const map = new Map<string, BorrowerDoc>();
    for (const br of borrowers) map.set(br.sync_id, br);
    return map;
  }, [borrowers]);

  const selectedCabinet = useMemo(
    () => cabinets.find((c) => c.sync_id === selectedCabinetId) || null,
    [cabinets, selectedCabinetId]
  );

  const filteredResults = useMemo(() => {
    const filtered = facets.filteredItems.map((it) => it.raw);
    if (sortBy === "default") return filtered;
    const copy = [...filtered];
    copy.sort((a, b) => {
      const ba = a.book;
      const bb = b.book;
      switch (sortBy) {
        case "volumes_asc":
          return compareCatalogBooksByVolume(ba, bb);
        case "volumes_desc":
          return compareCatalogBooksByVolumeDesc(ba, bb);
        case "torah_order":
          return compareCatalogBooks(ba, bb);
        case "title_asc":
          return compareHebrewStrings(ba.title || "", bb.title || "");
        case "title_desc":
          return compareHebrewStrings(bb.title || "", ba.title || "");
        case "author_asc":
          return compareHebrewStrings(
            joinAuthorsDisplay(resolveBookAuthors(ba), ba.author),
            joinAuthorsDisplay(resolveBookAuthors(bb), bb.author)
          );
        case "publisher_asc":
          return compareHebrewStrings(ba.publisher || "", bb.publisher || "");
        case "year_desc":
          return compareHebrewStrings(bb.pub_year || "", ba.pub_year || "");
        case "location_asc": {
          const cabA = ba.cabinet_code || "תתת";
          const cabB = bb.cabinet_code || "תתת";
          if (cabA !== cabB) return compareHebrewStrings(cabA, cabB);
          return (ba.shelf_number || 0) - (bb.shelf_number || 0);
        }
        default:
          return 0;
      }
    });
    return copy;
  }, [facets.filteredItems, sortBy]);

  const visibleResults = filteredResults.slice(0, 120);

  const handleScanDetected = (code: string) => {
    setScannerOpen(false);
    const exact = books.find((b) => b.barcode.trim() === code.trim());
    if (exact) {
      setSelectedBook(exact);
      setSheetShowMap(true);
    } else {
      setQueryText(code);
    }
  };

  const activeLoanForSelected = selectedBook
    ? activeLoanByBook.get(selectedBook.sync_id) ||
      (selectedBook.barcode ? activeLoanByBook.get(`bc:${selectedBook.barcode}`) : undefined)
    : undefined;
  const activeBorrowerForSelected =
    activeLoanForSelected?.borrower_sync_id
      ? borrowerById.get(activeLoanForSelected.borrower_sync_id)
      : undefined;

  return (
    <div className="space-y-3">
      {/* Search & Scan Row */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--otzar-text-muted)]" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={t("mobile.searchPlaceholder")}
            className="min-h-[46px] w-full rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] pl-10 pr-10 text-base text-[var(--otzar-text)] outline-none transition-colors focus:border-[var(--otzar-accent)] focus:bg-[var(--otzar-bg)]"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText("")}
              aria-label={t("mobile.clearSearchAria")}
              className="absolute left-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl text-[var(--otzar-text-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          aria-label={t("mobile.scanBarcodeForBook")}
          className="flex h-[46px] min-w-[46px] items-center justify-center rounded-2xl bg-[var(--otzar-accent)] px-3 text-white shadow-sm active:scale-95"
        >
          <ScanLine className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => setShowMap((v) => !v)}
          aria-label={t("mobile.showLibraryMap")}
          className={`flex h-[46px] min-w-[46px] items-center justify-center gap-1.5 rounded-2xl border px-3 text-sm font-semibold transition-colors active:scale-95 ${
            showMap
              ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)]"
              : "border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[var(--otzar-text)]"
          }`}
        >
          <MapIcon className="h-5 w-5" />
          <span className="hidden sm:inline">מפה</span>
        </button>
      </div>

      {/* Status Segmented Bar */}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--otzar-surface-alt)] p-1">
        {(
          [
            { key: "all", label: t("search.filterAll"), count: facets.statusCounts.all },
            { key: "available", label: t("mobile.filterAvailable"), count: facets.statusCounts.byValue.available || 0 },
            { key: "loaned", label: t("mobile.filterLoaned"), count: facets.statusCounts.byValue.loaned || 0 },
            { key: "reference", label: t("mobile.filterReference"), count: facets.statusCounts.byValue.reference || 0 },
          ] as Array<{ key: StatusFilter; label: string; count: number }>
        ).map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => applyCascadingFilterChange("status", tab.key)}
              className={`min-h-[40px] rounded-lg px-1.5 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors tabular-nums ${
                active
                  ? "bg-[var(--otzar-bg)] font-bold text-[var(--otzar-accent)] shadow-xs"
                  : "text-[var(--otzar-text-muted)]"
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {/* Sort & Cascading Searchable Filters Row */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
        <div className="col-span-2 sm:flex-1 sm:min-w-[155px] flex items-center gap-1">
          <ArrowUpDown className="h-3.5 w-3.5 text-[var(--otzar-text-muted)] shrink-0" />
          <select
            aria-label="מיון ספרים"
            value={sortBy}
            onChange={(e) => setSortBy(sanitizeMobileSortBy(e.target.value))}
            className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-2.5 text-xs font-semibold text-[var(--otzar-text)] outline-none"
          >
            <option value="default">מיון: התאמה לחיפוש</option>
            <option value="volumes_asc">סדר חלקים וכרכים (א׳ ← ת׳)</option>
            <option value="volumes_desc">סדר חלקים וכרכים (ת׳ ← א׳)</option>
            <option value="torah_order">סדר תורני וסטים (קנוני)</option>
            <option value="title_asc">שם הספר (א-ת)</option>
            <option value="title_desc">שם הספר (ת-א)</option>
            <option value="author_asc">מחבר (א-ת)</option>
            <option value="publisher_asc">הוצאה לאור</option>
            <option value="year_desc">שנת הוצאה</option>
            <option value="location_asc">מיקום בארון</option>
          </select>
        </div>

        <SearchableSelect
          id="mobile-filter-cabinet"
          title={t("search.filterCabinetLabel")}
          ariaLabel={t("search.filterCabinetLabel")}
          value={selectedCabinetId || "all"}
          onChange={(val) => applyCascadingFilterChange("cabinet", val)}
          allLabel={t("mobile.filterAllCabinets")}
          allValue="all"
          allCount={facets.cabinetOptions.reduce((sum, o) => sum + o.count, 0) + facets.unassignedCabinetCount}
          options={facets.cabinetOptions}
          className="sm:min-w-[155px]"
        />

        <select
          id="mobile-filter-shelf"
          aria-label={t("search.filterShelfLabel")}
          value={selectedCabinet ? shelfFilter : "all"}
          disabled={!selectedCabinet || facets.shelfOptions.length === 0}
          onChange={(e) => applyCascadingFilterChange("shelf", e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-2.5 text-xs font-semibold text-[var(--otzar-text)] outline-none tabular-nums disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <option value="all">
            {selectedCabinet
              ? t("search.filterAllShelves", { code: selectedCabinet.code })
              : "בחר ארון קודם"}
          </option>
          {selectedCabinet &&
            facets.shelfOptions.map((sh) => (
              <option key={sh.value} value={sh.value}>
                {t("mobile.filterShelfPrefix", { shelf: sh.value })} ({sh.count})
              </option>
            ))}
        </select>

        <select
          aria-label={t("search.filterSetTypeLabel")}
          value={setTypeFilter}
          onChange={(e) => applyCascadingFilterChange("setType", e.target.value)}
          className="min-h-[44px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-2.5 text-xs font-semibold text-[var(--otzar-text)] outline-none tabular-nums"
        >
          <option value="all">הכל ({facets.setTypeCounts.all})</option>
          <option value="set_only">סטים ({facets.setTypeCounts.set_only})</option>
          <option value="single_only">בודדים ({facets.setTypeCounts.single_only})</option>
        </select>

        <SearchableSelect
          id="mobile-filter-specific-set"
          title={t("search.filterSpecificSetLabel")}
          ariaLabel={t("search.filterSpecificSetLabel")}
          value={specificSetFilter}
          onChange={(val) => applyCascadingFilterChange("specificSet", val)}
          allLabel={t("mobile.filterAllSets")}
          allValue="all"
          allCount={facets.specificSetOptions.length}
          options={facets.specificSetOptions}
          className="sm:min-w-[160px]"
        />

        <SearchableSelect
          id="mobile-filter-category"
          title={t("search.filterCategoryLabel")}
          ariaLabel={t("search.filterCategoryLabel")}
          value={categoryFilter}
          onChange={(val) => applyCascadingFilterChange("category", val)}
          allLabel={t("mobile.filterAllCategories")}
          allValue="all"
          allCount={facets.categoryOptions.length}
          options={facets.categoryOptions}
          className="sm:min-w-[155px]"
        />

        <SearchableSelect
          id="mobile-filter-author"
          title={t("search.filterAuthorLabel")}
          ariaLabel={t("search.filterAuthorLabel")}
          value={authorFilter}
          onChange={(val) => applyCascadingFilterChange("author", val)}
          allLabel={t("mobile.filterAllAuthors")}
          allValue="all"
          allCount={facets.setTypeCounts.all}
          options={[
            ...(facets.authorOptions.multiCount > 0 || authorFilter === "__multi__"
              ? [{ value: "__multi__", label: "מספר מחברים", count: facets.authorOptions.multiCount }]
              : []),
            ...facets.authorOptions.opts,
          ]}
          className="sm:min-w-[165px]"
        />

        {activeFacetFilterCount > 0 && (
          <button
            type="button"
            onClick={resetAllMobileFilters}
            className="min-h-[44px] rounded-xl border border-[var(--otzar-accent)]/40 bg-[var(--otzar-surface)] px-3 text-xs font-bold text-[var(--otzar-accent)] active:scale-[0.98]"
          >
            {t("mobile.filterResetAll", { count: activeFacetFilterCount })}
          </button>
        )}
      </div>

      {filterResetToast && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-3 py-2 text-xs text-[var(--otzar-text-muted)]"
        >
          <span>{filterResetToast}</span>
          <button
            type="button"
            onClick={() => setFilterResetToast(null)}
            aria-label={t("common.close")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--otzar-text-muted)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Responsive Content: Map + Results */}
      <div className={showMap ? "grid gap-4 lg:grid-cols-12" : "space-y-3"}>
        {showMap && (
          <div className="space-y-2 lg:col-span-5">
            <div className="flex items-center justify-between text-xs text-[var(--otzar-text-muted)]">
              <span>לחץ על ארון לסינון הספרים שבו</span>
              {selectedCabinet && (
                <button
                  type="button"
                  onClick={() => applyCascadingFilterChange("cabinet", "all")}
                  className="font-semibold text-[var(--otzar-accent)]"
                >
                  נקה בחירה ({selectedCabinet.code})
                </button>
              )}
            </div>
            <LibraryMap2D
              cabinets={cabinets}
              bookCountsByCabinet={bookCountsByCabinet}
              highlightedCabinetId={selectedCabinetId}
              entrance={meta.map_entrance}
              onSelectCabinet={(cab) =>
                applyCascadingFilterChange("cabinet", selectedCabinetId === cab.sync_id ? "all" : cab.sync_id)
              }
            />
          </div>
        )}

        <div className={showMap ? "lg:col-span-7 space-y-2" : "space-y-2"}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[var(--otzar-text-muted)] tabular-nums">
            <span>
              {selectedCabinet
                ? `ארון ${selectedCabinet.code}${selectedCabinet.main_subject ? ` · ${selectedCabinet.main_subject}` : ""}${shelfFilter !== "all" ? ` · ${t("mobile.filterShelfPrefix", { shelf: shelfFilter })}` : ""} · ${filteredResults.length} ספרים`
                : shelfFilter !== "all"
                ? `${t("mobile.filterShelfPrefix", { shelf: shelfFilter })} · נמצאו ${filteredResults.length.toLocaleString("he-IL")} ספרים`
                : `נמצאו ${filteredResults.length.toLocaleString("he-IL")} ספרים`}
            </span>
            <div className="flex items-center gap-2">
              {showMap && selectedCabinet && (
                <select
                  aria-label={t("search.filterShelfLabel")}
                  value={shelfFilter}
                  onChange={(e) => applyCascadingFilterChange("shelf", e.target.value)}
                  className="min-h-[34px] rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-2 text-xs font-semibold text-[var(--otzar-text)] outline-none tabular-nums"
                >
                  <option value="all">{t("mobile.filterAllShelves")}</option>
                  {facets.shelfOptions.map((sh) => (
                    <option key={sh.value} value={sh.value}>
                      {t("mobile.filterShelfPrefix", { shelf: sh.value })} ({sh.count})
                    </option>
                  ))}
                </select>
              )}
              {selectedCabinet && (
                <button
                  type="button"
                  onClick={() => applyCascadingFilterChange("cabinet", "all")}
                  className="font-semibold text-[var(--otzar-accent)]"
                >
                  הצג הכל
                </button>
              )}
            </div>
          </div>

          {books.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-8 text-center">
              <BookOpen className="mx-auto h-9 w-9 text-[var(--otzar-text-muted)] opacity-60" />
              <p className="mt-2 font-semibold text-[var(--otzar-text)]">המאגר המקומי ריק עדיין</p>
              <p className="mt-1 text-sm text-[var(--otzar-text-muted)]">
                היכנס ללשונית &quot;חיבור&quot; כדי לייבא הגדרות מהמחשב ולמשוך את ספרי הישיבה.
              </p>
            </div>
          ) : visibleResults.length === 0 ? (
            <div className="rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-7 text-center text-sm text-[var(--otzar-text-muted)]">
              לא נמצאו ספרים התואמים לחיפוש או לסינון שנבחר.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--otzar-border-muted)] overflow-hidden rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
              {visibleResults.map(({ book, matchHint }) => {
                const st = statusMeta(book.status);
                const locParts = [
                  book.cabinet_code ? `ארון ${book.cabinet_code}` : "ללא שיוך ארון",
                  book.shelf_number ? `מדף ${book.shelf_number}` : "",
                ].filter(Boolean);
                const sameSet = book.set_name ? booksBySetMap.get(book.set_name.trim()) : undefined;
                const displayParts = formatBookDisplayParts(book, sameSet, meta.book_display_layout, {
                  mode: "mobile_list",
                });
                const bookAuthors = resolveBookAuthors(book);
                const authorLabel = bookAuthors.length >= 2 ? `מספר מחברים (${bookAuthors.length})` : (bookAuthors[0] || book.author);
                const metaParts = [
                  ...displayParts.subtitleParts,
                  authorLabel,
                  locParts.join(" · "),
                  book.barcode ? `#${book.barcode}` : "",
                ].filter(Boolean);

                return (
                  <li key={book.sync_id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBook(book);
                        setExpandedVolGroup(null);
                        setSheetShowMap(true);
                      }}
                      className="flex min-h-[60px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-right transition-colors active:bg-[var(--otzar-surface-alt)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="leading-snug">
                          {displayParts.prefixParts.length > 0 && (
                            <span className="text-[14px] font-normal text-[var(--otzar-text-muted)] whitespace-nowrap tabular-nums">
                              {displayParts.prefixParts.join(" · ")} ·{" "}
                            </span>
                          )}
                          <span className="text-[15px] font-semibold text-[var(--otzar-text)] whitespace-normal break-words">
                            {book.title}
                          </span>
                          {(() => {
                            const extraTitles = resolveBookTitles(book).slice(1);
                            if (extraTitles.length === 0) return null;
                            return (
                              <span className="text-xs text-[var(--otzar-text-muted)] font-normal whitespace-normal break-words">
                                {" "}(גם: {extraTitles.join(" · ")})
                              </span>
                            );
                          })()}
                          {displayParts.headerParts.length > 0 && (
                            <span className="text-[14px] font-normal text-[var(--otzar-text-muted)] whitespace-normal break-words">
                              {" "}· {displayParts.headerParts.join(" · ")}
                            </span>
                          )}
                          {matchHint && (
                            <span className="text-[11px] font-medium text-[var(--otzar-accent)]">
                              {" "}{matchHint}
                            </span>
                          )}
                        </div>
                        <p
                          className={`mt-0.5 text-xs text-[var(--otzar-text-muted)] tabular-nums ${
                            displayParts.isCustomRule ? "whitespace-normal break-words leading-relaxed" : "truncate"
                          }`}
                        >
                          {metaParts.join(" · ") || "ללא פרטים נוספים"}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold">
                        <span className={`h-2 w-2 rounded-full ${st.dotClass}`} />
                        <span className={st.textClass}>{st.label}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {filteredResults.length > visibleResults.length && (
            <p className="py-1 text-center text-xs text-[var(--otzar-text-muted)]">
              מוצגות {visibleResults.length} תוצאות ראשונות מתוך {filteredResults.length.toLocaleString("he-IL")} — מקד את החיפוש לתוצאות נוספות.
            </p>
          )}
        </div>
      </div>

      {/* Book Detail Bottom Sheet */}
      {selectedBook && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="סגור פרטי ספר"
            tabIndex={-1}
            onClick={() => setSelectedBook(null)}
            className="fixed inset-0 cursor-default bg-transparent"
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--otzar-bg)] p-4 pb-6 shadow-2xl sm:rounded-3xl"
          >
            <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[var(--otzar-border-muted)] sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              {(() => {
                const sameSet = selectedBook.set_name ? booksBySetMap.get(selectedBook.set_name.trim()) : undefined;
                const detailParts = formatBookDisplayParts(selectedBook, sameSet, meta.book_display_layout, {
                  mode: "mobile_detail",
                });
                const selectedAuthors = resolveBookAuthors(selectedBook);
                const selectedAuthorsText = selectedAuthors.length >= 2 ? `מחברים (${selectedAuthors.length}): ${selectedAuthors.join(", ")}` : (selectedAuthors[0] || selectedBook.author);
                return (
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold leading-snug text-[var(--otzar-text)]">
                      {detailParts.prefixParts.length > 0 && (
                        <span className="text-base font-normal text-[var(--otzar-text-muted)] whitespace-nowrap tabular-nums">
                          {detailParts.prefixParts.join(" · ")} ·{" "}
                        </span>
                      )}
                      <span className="whitespace-normal break-words">{selectedBook.title}</span>
                      {detailParts.headerParts.length > 0 && (
                        <span className="text-base font-normal text-[var(--otzar-text-muted)] whitespace-normal break-words">
                          {" "}· {detailParts.headerParts.join(" · ")}
                        </span>
                      )}
                    </h2>
                    {detailParts.subtitleParts.length > 0 && (
                      <p className="mt-1 text-xs text-[var(--otzar-text-muted)] whitespace-normal break-words leading-relaxed tabular-nums">
                        {detailParts.subtitleParts.join(" · ")}
                      </p>
                    )}
                    <p className="mt-0.5 text-sm text-[var(--otzar-text-muted)]">
                      {[selectedAuthorsText, selectedBook.publisher, selectedBook.pub_year]
                        .filter(Boolean)
                        .join(" · ") || "פרטי מחבר/הוצאה לא צוינו"}
                    </p>
                  </div>
                );
              })()}
              <button
                type="button"
                onClick={() => setSelectedBook(null)}
                aria-label="סגור פרטים"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Key details grid */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-2xl bg-[var(--otzar-surface-alt)] p-3 text-sm">
              <div>
                <span className="block text-xs text-[var(--otzar-text-muted)]">סטטוס</span>
                <span className={`font-bold ${statusMeta(selectedBook.status).textClass}`}>
                  {statusMeta(selectedBook.status).label}
                </span>
              </div>
              <div>
                <span className="block text-xs text-[var(--otzar-text-muted)]">ברקוד</span>
                <span className="font-semibold text-[var(--otzar-text)] tabular-nums">
                  {selectedBook.barcode || "ללא ברקוד"}
                </span>
              </div>
              <div>
                <span className="block text-xs text-[var(--otzar-text-muted)]">מיקום באוצר</span>
                <span className="font-semibold text-[var(--otzar-text)]">
                  {(() => {
                    if (!selectedBook.cabinet_code) return "לא שובץ לארון";
                    const primaryCab = cabinets.find(
                      (c) =>
                        (selectedBook.cabinet_sync_id && c.sync_id === selectedBook.cabinet_sync_id) ||
                        c.code === selectedBook.cabinet_code
                    );
                    const shRow = primaryCab && selectedBook.shelf_number
                      ? cabinetShelves.find(
                          (s) => !s.deleted_at && s.cabinet_sync_id === primaryCab.sync_id && s.shelf_number === selectedBook.shelf_number
                        )
                      : null;
                    const ov = normalizeOverflowConfig(shRow);
                    const nbCab = ov ? cabinets.find((c) => c.sync_id === ov.overflow_cabinet_sync_id) : null;
                    if (ov && nbCab) {
                      const lbl = ov.shelf_display_label ? ` (${ov.shelf_display_label})` : "";
                      return `ארון ${selectedBook.cabinet_code} (גולש מעל ${nbCab.code}) · מדף ${selectedBook.shelf_number}${lbl}`;
                    }
                    return `ארון ${selectedBook.cabinet_code}${selectedBook.shelf_number ? ` · מדף ${selectedBook.shelf_number}` : ""}`;
                  })()}
                </span>
              </div>
              <div>
                <span className="block text-xs text-[var(--otzar-text-muted)]">נושא / קטגוריה</span>
                <span className="font-semibold text-[var(--otzar-text)]">
                  {joinCategoriesDisplay(resolveBookCategories(selectedBook)) || selectedBook.category || "כללי"}
                </span>
              </div>
            </div>

            {selectedBook.status === "loaned" && activeLoanForSelected && (
              <div className="mt-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="font-semibold">
                  מושאל כעת ל: {activeBorrowerForSelected?.full_name || "שואל לא מזוהה"}
                  {activeBorrowerForSelected?.shiur_group ? ` (${activeBorrowerForSelected.shiur_group})` : ""}
                </p>
                <p className="mt-0.5 text-xs tabular-nums">
                  תאריך החזרה צפוי: {formatHeDate(activeLoanForSelected.due_date)}
                </p>
              </div>
            )}

            {selectedBook.notes && (
              <p className="mt-3 rounded-xl bg-[var(--otzar-surface-alt)] px-3 py-2 text-xs text-[var(--otzar-text-muted)]">
                הערות: {selectedBook.notes}
              </p>
            )}

            {/* Other volumes in this Set (Torah Natural Sort + Nested Sub-Series + Copy Deduplication) */}
            {selectedBook.set_name && (() => {
              const targetSet = selectedBook.set_name!.trim();
              const setBooks = books.filter((b) => (b.set_name || "").trim() === targetSet);
              const sections = groupMobileSetBySubSeries(setBooks, meta.volume_notation_rules);
              const totalVolumes = sections.reduce((sum: number, s: MobileSetSubSeriesSection) => sum + s.volumes.length, 0);
              if (totalVolumes === 0 || (totalVolumes === 1 && sections[0].volumes[0].totalCopies <= 1)) return null;

              const hasMultiVolumeSubSeries = sections.some(
                (s) => Boolean(s.subSeriesLabel) && s.volumes.length > 1 && s.volumes.some((v) => v.hasExplicitVolume)
              );
              const useFlatLayout = !hasMultiVolumeSubSeries;

              const renderPrimaryLabel = (grp: MobileSetVolumeGroup, isFlat: boolean, sectionVolCount: number) => {
                const vol = grp.rawVolume.trim();
                const gLabel = grp.globalRangeLabel.trim();
                const volMatchesGlobal = Boolean(
                  vol && gLabel && isVolumeRedundantWithGlobalRange(vol, grp.minGlobalNumber, grp.minGlobalEnd)
                );
                if (isFlat && grp.subSeriesLabel) {
                  if (gLabel) {
                    const showVolParen = Boolean(vol && !volMatchesGlobal && sectionVolCount > 1);
                    return (
                      <>
                        <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums whitespace-nowrap">
                          {gLabel} ·{" "}
                        </span>
                        <span>{grp.subSeriesLabel}</span>
                        {showVolParen && (
                          <span className="ms-1 text-[var(--otzar-text-muted)] font-normal">({vol})</span>
                        )}
                      </>
                    );
                  }
                  if (vol && sectionVolCount > 1) {
                    return (
                      <>
                        <span>{grp.subSeriesLabel}</span>
                        <span className="ms-1 text-[var(--otzar-text-muted)] font-normal">({vol})</span>
                      </>
                    );
                  }
                  return <span>{grp.subSeriesLabel}</span>;
                }
                if (vol) {
                  if (gLabel && !volMatchesGlobal) {
                    return (
                      <>
                        <span className="text-[var(--otzar-text-muted)] font-normal tabular-nums whitespace-nowrap">
                          {gLabel} ·{" "}
                        </span>
                        <span>{vol}</span>
                      </>
                    );
                  }
                  return <span>{vol}</span>;
                }
                if (gLabel) {
                  return <span className="tabular-nums">כרך {gLabel}</span>;
                }
                return <span>{grp.subSeriesLabel && sectionVolCount === 1 ? "כרך יחיד" : "ללא ציון כרך"}</span>;
              };

              const renderGroupRow = (grp: MobileSetVolumeGroup, isFlat: boolean, sectionVolCount: number) => {
                const isExpanded = expandedVolGroup === grp.groupKey;
                const isCurrent = grp.books.some((x) => x.sync_id === selectedBook.sync_id);
                const statusParts = [
                  grp.availableCount > 0 ? `${grp.availableCount} ${grp.availableCount === 1 ? "זמין" : "זמינים"}` : "",
                  grp.loanedCount > 0 ? `${grp.loanedCount} ${grp.loanedCount === 1 ? "מושאל" : "מושאלים"}` : "",
                  grp.otherCount > 0 ? `${grp.otherCount} עיון/אחר` : "",
                ].filter(Boolean);

                return (
                  <div key={grp.groupKey} className="text-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedVolGroup(isExpanded ? null : grp.groupKey)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-right ${
                        isCurrent ? "bg-[var(--otzar-accent-soft)]/50 font-bold" : ""
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--otzar-text)]">
                          {renderPrimaryLabel(grp, isFlat, sectionVolCount)}
                          {grp.coverageSummary && (
                            <span className="ms-1 text-[11px] font-normal text-[var(--otzar-text-muted)]">
                              {" "}({grp.coverageSummary})
                            </span>
                          )}
                          {grp.totalCopies > 1 && (
                            <span className="ms-1.5 text-[var(--otzar-accent)]">
                              {" "}· {grp.totalCopies} עותקים ({statusParts.join(", ")})
                            </span>
                          )}
                          {grp.totalCopies === 1 && (
                            <span className="ms-1.5 font-normal text-[var(--otzar-text-muted)]">
                              {" "}· {statusMeta(grp.books[0].status).label}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--otzar-text-muted)]">
                          {grp.locationSummary}
                        </div>
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0" />
                      )}
                    </button>
                    {isExpanded && (
                      <div className="space-y-1 border-t border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 py-2">
                        {grp.books.map((copy: BookDoc) => {
                          const cst = statusMeta(copy.status);
                          return (
                            <div
                              key={copy.sync_id}
                              className="flex items-center justify-between py-1"
                            >
                              <span className="tabular-nums text-[var(--otzar-text)]">
                                #{copy.barcode || "ללא ברקוד"} ·{" "}
                                <span className={cst.textClass}>{cst.label}</span>
                              </span>
                              {copy.sync_id !== selectedBook.sync_id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedBook(copy);
                                    setExpandedVolGroup(null);
                                    setSheetShowMap(true);
                                  }}
                                  className="rounded-lg bg-[var(--otzar-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--otzar-accent)] border border-[var(--otzar-border-muted)]"
                                >
                                  הצג עותק
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              };

              return (
                <div className="mt-4 space-y-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3">
                  <div className="flex items-center justify-between text-xs font-bold text-[var(--otzar-text)]">
                    <span className="flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-[var(--otzar-accent)]" />
                      כרכים נוספים בסט זה ({setBooks.length} {setBooks.length === 1 ? "עותק" : "עותקים"} ב-{totalVolumes} {totalVolumes === 1 ? "כרך" : "כרכים"})
                    </span>
                  </div>
                  {useFlatLayout ? (
                    <div className="divide-y divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                      {sections.flatMap((section: MobileSetSubSeriesSection) =>
                        section.volumes.map((grp: MobileSetVolumeGroup) => renderGroupRow(grp, true, section.volumes.length))
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sections.map((section: MobileSetSubSeriesSection, sIdx: number) => (
                        <div key={section.subSeriesLabel || `sec-${sIdx}`} className="space-y-1">
                          {section.subSeriesLabel && (
                            <div className="flex items-center justify-between px-1 text-[11px] font-bold text-[var(--otzar-accent)]">
                              <span>{section.subSeriesLabel}</span>
                              <span className="font-normal text-[var(--otzar-text-muted)] tabular-nums">
                                {section.totalBooks} {section.totalBooks === 1 ? "עותק" : "עותקים"}
                              </span>
                            </div>
                          )}
                          <div className="divide-y divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                            {section.volumes.map((grp: MobileSetVolumeGroup) => renderGroupRow(grp, false, section.volumes.length))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Embedded 2D Map Highlight + Overflow Wall Diagram */}
            {(selectedBook.cabinet_sync_id || selectedBook.cabinet_code) && cabinets.length > 0 && (() => {
              const primaryCab = cabinets.find(
                (c) =>
                  (selectedBook.cabinet_sync_id && c.sync_id === selectedBook.cabinet_sync_id) ||
                  c.code === selectedBook.cabinet_code
              );
              const shRow = primaryCab && selectedBook.shelf_number
                ? cabinetShelves.find(
                    (s) => !s.deleted_at && s.cabinet_sync_id === primaryCab.sync_id && s.shelf_number === selectedBook.shelf_number
                  )
                : null;
              const ovCfg = normalizeOverflowConfig(shRow);
              const nbCab = ovCfg ? cabinets.find((c) => c.sync_id === ovCfg.overflow_cabinet_sync_id) : null;
              const incomingForTargetShelf =
                primaryCab && selectedBook.shelf_number != null
                  ? findIncomingShelfOverlaps({
                      targetCabinet: primaryCab,
                      shelfNumber: selectedBook.shelf_number,
                      cabinets,
                      cabinetShelves,
                    })
                  : [];
              const visibleIncomingOnly = incomingForTargetShelf.filter((inc) => inc.intrusionCm > 0);
              const primaryTopShift =
                primaryCab && !(ovCfg && nbCab)
                  ? detectTopRowNeighborOnlyShift({
                      targetCabinet: primaryCab,
                      cabinets,
                      cabinetShelves,
                      shelvesCountOverride: primaryCab.shelves_count || 5,
                    })
                  : null;
              const neighborTopShift =
                primaryCab && ovCfg && nbCab
                  ? detectTopRowNeighborOnlyShift({
                      targetCabinet: nbCab,
                      cabinets,
                      cabinetShelves,
                      shelvesCountOverride: nbCab.shelves_count || 5,
                    })
                  : null;
              const neighborTopRowIncomingExclPrimary =
                neighborTopShift?.shouldShiftDown && primaryCab
                  ? neighborTopShift.topRowIncoming.filter(
                      (inc) => inc.sourceCabinetSyncId !== primaryCab.sync_id
                    )
                  : [];
              return (
                <div className="mt-4 space-y-2">
                  {primaryCab && ovCfg && nbCab && selectedBook.shelf_number != null && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--otzar-text)]">
                        <Layers className="h-4 w-4 text-[var(--otzar-accent)]" />
                        <span>
                          תרשים מדפים בארון {primaryCab.code} (גולש מעל {nbCab.code})
                        </span>
                      </div>
                      <OverflowShelfWallDiagram
                        primaryCode={primaryCab.code}
                        primaryWidthCm={primaryCab.width_cm}
                        primaryShelvesCount={primaryCab.shelves_count || 5}
                        neighborCode={nbCab.code}
                        neighborWidthCm={nbCab.width_cm}
                        neighborShelvesCount={nbCab.shelves_count || 5}
                        shelfNumber={selectedBook.shelf_number}
                        overflow={ovCfg}
                        incomingOverlaps={incomingForTargetShelf}
                        neighborShiftDown={Boolean(neighborTopShift?.shouldShiftDown)}
                        neighborTopRowIncoming={neighborTopRowIncomingExclPrimary}
                        compact
                      />
                    </div>
                  )}
                  {primaryCab && !(ovCfg && nbCab) && selectedBook.shelf_number != null && primaryTopShift?.shouldShiftDown && (() => {
                    const visualRows = buildShiftedShelfVisualRows({
                      targetCabinet: primaryCab,
                      cabinets,
                      cabinetShelves,
                      shelvesCountOverride: primaryCab.shelves_count || 5,
                    });
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--otzar-text)]">
                          <Layers className="h-4 w-4 text-[var(--otzar-accent)]" />
                          <span>תרשים מדפים בארון {primaryCab.code}</span>
                        </div>
                        <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5 flex flex-col gap-1.5">
                          {visualRows.map((vRow) => {
                            if (vRow.isNeighborOnlyTopRow || vRow.shelfNumber == null) {
                              const propSegs = computeProportionalNeighborRowSegments(vRow.incomingOverlaps);
                              return (
                                <div key={`m-vr-${vRow.visualRow}`} dir="ltr" className="flex items-stretch gap-2 h-[36px] w-full">
                                  {propSegs.map((seg) => {
                                    const pct = seg.rect.widthPct;
                                    return (
                                      <div
                                        key={`m-top-${seg.incoming.sourceCabinetSyncId}`}
                                        dir="rtl"
                                        style={{ flexGrow: seg.incoming.intrusionCm, flexBasis: 0 }}
                                        title={`מדף ${seg.incoming.sourceShelfNumber} מארון ${seg.incoming.sourceCabinetCode}`}
                                        className="min-w-0 h-full"
                                      >
                                        <div className="h-full w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center px-1 text-[10px] font-medium overflow-hidden">
                                          {pct >= 28 ? (
                                            <span className="whitespace-nowrap truncate">ארון {seg.incoming.sourceCabinetCode}</span>
                                          ) : pct >= 11 ? (
                                            <span className="whitespace-nowrap">{seg.incoming.sourceCabinetCode}</span>
                                          ) : null}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            }
                            const isTarget = selectedBook.shelf_number === vRow.shelfNumber;
                            return (
                              <div
                                key={`m-vr-${vRow.visualRow}`}
                                className={`h-[36px] px-3 rounded-xl border flex items-center justify-between gap-1.5 text-[11px] tabular-nums ${
                                  isTarget
                                    ? "border-[var(--otzar-accent-hover)] bg-[var(--otzar-accent)] text-white font-bold shadow-xs"
                                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"
                                }`}
                              >
                                <span className="shrink-0 whitespace-nowrap">מדף {vRow.shelfNumber}</span>
                                {isTarget && <span className="text-[10px] font-medium opacity-95 whitespace-nowrap">כאן</span>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  {primaryCab && !(ovCfg && nbCab) && selectedBook.shelf_number != null && !primaryTopShift?.shouldShiftDown && visibleIncomingOnly.length > 0 && (() => {
                    const cabW = primaryCab.width_cm && primaryCab.width_cm > 0 ? primaryCab.width_cm : 120;
                    const coverage = computeShelfIncomingCoverage(cabW, visibleIncomingOnly);
                    const renderSeg = (
                      seg: typeof coverage.segments[number],
                      style: React.CSSProperties,
                      useFlex = false
                    ) => {
                      const pct = seg.rect.widthPct;
                      return (
                        <div
                          key={`m-edge-${seg.incoming.sourceCabinetSyncId}-${selectedBook.shelf_number}`}
                          dir="rtl"
                          style={style}
                          title={`מדף ${seg.incoming.sourceShelfNumber} מארון ${seg.incoming.sourceCabinetCode}`}
                          className={useFlex ? "min-w-0 h-full" : "absolute inset-y-0 px-[1px]"}
                        >
                          <div className="h-full w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-200/85 dark:bg-slate-700/70 text-slate-600 dark:text-slate-200 flex items-center justify-center px-1 text-[10px] font-medium overflow-hidden">
                            {pct >= 28 ? (
                              <span className="whitespace-nowrap truncate">ארון {seg.incoming.sourceCabinetCode}</span>
                            ) : pct >= 11 ? (
                              <span className="whitespace-nowrap">{seg.incoming.sourceCabinetCode}</span>
                            ) : null}
                          </div>
                        </div>
                      );
                    };
                    const freeGap = coverage.freeGapRect ?? { leftPct: 0, widthPct: 100 };
                    const targetLayout = resolveCompactShelfTargetLayout(freeGap.widthPct, true);
                    const isStacked = !coverage.isFullyCovered && targetLayout.mode !== "inline";
                    const useFlexFallback = !coverage.isFullyCovered && freeGap.widthPct < 28;
                    const targetBox = (
                      <div
                        dir="rtl"
                        className={`h-full w-full rounded-xl border border-[var(--otzar-accent-hover)] bg-[var(--otzar-accent)] text-white font-bold tabular-nums shadow-xs ${
                          isStacked
                            ? "flex flex-col items-center justify-center leading-tight px-1.5 py-0.5"
                            : "flex items-center justify-between gap-1.5 px-2.5"
                        }`}
                      >
                        <span className="shrink-0 whitespace-nowrap text-[11px]">
                          מדף {selectedBook.shelf_number}
                        </span>
                        <span
                          className={`whitespace-nowrap font-medium opacity-95 ${
                            isStacked ? "text-[9px]" : "text-[10px]"
                          }`}
                        >
                          {coverage.isFullyCovered ? "הספר כאן" : targetLayout.targetLabel}
                        </span>
                      </div>
                    );
                    const leftSegs = coverage.segments.filter((s) => s.rect.leftPct < freeGap.leftPct);
                    const rightSegs = coverage.segments.filter((s) => s.rect.leftPct >= freeGap.leftPct);
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--otzar-text)]">
                          <Layers className="h-4 w-4 text-[var(--otzar-accent)]" />
                          <span>תרשים מדף בארון {primaryCab.code}</span>
                        </div>
                        <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5">
                          {coverage.isFullyCovered ? (
                            <div className="h-[40px]">{targetBox}</div>
                          ) : useFlexFallback ? (
                            <div dir="ltr" className="flex items-stretch gap-1 h-[40px]">
                              {leftSegs.map((seg) =>
                                renderSeg(seg, { flexGrow: seg.rect.widthPct, flexBasis: 0 }, true)
                              )}
                              <div className="shrink-0 min-w-[54px] h-full">{targetBox}</div>
                              {rightSegs.map((seg) =>
                                renderSeg(seg, { flexGrow: seg.rect.widthPct, flexBasis: 0 }, true)
                              )}
                            </div>
                          ) : (
                            <div dir="ltr" className="relative h-[40px] w-full">
                              {coverage.segments.map((seg) =>
                                renderSeg(seg, {
                                  left: `${seg.rect.leftPct}%`,
                                  width: `${seg.rect.widthPct}%`,
                                })
                              )}
                              <div
                                className="absolute inset-y-0 px-[1px] z-[5]"
                                style={{
                                  left: `${freeGap.leftPct}%`,
                                  width: `${freeGap.widthPct}%`,
                                }}
                              >
                                {targetBox}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--otzar-text-muted)]">
                      <MapPin className="h-4 w-4 text-[var(--otzar-accent)]" />
                      {ovCfg && nbCab
                        ? `ראשי: ארון ${selectedBook.cabinet_code} · גולש מעל: ארון ${nbCab.code}`
                        : "מיקום במפת הספרייה"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSheetShowMap((v) => !v)}
                      className="text-xs font-semibold text-[var(--otzar-accent)]"
                    >
                      {sheetShowMap ? "הסתר מפה" : "הצג מפה"}
                    </button>
                  </div>
                  {sheetShowMap && (
                    <LibraryMap2D
                      cabinets={cabinets}
                      bookCountsByCabinet={bookCountsByCabinet}
                      highlightedCabinetId={selectedBook.cabinet_sync_id}
                      highlightedCabinetCode={selectedBook.cabinet_code}
                      secondaryHighlightedCabinetId={nbCab?.sync_id ?? null}
                      secondaryHighlightedCabinetCode={nbCab?.code ?? null}
                      entrance={meta.map_entrance}
                      compact
                    />
                  )}
                </div>
              );
            })()}

            {/* Primary Action */}
            <div className="mt-5 flex gap-2">
              {selectedBook.status === "available" && (
                <button
                  type="button"
                  onClick={() => {
                    const bk = selectedBook;
                    setSelectedBook(null);
                    onJumpToCirculation("checkout", bk);
                  }}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-4 font-bold text-white active:scale-[0.98]"
                >
                  <ArrowLeftRight className="h-5 w-5" />
                  <span>השאל ספר זה</span>
                </button>
              )}

              {selectedBook.status === "loaned" && (
                <button
                  type="button"
                  onClick={() => {
                    const bk = selectedBook;
                    setSelectedBook(null);
                    onJumpToCirculation("return", bk);
                  }}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 font-bold text-white active:scale-[0.98]"
                >
                  <ArrowLeftRight className="h-5 w-5" />
                  <span>עבור להחזרת ספר</span>
                </button>
              )}

              {selectedBook.status === "reference" && (
                <div className="flex min-h-[48px] flex-1 items-center justify-center rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-4 text-sm font-semibold text-[var(--otzar-text-muted)]">
                  ספר לעיון בספרייה בלבד — אינו ניתן להשאלה
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        title="סריקת ברקוד לאיתור ספר"
        onDetected={handleScanDetected}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
};
