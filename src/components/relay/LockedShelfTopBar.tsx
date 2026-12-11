import React, { useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Lock, MapPin, Ruler } from "lucide-react";
import type { CabinetDoc, UnifiedShelfDoc } from "../../types.ts";
import { buildCabinetShelfSyncId } from "../../../shared/torah/shelfModel.ts";
import { formatRelayShelfLabel } from "./relaySessionStorage.ts";

interface LockedShelfTopBarProps {
  cabinet: CabinetDoc;
  shelfNumber: number;
  cabinetShelves: UnifiedShelfDoc[];
  unsentPhotoCount: number;
  staleAdditionsCount?: number;
  connected?: boolean;
  onMarkShelfFull?: () => Promise<void>;
  onEditMeasure: () => void;
  onClearUnsentPhotos: () => void;
  onFinishOrChangeShelf: () => void;
  onNextShelf: () => void;
}

export const LockedShelfTopBar: React.FC<LockedShelfTopBarProps> = ({
  cabinet,
  shelfNumber,
  cabinetShelves,
  unsentPhotoCount,
  staleAdditionsCount = 0,
  connected = true,
  onMarkShelfFull,
  onEditMeasure,
  onClearUnsentPhotos,
  onFinishOrChangeShelf,
  onNextShelf,
}) => {
  const [pendingAction, setPendingAction] = useState<"change-shelf" | "next-shelf" | null>(null);
  const [markingFull, setMarkingFull] = useState(false);

  const shelfLabel = formatRelayShelfLabel(shelfNumber, cabinet.shelves_count);
  const shelfDoc = React.useMemo(() => {
    const targetId = buildCabinetShelfSyncId(cabinet.sync_id, shelfNumber);
    return cabinetShelves.find((s) => s.sync_id === targetId || (s.cabinet_sync_id === cabinet.sync_id && s.shelf_number === shelfNumber)) || null;
  }, [cabinet.sync_id, shelfNumber, cabinetShelves]);

  const measuredTotalCm = shelfDoc?.measured_at
    ? Math.round(((Number(shelfDoc.standing_cm) || 0) + (Number(shelfDoc.lying_cm) || 0)) * 10) / 10
    : null;

  const handleActionClick = (action: "change-shelf" | "next-shelf") => {
    if (unsentPhotoCount > 0) {
      setPendingAction(action);
      return;
    }
    if (action === "change-shelf") {
      onFinishOrChangeShelf();
    } else {
      onNextShelf();
    }
  };

  const confirmDiscardAndProceed = () => {
    const action = pendingAction;
    setPendingAction(null);
    onClearUnsentPhotos();
    if (action === "change-shelf") {
      onFinishOrChangeShelf();
    } else if (action === "next-shelf") {
      onNextShelf();
    }
  };

  return (
    <>
      <div className="rounded-2xl border border-[var(--otzar-accent)]/40 bg-[var(--otzar-surface)] px-3 py-2.5 shadow-xs space-y-2">
        {/* Row 1: Locked Location + Clickable Measurement Status Badge */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin className="h-4 w-4 shrink-0 text-[var(--otzar-accent)]" />
            <span className="truncate text-sm font-bold text-[var(--otzar-text)]">
              ארון {cabinet.code} · {shelfLabel}
            </span>
            <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--otzar-accent)]" aria-label="מדף נעול" />
          </div>

          <button
            type="button"
            onClick={onEditMeasure}
            title="לחץ לעדכון או תיקון מדידת המדף"
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold active:scale-95 ${
              measuredTotalCm != null
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200"
                : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-200"
            }`}
          >
            {measuredTotalCm != null ? (
              <>
                <Check className="h-3 w-3" />
                <span className="tabular-nums">נמדד {measuredTotalCm} ס״מ · ערוך</span>
              </>
            ) : (
              <>
                <Ruler className="h-3 w-3" />
                <span>טרם נמדד · מדוד</span>
              </>
            )}
          </button>
        </div>

        {staleAdditionsCount > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {staleAdditionsCount === 1
                  ? "נוסף ספר 1 מאז המדידה"
                  : `נוספו ${staleAdditionsCount} ספרים מאז המדידה`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {onMarkShelfFull && (
                <button
                  type="button"
                  disabled={markingFull || !connected}
                  onClick={async () => {
                    setMarkingFull(true);
                    try {
                      await onMarkShelfFull();
                    } finally {
                      setMarkingFull(false);
                    }
                  }}
                  className="min-h-[30px] rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white disabled:opacity-50"
                >
                  {markingFull ? "שומר..." : "סמן כמלא (0 פנוי)"}
                </button>
              )}
              <button
                type="button"
                onClick={onEditMeasure}
                className="min-h-[30px] rounded-lg border border-amber-400 bg-white/80 px-2 text-[11px] font-bold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
              >
                מדוד מחדש
              </button>
            </div>
          </div>
        )}

        {/* Row 2: Focused Shelf Transitions */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleActionClick("change-shelf")}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2.5 text-xs font-bold text-[var(--otzar-text)] active:scale-[0.98]"
          >
            <span>סיימתי / החלף מדף</span>
          </button>
          <button
            type="button"
            onClick={() => handleActionClick("next-shelf")}
            className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[var(--otzar-accent-soft)] border border-[var(--otzar-accent)]/40 px-2.5 text-xs font-bold text-[var(--otzar-accent)] active:scale-[0.98]"
          >
            <span>מדף הבא</span>
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Unsent Photos Guard Modal */}
      {pendingAction !== null && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs p-3 sm:items-center"
        >
          <div className="w-full max-w-md rounded-3xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-4 shadow-xl space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[var(--otzar-text)]">
                  יש תמונות שעדיין לא נשלחו ({unsentPhotoCount})
                </h3>
                <p className="text-xs leading-relaxed text-[var(--otzar-text-muted)]">
                  כדי שלא תישלח תמונה מהמדף הקודם תחת מיקום המדף החדש, מעבר מדף ינקה את התמונות הממתינות.
                </p>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="w-full min-h-[48px] rounded-2xl bg-[var(--otzar-accent)] px-4 text-sm font-bold text-white active:scale-[0.99]"
              >
                הישאר ושלח תמונות
              </button>
              <button
                type="button"
                onClick={confirmDiscardAndProceed}
                className="w-full min-h-[44px] rounded-xl border border-rose-300 bg-rose-50 px-4 text-xs font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/35 dark:text-rose-200 active:scale-[0.99]"
              >
                נקה תמונות ועבור מדף
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
