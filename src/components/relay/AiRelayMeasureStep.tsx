import React from "react";
import { ArrowRight, Ruler } from "lucide-react";
import type { CabinetDoc, LibraryMetaDoc, UnifiedShelfDoc } from "../../types.ts";
import type { ShelfType } from "../../../shared/torah/shelfModel.ts";
import { ShelfMeasureFormCore } from "../shelfAudit/ShelfMeasureFormCore.tsx";
import { formatRelayShelfLabel } from "./relaySessionStorage.ts";

interface AiRelayMeasureStepProps {
  cabinet: CabinetDoc | null;
  shelfNumber: number;
  cabinetShelves: UnifiedShelfDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  editFromCapture: boolean;
  onChangeShelf: () => void;
  onSkipToCapture: () => void;
  onSavedAndContinue: (info: {
    cabinet: CabinetDoc;
    shelfNumber: number;
    shelfType: ShelfType;
    totalCm: number;
    measuredAt: string;
  }) => void;
  staleAdditionsCount?: number;
  onMarkShelfFull?: () => Promise<UnifiedShelfDoc | void>;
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

export const AiRelayMeasureStep: React.FC<AiRelayMeasureStepProps> = ({
  cabinet,
  shelfNumber,
  cabinetShelves,
  meta,
  connected,
  editFromCapture,
  onChangeShelf,
  onSkipToCapture,
  onSavedAndContinue,
  staleAdditionsCount = 0,
  onMarkShelfFull,
  onSaveShelf,
  onResetShelf,
}) => {
  const shelfLabel = formatRelayShelfLabel(shelfNumber, cabinet?.shelves_count);

  return (
    <div className="space-y-3">
      {/* Compact Header with Location + Step Progress */}
      <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Ruler className="h-4 w-4 shrink-0 text-[var(--otzar-accent)]" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[var(--otzar-text)]">
              שלב 2 מתוך 3 · מדידת מדף
            </p>
            <p className="truncate text-[11px] font-semibold text-[var(--otzar-accent)]">
              {cabinet ? `ארון ${cabinet.code} · ${shelfLabel}` : "לא נבחר ארון"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onChangeShelf}
          className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2.5 text-xs font-semibold text-[var(--otzar-text)] active:scale-95"
        >
          <ArrowRight className="h-3.5 w-3.5" />
          <span>החלף מדף</span>
        </button>
      </div>

      {!connected && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          אין חיבור פעיל לענן — ניתן לדלג לצילום או להתחבר מחדש לפני שמירת מדידה.
        </div>
      )}

      <ShelfMeasureFormCore
        cabinet={cabinet}
        shelfNumber={shelfNumber}
        cabinetShelves={cabinetShelves}
        meta={meta}
        connected={connected}
        active={true}
        footerMode="inline-step"
        primaryButtonLabel="שמור והמשך לצילום ←"
        secondaryAction={{
          label: editFromCapture ? "חזור לצילום ←" : "דלג לצילום ←",
          onClick: onSkipToCapture,
        }}
        staleAdditionsCount={staleAdditionsCount}
        onMarkFull={onMarkShelfFull}
        onSaveShelf={onSaveShelf}
        onResetShelf={onResetShelf}
        onSaved={(info) =>
          onSavedAndContinue({
            cabinet: info.cabinet,
            shelfNumber: info.shelfNumber,
            shelfType: info.shelfType,
            totalCm: info.totalCm,
            measuredAt: info.measuredAt,
          })
        }
      />
    </div>
  );
};
