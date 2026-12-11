import React from "react";
import { AlertTriangle, ArrowLeft, Camera, Check, Lock, Ruler } from "lucide-react";
import type { BookDoc, CabinetDoc, UnifiedShelfDoc } from "../../types.ts";
import { buildCabinetShelfSyncId } from "../../../shared/torah/shelfModel.ts";
import { buildShelfLocationKey, computeStaleShelfStatuses } from "../../../shared/torah/measuredShelfStale.ts";
import { formatRelayShelfLabel } from "./relaySessionStorage.ts";
import { SearchableSelect } from "../SearchableSelect.tsx";

interface AiRelayShelfSelectStepProps {
  cabinets: CabinetDoc[];
  cabinetShelves: UnifiedShelfDoc[];
  books: BookDoc[];
  connected: boolean;
  cabinetSyncId: string;
  shelfNumber: number;
  onSelectCabinet: (syncId: string) => void;
  onSelectShelf: (shelfNumber: number) => void;
  onProceedToMeasure: () => void;
  onSkipToCapture: () => void;
  onMarkShelfFull?: (cabinet: CabinetDoc, shelfNumber: number) => Promise<void>;
  onOpenQuickMeasure?: () => void;
  onOpenShelfAudit?: () => void;
}

export const AiRelayShelfSelectStep: React.FC<AiRelayShelfSelectStepProps> = ({
  cabinets,
  cabinetShelves,
  books,
  connected,
  cabinetSyncId,
  shelfNumber,
  onSelectCabinet,
  onSelectShelf,
  onProceedToMeasure,
  onSkipToCapture,
  onMarkShelfFull,
  onOpenQuickMeasure,
  onOpenShelfAudit,
}) => {
  const [markingFull, setMarkingFull] = React.useState(false);
  const selectedCabinet =
    cabinets.find((c) => c.sync_id === cabinetSyncId) || cabinets[0] || null;
  const shelvesCount = Math.max(1, Number(selectedCabinet?.shelves_count) || 5);
  const roofShelfNumber = shelvesCount + 1;

  const shelvesMap = React.useMemo(() => {
    const map = new Map<string, UnifiedShelfDoc>();
    for (const s of cabinetShelves) {
      map.set(buildCabinetShelfSyncId(s.cabinet_sync_id, s.shelf_number), s);
    }
    return map;
  }, [cabinetShelves]);

  const selectedShelfDoc = selectedCabinet
    ? shelvesMap.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, shelfNumber)) || null
    : null;
  const selectedMeasuredTotal = selectedShelfDoc?.measured_at
    ? Math.round(((Number(selectedShelfDoc.standing_cm) || 0) + (Number(selectedShelfDoc.lying_cm) || 0)) * 10) / 10
    : null;

  const staleStatuses = React.useMemo(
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

  const selectedStaleKey = selectedCabinet
    ? buildShelfLocationKey(selectedCabinet.sync_id, shelfNumber)
    : null;
  const selectedStale = selectedStaleKey ? staleStatuses.byKey.get(selectedStaleKey) || null : null;

  const roofDoc = selectedCabinet
    ? shelvesMap.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, roofShelfNumber)) || null
    : null;
  const roofMeasured = Boolean(roofDoc?.measured_at);
  const roofStaleKey = selectedCabinet
    ? buildShelfLocationKey(selectedCabinet.sync_id, roofShelfNumber)
    : null;
  const roofNeedsRemeasure = Boolean(roofStaleKey && staleStatuses.byKey.get(roofStaleKey)?.needsRemeasure);

  return (
    <div className="space-y-4">
      {/* Compact 3-Step Header */}
      <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-[var(--otzar-text)]">
            <Lock className="h-4 w-4 text-[var(--otzar-accent)]" />
            <span>שלב 1 מתוך 3 · בחירת מדף לעבודה</span>
          </div>
          <span className="text-[11px] font-semibold text-[var(--otzar-text-muted)]">
            1 בחירה · 2 מדידה · 3 צילום
          </span>
        </div>

        {(onOpenQuickMeasure || onOpenShelfAudit) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--otzar-border-muted)]">
            {onOpenQuickMeasure && (
              <button
                type="button"
                onClick={onOpenQuickMeasure}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2.5 text-xs font-semibold text-[var(--otzar-text)] active:scale-95"
              >
                <Ruler className="h-3.5 w-3.5 text-[var(--otzar-accent)]" />
                <span>מדידת מדף מהירה</span>
              </button>
            )}
            {onOpenShelfAudit && (
              <button
                type="button"
                onClick={onOpenShelfAudit}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--otzar-accent)]/50 bg-[var(--otzar-accent-soft)] px-2.5 text-xs font-bold text-[var(--otzar-accent)] active:scale-95"
              >
                <Ruler className="h-3.5 w-3.5" />
                <span>בדיקת מדף וצילום</span>
              </button>
            )}
          </div>
        )}
      </div>

      {cabinets.length === 0 ? (
        <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-5 text-center text-sm text-[var(--otzar-text-muted)]">
          לא נמצאו ארונות מסונכרנים עדיין. סנכרן מול המחשב או הוסף ארון תחילה.
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-4 space-y-4">
          {/* Cabinet Selector */}
          <div>
            <label
              htmlFor="relay-step1-cabinet-select"
              className="block text-xs font-bold text-[var(--otzar-text-muted)] mb-1.5"
            >
              בחר ארון
            </label>
            <SearchableSelect
              id="relay-step1-cabinet-select"
              title="בחר ארון"
              ariaLabel="בחר ארון"
              value={selectedCabinet?.sync_id || ""}
              onChange={onSelectCabinet}
              options={cabinets.map((cab) => ({
                value: cab.sync_id,
                label: cab.main_subject ? `ארון ${cab.code} — ${cab.main_subject}` : `ארון ${cab.code}`,
                keywords: `${cab.code} ${cab.main_subject || ""}`,
              }))}
              buttonClassName="!min-h-[46px] !bg-[var(--otzar-bg)] !text-sm !font-bold"
            />
          </div>

          {/* Quick Shelf Buttons 1..N + Roof */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--otzar-text-muted)]">
                בחר מדף (✓ = מדף שכבר נמדד)
              </span>
              <button
                type="button"
                onClick={() => onSelectShelf(roofShelfNumber)}
                className={`min-h-[40px] inline-flex items-center gap-1 rounded-xl border px-3 text-xs font-bold transition-colors ${
                  shelfNumber === roofShelfNumber
                    ? "border-purple-600 bg-purple-600 text-white shadow-xs"
                    : roofNeedsRemeasure
                    ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                    : roofMeasured
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                    : "border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950/30 dark:text-purple-200"
                }`}
              >
                {roofNeedsRemeasure ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : roofMeasured ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : null}
                <span>גג הארון ({roofShelfNumber})</span>
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: shelvesCount }, (_, idx) => idx + 1).map((num) => {
                const docForSlot = selectedCabinet
                  ? shelvesMap.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, num))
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
                    onClick={() => onSelectShelf(num)}
                    className={`relative min-h-[48px] rounded-xl border tabular-nums transition-colors flex flex-col items-center justify-center active:scale-95 ${
                      selected
                        ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white font-bold shadow-xs"
                        : needsRemeasure
                        ? "border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-200 font-semibold"
                        : measured
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 font-semibold"
                        : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] font-medium"
                    }`}
                  >
                    <span className="text-base leading-none">{num}</span>
                    {needsRemeasure ? (
                      <span
                        className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-bold leading-none ${
                          selected ? "text-white/95" : "text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        <span>+{slotStale?.addedBooksCount || 1}</span>
                      </span>
                    ) : measured ? (
                      <span
                        className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-bold leading-none ${
                          selected ? "text-white/95" : "text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Shelf Status Summary */}
          {selectedCabinet && (
            <div className="space-y-2">
              <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[var(--otzar-text)]">
                  נבחר: ארון {selectedCabinet.code} · {formatRelayShelfLabel(shelfNumber, selectedCabinet.shelves_count)}
                </span>
                {selectedStale?.needsRemeasure ? (
                  <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    לבדיקה חוזרת ({selectedMeasuredTotal} ס״מ)
                  </span>
                ) : selectedMeasuredTotal != null ? (
                  <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    <Check className="h-3.5 w-3.5" />
                    נמדד ({selectedMeasuredTotal} ס״מ)
                  </span>
                ) : (
                  <span className="font-semibold text-[var(--otzar-text-muted)]">טרם נמדד</span>
                )}
              </div>

              {selectedStale?.needsRemeasure && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <p className="font-semibold leading-relaxed">
                      {selectedStale.addedBooksCount === 1
                        ? "נוסף ספר 1 למדף זה לאחר המדידה האחרונה — מומלץ למדוד מחדש או לסמן כמלא."
                        : `נוספו ${selectedStale.addedBooksCount} ספרים למדף זה לאחר המדידה האחרונה — מומלץ למדוד מחדש או לסמן כמלא.`}
                    </p>
                  </div>
                  {onMarkShelfFull && (
                    <button
                      type="button"
                      disabled={markingFull || !connected}
                      onClick={async () => {
                        setMarkingFull(true);
                        try {
                          await onMarkShelfFull(selectedCabinet, shelfNumber);
                        } finally {
                          setMarkingFull(false);
                        }
                      }}
                      className="w-full min-h-[38px] rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white shadow-xs active:scale-[0.99] disabled:opacity-50"
                    >
                      {markingFull ? "מסמן כמלא..." : "סמן כמלא (0 פנוי)"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Thumb-zone Primary & Secondary CTAs */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={!selectedCabinet}
              onClick={onProceedToMeasure}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-4 text-base font-bold text-white shadow-sm active:scale-[0.99] disabled:opacity-45"
            >
              <Ruler className="h-5 w-5" />
              <span>המשך למדידה</span>
              <ArrowLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={!selectedCabinet}
              onClick={onSkipToCapture}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-4 text-sm font-semibold text-[var(--otzar-text)] active:scale-[0.99] disabled:opacity-45"
            >
              <Camera className="h-4 w-4 text-[var(--otzar-accent)]" />
              <span>דלג ישר לצילום</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
