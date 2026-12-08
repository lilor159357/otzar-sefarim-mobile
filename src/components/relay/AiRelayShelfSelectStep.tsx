import React from "react";
import { ArrowLeft, Camera, Check, Lock, Ruler } from "lucide-react";
import type { CabinetDoc, UnifiedShelfDoc } from "../../types.ts";
import { buildCabinetShelfSyncId } from "../../../shared/torah/shelfModel.ts";
import { formatRelayShelfLabel } from "./relaySessionStorage.ts";

interface AiRelayShelfSelectStepProps {
  cabinets: CabinetDoc[];
  cabinetShelves: UnifiedShelfDoc[];
  cabinetSyncId: string;
  shelfNumber: number;
  onSelectCabinet: (syncId: string) => void;
  onSelectShelf: (shelfNumber: number) => void;
  onProceedToMeasure: () => void;
  onSkipToCapture: () => void;
  onOpenQuickMeasure?: () => void;
  onOpenShelfAudit?: () => void;
}

export const AiRelayShelfSelectStep: React.FC<AiRelayShelfSelectStepProps> = ({
  cabinets,
  cabinetShelves,
  cabinetSyncId,
  shelfNumber,
  onSelectCabinet,
  onSelectShelf,
  onProceedToMeasure,
  onSkipToCapture,
  onOpenQuickMeasure,
  onOpenShelfAudit,
}) => {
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

  const roofDoc = selectedCabinet
    ? shelvesMap.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, roofShelfNumber)) || null
    : null;
  const roofMeasured = Boolean(roofDoc?.measured_at);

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
            <select
              id="relay-step1-cabinet-select"
              value={selectedCabinet?.sync_id || ""}
              onChange={(e) => onSelectCabinet(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-sm font-bold text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
            >
              {cabinets.map((cab) => (
                <option key={cab.sync_id} value={cab.sync_id}>
                  ארון {cab.code}{cab.main_subject ? ` — ${cab.main_subject}` : ""}
                </option>
              ))}
            </select>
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
                    : roofMeasured
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                    : "border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950/30 dark:text-purple-200"
                }`}
              >
                {roofMeasured && <Check className="h-3.5 w-3.5 shrink-0" />}
                <span>גג הארון ({roofShelfNumber})</span>
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: shelvesCount }, (_, idx) => idx + 1).map((num) => {
                const docForSlot = selectedCabinet
                  ? shelvesMap.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, num))
                  : undefined;
                const measured = Boolean(docForSlot?.measured_at);
                const selected = shelfNumber === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => onSelectShelf(num)}
                    className={`relative min-h-[48px] rounded-xl border tabular-nums transition-colors flex flex-col items-center justify-center active:scale-95 ${
                      selected
                        ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white font-bold shadow-xs"
                        : measured
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 font-semibold"
                        : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] font-medium"
                    }`}
                  >
                    <span className="text-base leading-none">{num}</span>
                    {measured && (
                      <span
                        className={`mt-1 inline-flex items-center gap-0.5 text-[10px] font-bold leading-none ${
                          selected ? "text-white/95" : "text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Shelf Status Summary */}
          {selectedCabinet && (
            <div className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--otzar-text)]">
                נבחר: ארון {selectedCabinet.code} · {formatRelayShelfLabel(shelfNumber, selectedCabinet.shelves_count)}
              </span>
              {selectedMeasuredTotal != null ? (
                <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  <Check className="h-3.5 w-3.5" />
                  נמדד ({selectedMeasuredTotal} ס״מ)
                </span>
              ) : (
                <span className="font-semibold text-[var(--otzar-text-muted)]">טרם נמדד</span>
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
