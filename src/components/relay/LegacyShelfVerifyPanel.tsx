import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { CabinetDoc } from "../../types.ts";
import {
  applyQueuedRequestsOptimistically,
  buildLegacyShelfGroups,
  enqueueLegacyVerifyRequest,
  findSetSiblings,
  flushLegacyVerifyQueue,
  loadLegacyItemsCache,
  loadLegacyVerifyQueue,
  type LegacyImportItemDoc,
  type LegacyQueuedVerifyRequest,
  type LegacyVerifyAction,
} from "../../lib/legacyVerifyStore.ts";
import { groupLegacyItemsBySet, type LegacySetGroupEntry } from "../../lib/legacySetGrouping.ts";
import { LegacyQuizDrawer } from "./LegacyQuizDrawer.tsx";

interface LegacyShelfVerifyPanelProps {
  cabinet: CabinetDoc;
  shelfNumber: number;
  connected: boolean;
  onSyncLegacyItems: () => Promise<{ pulled: number; total: number }>;
  onSubmitLegacyVerifyRequest: (req: LegacyQueuedVerifyRequest) => Promise<void>;
  onCaptureForLegacyItem: (item: LegacyImportItemDoc) => void;
  onCaptureForLegacySet: (setGroup: {
    set_name: string;
    legacy_shelf: string;
    items: LegacyImportItemDoc[];
  }) => void;
  onAddUnlistedBook: () => void;
  onItemVerifiedOnShelf?: () => void;
}

const ENRICH_STYLE: Record<string, { label: string; cls: string }> = {
  verified: { label: "מאומת", cls: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800" },
  partial: { label: "חלקי", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" },
  not_found: { label: "לא זוהה", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800" },
};

export const LegacyShelfVerifyPanel: React.FC<LegacyShelfVerifyPanelProps> = ({
  cabinet,
  shelfNumber,
  connected,
  onSyncLegacyItems,
  onSubmitLegacyVerifyRequest,
  onCaptureForLegacyItem,
  onCaptureForLegacySet,
  onAddUnlistedBook,
  onItemVerifiedOnShelf,
}) => {
  const [baseItemsMap, setBaseItemsMap] = useState<Record<string, LegacyImportItemDoc>>({});
  const [queue, setQueue] = useState<LegacyQueuedVerifyRequest[]>([]);
  const [selectedShelf, setSelectedShelf] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"pending" | "missing_on_shelf" | "verified_to_books" | "all">("pending");
  const [searchQ, setSearchQ] = useState("");
  const [copiesByItem, setCopiesByItem] = useState<Record<string, number>>({});
  const [expandedSetKeys, setExpandedSetKeys] = useState<Record<string, boolean>>({});
  const [verifyingSetKey, setVerifyingSetKey] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [quizItem, setQuizItem] = useState<LegacyImportItemDoc | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(40);

  const reloadLocal = useCallback(async () => {
    const [cache, q] = await Promise.all([loadLegacyItemsCache(), loadLegacyVerifyQueue()]);
    setBaseItemsMap(cache.items);
    setQueue(q);
  }, []);

  useEffect(() => {
    void reloadLocal();
  }, [reloadLocal]);

  const handleSync = useCallback(async () => {
    if (!connected) {
      setFeedback("אין חיבור לרשת — עובדים מהמטמון המקומי (IDB).");
      return;
    }
    setSyncing(true);
    setFeedback(null);
    try {
      const flushRes = await flushLegacyVerifyQueue({
        isConnected: () => connected,
        submitLegacyVerifyRequest: onSubmitLegacyVerifyRequest,
      });
      const pullRes = await onSyncLegacyItems();
      await reloadLocal();
      setFeedback(
        pullRes.pulled > 0 || flushRes.sent > 0
          ? `סונכרן: נשלחו ${flushRes.sent} פעולות, ירדו ${pullRes.pulled} עדכונים (${pullRes.total} סה״כ).`
          : `הכול מעודכן (${pullRes.total} רשומות במטמון).`
      );
    } catch (err: any) {
      setFeedback(String(err?.message || "שגיאה בסנכרון אימות המדף"));
    } finally {
      setSyncing(false);
    }
  }, [connected, onSubmitLegacyVerifyRequest, onSyncLegacyItems, reloadLocal]);

  // Auto-sync once when connected and local cache is empty or queue has items
  useEffect(() => {
    if (!connected) return;
    if (Object.keys(baseItemsMap).length === 0 || queue.length > 0) {
      const timer = setTimeout(() => {
        void handleSync();
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const { items: allItems, pendingSyncIds } = useMemo(
    () => applyQueuedRequestsOptimistically(baseItemsMap, queue),
    [baseItemsMap, queue]
  );

  const shelfGroups = useMemo(() => buildLegacyShelfGroups(allItems), [allItems]);

  const filteredItems = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return allItems.filter((item) => {
      if (selectedShelf !== "all" && item.legacy_shelf !== selectedShelf) return false;
      if (statusFilter !== "all" && item.verify_status !== statusFilter) return false;
      if (q) {
        const hay = `${item.id} ${item.title} ${item.set_name || ""} ${item.author || ""} ${item.publisher || ""} ${item.raw_text || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, selectedShelf, statusFilter, searchQ]);

  const dispatchAction = async (
    item: LegacyImportItemDoc,
    action: LegacyVerifyAction,
    extra?: { author?: string; publisher?: string; copies?: number; applyToSet?: boolean }
  ) => {
    await enqueueLegacyVerifyRequest({
      item_id: item.id,
      action,
      copies: extra?.copies,
      cabinet_sync_id: action === "verify" ? cabinet.sync_id : undefined,
      cabinet_code: action === "verify" ? cabinet.code : undefined,
      shelf_number: action === "verify" ? shelfNumber : undefined,
      author: extra?.author,
      publisher: extra?.publisher,
      apply_to_set: extra?.applyToSet,
    });
    await reloadLocal();
    if (action === "verify") {
      onItemVerifiedOnShelf?.();
    }

    if (connected) {
      void flushLegacyVerifyQueue({
        isConnected: () => connected,
        submitLegacyVerifyRequest: onSubmitLegacyVerifyRequest,
      }).then(() => reloadLocal()).catch(() => {});
      setFeedback(
        action === "verify"
          ? `נשמר מקומית ונשלח לדסקטופ: ׳${item.title}׳ (${extra?.copies || item.copies} עותקים)`
          : action === "missing"
          ? `סומן כ׳לא במדף׳: ׳${item.title}׳`
          : action === "pending"
          ? `הוחזר לממתינים: ׳${item.title}׳`
          : `עודכנה בחירה עבור ׳${item.title}׳`
      );
    } else {
      setFeedback("נשמר מקומית · ממתין לדסקטופ");
    }
  };

  const getCopies = (item: LegacyImportItemDoc) =>
    copiesByItem[item.id] != null ? copiesByItem[item.id] : Math.max(1, item.copies || 1);

  const groupedEntries = useMemo(() => groupLegacyItemsBySet(filteredItems), [filteredItems]);

  const handleVerifySetPending = async (entry: LegacySetGroupEntry<LegacyImportItemDoc>) => {
    const pendingItems = entry.items.filter((it) => it.verify_status === "pending");
    if (pendingItems.length === 0) return;
    setVerifyingSetKey(entry.key);
    try {
      for (const it of pendingItems) {
        await enqueueLegacyVerifyRequest({
          item_id: it.id,
          action: "verify",
          copies: getCopies(it),
          cabinet_sync_id: cabinet.sync_id,
          cabinet_code: cabinet.code,
          shelf_number: shelfNumber,
        });
      }
      await reloadLocal();
      onItemVerifiedOnShelf?.();
      if (connected) {
        void flushLegacyVerifyQueue({
          isConnected: () => connected,
          submitLegacyVerifyRequest: onSubmitLegacyVerifyRequest,
        }).then(() => reloadLocal()).catch(() => {});
        setFeedback(`נשמרו ונשלחו לדסקטופ ${pendingItems.length} כרכים מתוך הסט ׳${entry.set_name}׳.`);
      } else {
        setFeedback(`נשמרו מקומית ${pendingItems.length} כרכים מתוך הסט ׳${entry.set_name}׳ · ממתין לדסקטופ`);
      }
    } finally {
      setVerifyingSetKey(null);
    }
  };

  const renderItemCard = (item: LegacyImportItemDoc, compactInSet = false) => {
    const eb = ENRICH_STYLE[item.enrich_status || ""];
    const isPendingSync = pendingSyncIds.has(item.id);
    const copies = getCopies(item);
    const authorCands = item.candidates?.author || [];
    const pubCands = item.candidates?.publisher || [];
    const hasCands = authorCands.length > 0 || pubCands.length > 0;
    const sibCount = findSetSiblings(allItems, item).length;

    return (
      <div
        key={item.id}
        className={`rounded-2xl border p-3.5 space-y-2.5 ${
          compactInSet
            ? "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/80"
            : "border-[var(--otzar-border)] bg-[var(--otzar-surface)] shadow-xs"
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">{item.id}</span>
              {!compactInSet && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">{item.legacy_shelf}</span>
              )}
              {eb && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${eb.cls}`}>
                  {eb.label}
                </span>
              )}
              {isPendingSync && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  נשמר מקומית · ממתין לדסקטופ
                </span>
              )}
            </div>
            <h4 className={`${compactInSet ? "text-sm" : "text-base"} font-bold text-[var(--otzar-text)] leading-snug`}>
              {item.title || item.raw_text}
            </h4>
            {(item.set_name && item.set_name !== item.title || item.volume || item.set_global_number != null) && (
              <div className="text-xs text-[var(--otzar-text-muted)] font-medium">
                {[
                  !compactInSet && item.set_name && item.set_name !== item.title ? `סט: ${item.set_name}` : "",
                  item.volume ? `כרך: ${item.volume}` : "",
                  item.set_global_number != null ? `מס׳ ${item.set_global_number}` : "",
                ].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
        </div>

        {/* Clickable Author / Publisher / Year block */}
        <button
          type="button"
          onClick={() => setQuizItem(item)}
          className="w-full text-right rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]/70 px-3 py-2 space-y-0.5 active:scale-[0.99]"
        >
          <div className="text-xs flex flex-wrap gap-x-3 gap-y-0.5">
            <span>מחבר: <strong className="text-[var(--otzar-text)]">{item.author || "לא ידוע"}</strong></span>
            {item.publisher && <span>הוצאה: <strong className="text-[var(--otzar-text)]">{item.publisher}</strong></span>}
            {item.pub_year && <span>שנה: <strong className="text-[var(--otzar-text)]">{item.pub_year}</strong></span>}
          </div>
          <div className="text-[10px] font-bold text-[var(--otzar-accent)]">
            לא נכון? לחץ לבחירה מהירה / עריכה / החלפה בצילום
          </div>
        </button>

        {item.enrich_note && (
          <p className="text-[11px] leading-relaxed text-[var(--otzar-text-muted)]">{item.enrich_note}</p>
        )}

        {/* Inline Quiz Candidate Buttons */}
        {hasCands && item.verify_status === "pending" && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 dark:border-indigo-900 dark:bg-indigo-950/25 p-2 space-y-1.5">
            <div className="flex items-center gap-1 text-[10px] font-bold text-indigo-800 dark:text-indigo-200">
              <Sparkles className="w-3 h-3" />
              <span>בחירה מהירה (Quiz):</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {authorCands.map((cand) => (
                <button
                  key={`ia-${cand}`}
                  type="button"
                  onClick={() =>
                    void dispatchAction(item, "update_fields", {
                      author: cand,
                      applyToSet: sibCount > 0,
                    })
                  }
                  className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-bold active:scale-[0.98] ${
                    item.author === cand
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "bg-white border-indigo-200 text-indigo-900 dark:bg-slate-900 dark:border-indigo-800 dark:text-indigo-200"
                  }`}
                >
                  {cand}
                </button>
              ))}
              {pubCands.map((cand) => (
                <button
                  key={`ip-${cand}`}
                  type="button"
                  onClick={() =>
                    void dispatchAction(item, "update_fields", {
                      publisher: cand,
                      applyToSet: sibCount > 0,
                    })
                  }
                  className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-bold active:scale-[0.98] ${
                    item.publisher === cand
                      ? "bg-teal-600 border-teal-600 text-white"
                      : "bg-white border-teal-200 text-teal-900 dark:bg-slate-900 dark:border-teal-800 dark:text-teal-200"
                  }`}
                >
                  הוצאה: {cand}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setQuizItem(item)}
                className="min-h-[38px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-2.5 text-xs font-bold"
              >
                אחר / צלם שער
              </button>
            </div>
          </div>
        )}

        {/* Verified barcodes summary */}
        {item.verify_status === "verified_to_books" && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/35 dark:border-emerald-800 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200 font-semibold">
            אומת לארון {item.cabinet_code || cabinet.code} מדף {item.shelf_number || shelfNumber}
            {item.verified_barcodes?.length ? ` · ברקוד: ${item.verified_barcodes.join(", ")}` : ""}
          </div>
        )}

        {/* Copies stepper + Big thumb actions */}
        {item.verify_status !== "verified_to_books" && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-xs font-bold text-[var(--otzar-text-muted)]">עותקים לאימות:</span>
            <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] p-1">
              <button
                type="button"
                onClick={() => setCopiesByItem((prev) => ({ ...prev, [item.id]: Math.max(1, copies - 1) }))}
                className="w-8 h-8 rounded-lg bg-[var(--otzar-surface)] border border-[var(--otzar-border-muted)] flex items-center justify-center"
                aria-label="הפחת עותק"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-6 text-center text-sm font-bold tabular-nums">{copies}</span>
              <button
                type="button"
                onClick={() => setCopiesByItem((prev) => ({ ...prev, [item.id]: Math.min(50, copies + 1) }))}
                className="w-8 h-8 rounded-lg bg-[var(--otzar-surface)] border border-[var(--otzar-border-muted)] flex items-center justify-center"
                aria-label="הוסף עותק"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-0.5">
          {item.verify_status !== "verified_to_books" ? (
            <button
              type="button"
              onClick={() => void dispatchAction(item, "verify", { copies })}
              className="min-h-[48px] rounded-2xl bg-emerald-600 text-white text-sm font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>נמצא</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onCaptureForLegacyItem(item)}
              className="min-h-[48px] rounded-2xl bg-indigo-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <Camera className="w-4 h-4" />
              <span>{compactInSet ? "צלם כרך" : "השלם מצילום"}</span>
            </button>
          )}

          {item.verify_status !== "verified_to_books" && (
            <button
              type="button"
              onClick={() => onCaptureForLegacyItem(item)}
              className="min-h-[48px] rounded-2xl border border-indigo-300 bg-indigo-50 text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <Camera className="w-4 h-4" />
              <span>{compactInSet ? "צלם כרך" : "השלם מצילום"}</span>
            </button>
          )}

          {item.verify_status === "pending" ? (
            <button
              type="button"
              onClick={() => void dispatchAction(item, "missing")}
              className="col-span-2 min-h-[44px] rounded-2xl border border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/35 dark:text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <XCircle className="w-4 h-4" />
              <span>לא במדף</span>
            </button>
          ) : item.verify_status !== "verified_to_books" ? (
            <button
              type="button"
              onClick={() => void dispatchAction(item, "pending")}
              className="col-span-2 min-h-[44px] rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
            >
              <RotateCcw className="w-4 h-4" />
              <span>החזר לממתינים</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Shelf group selector & status filters */}
      <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-3 space-y-2.5 shadow-xs">
        <div className="flex items-center gap-2">
          <select
            value={selectedShelf}
            onChange={(e) => { setSelectedShelf(e.target.value); setVisibleLimit(40); }}
            className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] px-3 text-xs font-bold"
          >
            <option value="all">כל מדפי האקסל ({allItems.filter((x) => x.verify_status === "pending").length} ממתינים)</option>
            {shelfGroups.map((g) => (
              <option key={g.legacy_shelf} value={g.legacy_shelf}>
                {g.legacy_shelf} · {g.pending} ממתינים ({g.total} סה״כ)
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="min-h-[42px] min-w-[42px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] flex items-center justify-center shrink-0 active:scale-95"
            aria-label="סנכרן אימות מדף"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-[var(--otzar-text-muted)]" />
          <input
            type="text"
            value={searchQ}
            onChange={(e) => { setSearchQ(e.target.value); setVisibleLimit(40); }}
            placeholder="חיפוש ספר, סט, מחבר, הוצאה..."
            className="w-full min-h-[40px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] pr-9 pl-3 text-xs"
          />
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {([
            ["pending", "ממתינים"],
            ["missing_on_shelf", "לא במדף"],
            ["verified_to_books", "אומתו"],
            ["all", "הכול"],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => { setStatusFilter(val); setVisibleLimit(40); }}
              className={`min-h-[36px] rounded-xl text-[11px] font-bold border transition-colors ${
                statusFilter === val
                  ? "bg-[var(--otzar-accent)] border-[var(--otzar-accent)] text-white"
                  : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)] text-[var(--otzar-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onAddUnlistedBook}
          className="w-full min-h-[44px] rounded-xl border border-dashed border-[var(--otzar-accent)]/60 bg-[var(--otzar-accent-soft)]/50 text-[var(--otzar-accent)] text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.99]"
        >
          <Plus className="w-4 h-4" />
          <span>ספר שלא היה באקסל (צילום AI רגיל)</span>
        </button>

        {(queue.length > 0 || feedback) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-xl bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)]">
            <span className="font-semibold text-[var(--otzar-text)]">{feedback || `בתור סנכרון: ${queue.length}`}</span>
            {queue.length > 0 && (
              <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 shrink-0">
                <CloudOff className="w-3.5 h-3.5" />
                נשמר מקומית · ממתין לדסקטופ ({queue.length})
              </span>
            )}
          </div>
        )}
      </div>

      {/* Empty / List */}
      {allItems.length === 0 ? (
        <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-6 text-center space-y-2">
          <div className="text-sm font-bold">אין עדיין רשומות אימות במכשיר</div>
          <p className="text-xs text-[var(--otzar-text-muted)]">
            וודא שטענת את <code>data.js</code> בדסקטופ (כלים וטיוב ← אימות מדף) וסנכרנת לענן, ואז לחץ רענן למעלה.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-5 text-center text-xs text-[var(--otzar-text-muted)]">
          אין ספרים בסינון הנוכחי.
        </div>
      ) : (
        <div className="space-y-3">
          {groupedEntries.slice(0, visibleLimit).map((entry) => {
            if (entry.kind === "single") {
              return renderItemCard(entry.item);
            }
            const isExpanded = Boolean(expandedSetKeys[entry.key]);
            const hasPendingSync = entry.items.some((it) => pendingSyncIds.has(it.id));
            return (
              <div
                key={entry.key}
                className="rounded-2xl border-2 border-indigo-200 dark:border-indigo-900/70 bg-[var(--otzar-surface)] p-3.5 shadow-xs space-y-2.5"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
                      <Layers className="w-3 h-3" />
                      סט · {entry.items.length} כרכים
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {entry.legacy_shelf}
                    </span>
                    {entry.withCandidatesCount > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                        {entry.withCandidatesCount} עם מועמדים
                      </span>
                    )}
                    {hasPendingSync && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                        נשמר מקומית · ממתין לדסקטופ
                      </span>
                    )}
                  </div>
                  <h4 className="text-base font-bold text-[var(--otzar-text)] leading-snug">
                    {entry.set_name}
                  </h4>
                  <div className="text-[11px] font-semibold text-[var(--otzar-text-muted)]">
                    {entry.pendingCount} ממתינים · {entry.verifiedCount} אומתו
                    {entry.missingCount > 0 ? ` · ${entry.missingCount} חסרים` : ""}
                    {` · ${entry.totalCopies} עותקים`}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {entry.pendingCount > 0 ? (
                    <button
                      type="button"
                      disabled={verifyingSetKey === entry.key}
                      onClick={() => void handleVerifySetPending(entry)}
                      className="min-h-[46px] rounded-2xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>✅ אשר כרכים ({entry.pendingCount})</span>
                    </button>
                  ) : (
                    <div className="min-h-[46px] rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>כל הכרכים טופלו</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSetKeys((prev) => ({ ...prev, [entry.key]: !prev[entry.key] }))
                    }
                    className="min-h-[46px] rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
                  >
                    {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    <span>{isExpanded ? "סגור כרכים" : "פתח כרכים"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onCaptureForLegacySet({
                        set_name: entry.set_name,
                        legacy_shelf: entry.legacy_shelf,
                        items: entry.items,
                      })
                    }
                    className="col-span-2 min-h-[46px] rounded-2xl bg-indigo-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98]"
                  >
                    <Camera className="w-4 h-4" />
                    <span>📷 צלם את הסט על המדף (1–3 תמונות)</span>
                  </button>
                </div>

                {isExpanded && (
                  <div className="pt-1 space-y-2 border-t border-[var(--otzar-border-muted)]">
                    {entry.items.map((it) => renderItemCard(it, true))}
                  </div>
                )}
              </div>
            );
          })}

          {groupedEntries.length > visibleLimit && (
            <button
              type="button"
              onClick={() => setVisibleLimit((v) => v + 40)}
              className="w-full min-h-[44px] rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] text-xs font-bold"
            >
              טען עוד ({groupedEntries.length - visibleLimit} נותרו)
            </button>
          )}
        </div>
      )}

      {quizItem && (
        <LegacyQuizDrawer
          item={quizItem}
          siblingCount={findSetSiblings(allItems, quizItem).length}
          onClose={() => setQuizItem(null)}
          onSaveFields={async ({ author, publisher, applyToSet }) => {
            if (author === undefined && publisher === undefined) return;
            await dispatchAction(quizItem, "update_fields", { author, publisher, applyToSet });
          }}
          onCaptureCover={() => onCaptureForLegacyItem(quizItem)}
        />
      )}
    </div>
  );
};