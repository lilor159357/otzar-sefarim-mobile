import React, { useEffect, useMemo, useState } from "react";
import { Ruler, X } from "lucide-react";
import type { BookDoc, CabinetDoc, LibraryMetaDoc, UnifiedShelfDoc } from "../../types.ts";
import { BACK_PRIORITY, useAndroidBackLayer } from "../../lib/androidBackButton.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import { buildCabinetShelfSyncId, type ShelfType } from "../../../shared/torah/shelfModel.ts";
import { buildShelfLocationKey, computeStaleShelfStatuses } from "../../../shared/torah/measuredShelfStale.ts";
import { ShelfMeasureFormCore } from "./ShelfMeasureFormCore.tsx";

interface QuickShelfMeasureSheetProps {
  open: boolean;
  cabinets: CabinetDoc[];
  cabinetShelves: UnifiedShelfDoc[];
  books: BookDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  onClose: () => void;
  onMarkShelfFull?: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
  }) => Promise<UnifiedShelfDoc>;
  onSaveShelf: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    shelfType: ShelfType;
    widthCm: number;
    freeCm?: number | null;
    directStandingCm?: number | null;
    lyingCm: number;
  }) => Promise<UnifiedShelfDoc>;
  onResetShelf: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    widthCm: number;
    shelfType?: ShelfType;
  }) => Promise<UnifiedShelfDoc>;
}

const LAST_CAB_KEY = "otzar_quick_measure_last_cab";

export const QuickShelfMeasureSheet: React.FC<QuickShelfMeasureSheetProps> = ({
  open,
  cabinets,
  cabinetShelves,
  books,
  meta,
  connected,
  onClose,
  onMarkShelfFull,
  onSaveShelf,
  onResetShelf,
}) => {
  const { t } = useStrings();

  useAndroidBackLayer(open, BACK_PRIORITY.WIZARD, () => {
    onClose();
    return true;
  });

  const [cabinetSyncId, setCabinetSyncId] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_CAB_KEY) || "";
    } catch {
      return "";
    }
  });
  const [shelfNumber, setShelfNumber] = useState<number>(1);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const selectedCabinet = useMemo(
    () => cabinets.find((c) => c.sync_id === cabinetSyncId) || cabinets[0] || null,
    [cabinets, cabinetSyncId]
  );

  useEffect(() => {
    if (!open) return;
    if (!cabinetSyncId && cabinets.length > 0) {
      setCabinetSyncId(cabinets[0].sync_id);
    }
  }, [open, cabinetSyncId, cabinets]);

  const shelvesMapByCabAndNum = useMemo(() => {
    const map = new Map<string, UnifiedShelfDoc>();
    for (const s of cabinetShelves) {
      map.set(buildCabinetShelfSyncId(s.cabinet_sync_id, s.shelf_number), s);
    }
    return map;
  }, [cabinetShelves]);

  const staleStatuses = useMemo(
    () =>
      computeStaleShelfStatuses(
        cabinetShelves.map((s) => ({
          cabinetRef: s.cabinet_sync_id,
          shelfNumber: s.shelf_number,
          measuredAt: s.measured_at,
          shelfType: s.shelf_type,
          widthCm: s.width_cm,
          standingCm: s.standing_cm,
          lyingCm: s.lying_cm,
        })),
        books.map((b) => ({
          cabinetRef: b.cabinet_sync_id,
          shelfNumber: b.shelf_number,
          location_updated_at: b.location_updated_at || b.updated_at || null,
          deleted_at: b.deleted_at,
        }))
      ),
    [cabinetShelves, books]
  );

  const activeStaleKey = selectedCabinet
    ? buildShelfLocationKey(selectedCabinet.sync_id, shelfNumber)
    : null;
  const activeStaleAdditionsCount = (activeStaleKey ? staleStatuses.byKey.get(activeStaleKey)?.addedBooksCount : 0) ?? 0;

  if (!open) return null;

  const shelvesCount = Math.max(1, Number(selectedCabinet?.shelves_count) || 5);
  const roofShelfNumber = shelvesCount + 1;

  const handleCabinetChange = (nextSyncId: string) => {
    setCabinetSyncId(nextSyncId);
    setShelfNumber(1);
    setFeedback(null);
    try {
      localStorage.setItem(LAST_CAB_KEY, nextSyncId);
    } catch {}
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--otzar-bg)] text-[var(--otzar-text)]">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Ruler className="h-5 w-5 shrink-0 text-[var(--otzar-accent)]" />
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold">{t("mobile.quickMeasureTitle")}</h2>
            <p className="truncate text-[11px] text-[var(--otzar-text-muted)]">
              מדידה מהירה ישירה לדוח ולסנכרון הענן
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="סגור"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 pb-28 space-y-4">
        {!connected && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            לא מחובר כרגע ל-Firebase — יש להתחבר כדי לשמור ישירות לענן.
          </div>
        )}

        {/* Cabinet & Shelf Selector */}
        <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-3.5 space-y-3">
          <div>
            <label className="block text-xs font-bold text-[var(--otzar-text-muted)] mb-1">
              בחר ארון
            </label>
            <select
              value={selectedCabinet?.sync_id || ""}
              onChange={(e) => handleCabinetChange(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-sm font-bold"
            >
              {cabinets.map((cab) => (
                <option key={cab.sync_id} value={cab.sync_id}>
                  ארון {cab.code}{cab.main_subject ? ` — ${cab.main_subject}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--otzar-text-muted)]">בחר מדף</span>
              <button
                type="button"
                onClick={() => {
                  setShelfNumber(roofShelfNumber);
                  setFeedback(null);
                }}
                className={`min-h-[34px] rounded-xl border px-3 text-xs font-bold transition-colors ${
                  shelfNumber === roofShelfNumber
                    ? "border-purple-500 bg-purple-600 text-white"
                    : "border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950/30 dark:text-purple-200"
                }`}
              >
                {t("mobile.quickMeasureRoofBtn")} ({roofShelfNumber})
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {Array.from({ length: shelvesCount }, (_, idx) => idx + 1).map((num) => {
                const docForSlot = selectedCabinet
                  ? shelvesMapByCabAndNum.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, num))
                  : undefined;
                const measured = Boolean(docForSlot?.measured_at);
                const slotKey = selectedCabinet ? buildShelfLocationKey(selectedCabinet.sync_id, num) : null;
                const slotStale = slotKey ? staleStatuses.byKey.get(slotKey) : undefined;
                const needsRemeasure = Boolean(slotStale?.needsRemeasure);
                const selected = shelfNumber === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      setShelfNumber(num);
                      setFeedback(null);
                    }}
                    className={`min-h-[44px] rounded-xl border text-center tabular-nums transition-colors flex flex-col items-center justify-center ${
                      selected
                        ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white font-bold"
                        : needsRemeasure
                        ? "border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-200 font-semibold"
                        : measured
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 font-semibold"
                        : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)]"
                    }`}
                  >
                    <span className="text-sm">{num}</span>
                    {needsRemeasure && !selected ? (
                      <span className="text-[9px] font-bold leading-none mt-0.5 text-amber-700 dark:text-amber-300">
                        +{slotStale?.addedBooksCount || 1} לבדיקה
                      </span>
                    ) : measured && !selected ? (
                      <span className="text-[9px] font-bold leading-none mt-0.5">מדוד</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <ShelfMeasureFormCore
          cabinet={selectedCabinet}
          shelfNumber={shelfNumber}
          cabinetShelves={cabinetShelves}
          meta={meta}
          connected={connected}
          active={open}
          primaryButtonLabel={t("mobile.quickMeasureSaveNextBtn")}
          footerMode="sticky-sheet"
          externalFeedback={feedback}
          onClearExternalFeedback={() => setFeedback(null)}
          staleAdditionsCount={activeStaleAdditionsCount}
          onMarkFull={
            onMarkShelfFull && selectedCabinet
              ? () =>
                  onMarkShelfFull({
                    cabinetSyncId: selectedCabinet.sync_id,
                    cabinetCode: selectedCabinet.code,
                    shelfNumber,
                  })
              : undefined
          }
          onSaveShelf={onSaveShelf}
          onResetShelf={onResetShelf}
          onSaved={({ cabinet, shelfNumber: savedShelf, totalCm }) => {
            if (savedShelf < shelvesCount) {
              const nextShelf = savedShelf + 1;
              setShelfNumber(nextShelf);
              setFeedback({
                kind: "ok",
                text: `מדף ${savedShelf} נשמר (${totalCm} ס״מ) · עובר למדף ${nextShelf}`,
              });
            } else {
              setFeedback({
                kind: "ok",
                text:
                  savedShelf === roofShelfNumber
                    ? `גג הארון (${cabinet.code}) נשמר בהצלחה`
                    : `מדף ${savedShelf} נשמר — זהו המדף האחרון בארון ${cabinet.code}`,
              });
            }
          }}
        />
      </div>
    </div>
  );
};
