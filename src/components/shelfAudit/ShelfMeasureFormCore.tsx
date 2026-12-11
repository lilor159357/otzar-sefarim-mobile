import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Mic, RotateCcw } from "lucide-react";
import type { CabinetDoc, LibraryMetaDoc, UnifiedShelfDoc } from "../../types.ts";
import { listenHebrewNumberOnce } from "../../lib/speechRecognition.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import {
  getEffectiveShelfWidthCm,
  parseSideWallMode,
} from "../../../shared/torah/cabinetCapacity.ts";
import {
  buildCabinetShelfSyncId,
  computeStandingCmFromFreeCm,
  extractShelfQuickFormValues,
  type ShelfType,
} from "../../../shared/torah/shelfModel.ts";

export interface ShelfMeasureFormCoreProps {
  cabinet: CabinetDoc | null;
  shelfNumber: number;
  cabinetShelves: UnifiedShelfDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  active?: boolean;
  primaryButtonLabel: string;
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
  footerMode?: "sticky-sheet" | "inline-step";
  externalFeedback?: { kind: "ok" | "err"; text: string } | null;
  onClearExternalFeedback?: () => void;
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
  staleAdditionsCount?: number;
  onMarkFull?: () => Promise<UnifiedShelfDoc | void>;
  onSaved?: (info: {
    cabinet: CabinetDoc;
    shelfNumber: number;
    shelfType: ShelfType;
    standingCm: number;
    lyingCm: number;
    totalCm: number;
    measuredAt: string;
  }) => void;
  onResetDone?: (msg: string) => void;
}

export const ShelfMeasureFormCore: React.FC<ShelfMeasureFormCoreProps> = ({
  cabinet,
  shelfNumber,
  cabinetShelves,
  meta,
  connected,
  active = true,
  primaryButtonLabel,
  secondaryAction,
  footerMode = "inline-step",
  externalFeedback,
  onClearExternalFeedback,
  onSaveShelf,
  staleAdditionsCount = 0,
  onMarkFull,
  onResetShelf,
  onSaved,
  onResetDone,
}) => {
  const { t } = useStrings();

  const [shelfType, setShelfType] = useState<ShelfType>("standard");
  const [widthCmText, setWidthCmText] = useState<string>("116");
  const [freeCmText, setFreeCmText] = useState<string>("");
  const [standingCmText, setStandingCmText] = useState<string>("");
  const [lyingCmText, setLyingCmText] = useState<string>("0");
  const [saving, setSaving] = useState<boolean>(false);
  const [markingFull, setMarkingFull] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [listeningField, setListeningField] = useState<"width" | "free" | "standing" | "lying" | null>(null);
  const [localFeedback, setLocalFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const shelvesMapByCabAndNum = useMemo(() => {
    const map = new Map<string, UnifiedShelfDoc>();
    for (const s of cabinetShelves) {
      map.set(buildCabinetShelfSyncId(s.cabinet_sync_id, s.shelf_number), s);
    }
    return map;
  }, [cabinetShelves]);

  const activeDefaultWidthCm = useMemo(() => {
    if (!cabinet) return 116;
    const eff = getEffectiveShelfWidthCm(
      {
        width_cm: cabinet.width_cm,
        height_cm: cabinet.height_cm,
        shelves_count: cabinet.shelves_count,
        wall_thickness_cm: cabinet.wall_thickness_cm,
        shelf_thickness_cm: cabinet.shelf_thickness_cm,
        internal_dividers: cabinet.internal_dividers,
        left_wall_mode: parseSideWallMode(cabinet.left_wall_mode),
        right_wall_mode: parseSideWallMode(cabinet.right_wall_mode),
        shelf_widths_json: cabinet.shelf_widths_json,
      },
      shelfNumber,
      {
        default_wall_thickness_cm: meta.default_wall_thickness_cm ?? 2,
        default_shelf_thickness_cm: meta.default_shelf_thickness_cm ?? 2,
        default_cabinet_height_cm: meta.default_cabinet_height_cm ?? null,
      }
    );
    return eff.widthCm;
  }, [cabinet, shelfNumber, meta]);

  const currentSavedDoc = useMemo(() => {
    if (!cabinet) return null;
    return shelvesMapByCabAndNum.get(buildCabinetShelfSyncId(cabinet.sync_id, shelfNumber)) || null;
  }, [cabinet, shelfNumber, shelvesMapByCabAndNum]);

  useEffect(() => {
    if (!active || !cabinet) return;
    const isRoofSlot = shelfNumber > (cabinet.shelves_count || 5);
    const values = extractShelfQuickFormValues(currentSavedDoc, activeDefaultWidthCm, { isRoofSlot });
    setShelfType(values.shelfType);
    setWidthCmText(values.widthCmText);
    setFreeCmText(values.freeCmText);
    setStandingCmText(values.standingCmText);
    setLyingCmText(values.lyingCmText);
    setLocalFeedback(null);
  }, [active, cabinet, shelfNumber, currentSavedDoc, activeDefaultWidthCm]);

  const parsedWidthCm = Number(widthCmText) > 0 ? Number(widthCmText) : activeDefaultWidthCm;
  const parsedLyingCm = lyingCmText.trim() === "" ? 0 : Math.max(0, Number(lyingCmText) || 0);
  const previewStandingCm =
    shelfType === "standard"
      ? freeCmText.trim() !== "" && Number.isFinite(Number(freeCmText))
        ? computeStandingCmFromFreeCm(parsedWidthCm, Number(freeCmText))
        : 0
      : standingCmText.trim() !== "" && Number.isFinite(Number(standingCmText))
      ? Math.max(0, Math.round(Number(standingCmText) * 10) / 10)
      : 0;
  const previewTotalCm = Math.round((previewStandingCm + parsedLyingCm) * 10) / 10;
  const isAlreadyMeasured = Boolean(currentSavedDoc?.measured_at);

  const handleVoiceFill = async (
    field: "width" | "free" | "standing" | "lying",
    prompt: string,
    setter: (v: string) => void
  ) => {
    if (listeningField) return;
    setListeningField(field);
    setLocalFeedback(null);
    onClearExternalFeedback?.();
    try {
      const outcome = await listenHebrewNumberOnce(prompt);
      if (!outcome.ok) {
        if (outcome.reason !== "cancelled") {
          setLocalFeedback({ kind: "err", text: outcome.message });
        }
        return;
      }
      if (outcome.parsedNumber != null && Number.isFinite(outcome.parsedNumber)) {
        setter(String(Math.round(outcome.parsedNumber * 10) / 10));
      } else {
        setLocalFeedback({ kind: "err", text: `נקלט: "${outcome.transcript}" — לא זוהה מספר ברור.` });
      }
    } finally {
      setListeningField(null);
    }
  };

  const handleSave = async () => {
    if (!cabinet) {
      setLocalFeedback({ kind: "err", text: "יש לבחור ארון מהרשימה" });
      return;
    }
    if (!connected) {
      setLocalFeedback({ kind: "err", text: "אין חיבור פעיל לענן — בדוק חיבור לפני שמירה" });
      return;
    }
    const w = Number(widthCmText);
    if (!Number.isFinite(w) || w <= 0) {
      setLocalFeedback({ kind: "err", text: "נא להזין רוחב מדף תקין גדול מ-0" });
      return;
    }
    const lying = lyingCmText.trim() === "" ? 0 : Number(lyingCmText);
    if (!Number.isFinite(lying) || lying < 0) {
      setLocalFeedback({ kind: "err", text: "עובי שוכבים חייב להיות 0 ומעלה" });
      return;
    }

    let freeCm: number | null = null;
    let directStandingCm: number | null = null;
    if (shelfType === "standard") {
      if (freeCmText.trim() === "") {
        setLocalFeedback({ kind: "err", text: "הזן שטח פנוי בס״מ (או לחץ על \"מדף מלא (0)\")" });
        return;
      }
      const f = Number(freeCmText);
      if (!Number.isFinite(f) || f < 0) {
        setLocalFeedback({ kind: "err", text: "שטח פנוי חייב להיות 0 ומעלה" });
        return;
      }
      freeCm = f;
    } else {
      const st = standingCmText.trim() === "" ? 0 : Number(standingCmText);
      if (!Number.isFinite(st) || st < 0) {
        setLocalFeedback({ kind: "err", text: "אורך הספרים בגג חייב להיות 0 ומעלה" });
        return;
      }
      directStandingCm = st;
    }

    setSaving(true);
    setLocalFeedback(null);
    onClearExternalFeedback?.();
    try {
      const savedDoc = await onSaveShelf({
        cabinetSyncId: cabinet.sync_id,
        cabinetCode: cabinet.code,
        shelfNumber,
        shelfType,
        widthCm: w,
        freeCm,
        directStandingCm,
        lyingCm: lying,
      });

      onSaved?.({
        cabinet,
        shelfNumber,
        shelfType,
        standingCm: savedDoc?.standing_cm ?? previewStandingCm,
        lyingCm: savedDoc?.lying_cm ?? parsedLyingCm,
        totalCm: Math.round(((savedDoc?.standing_cm ?? previewStandingCm) + (savedDoc?.lying_cm ?? parsedLyingCm)) * 10) / 10,
        measuredAt: String(savedDoc?.measured_at || savedDoc?.updated_at || new Date().toISOString()),
      });
    } catch (err: unknown) {
      setLocalFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "שמירת מדידת המדף נכשלה",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!cabinet || !connected) return;
    setResetting(true);
    setLocalFeedback(null);
    onClearExternalFeedback?.();
    try {
      await onResetShelf({
        cabinetSyncId: cabinet.sync_id,
        cabinetCode: cabinet.code,
        shelfNumber,
        widthCm: parsedWidthCm,
        shelfType,
      });
      setFreeCmText("");
      setStandingCmText("");
      setLyingCmText("0");
      const msg = t("mobile.quickMeasureResetToast", { shelf: shelfNumber, cabinet: cabinet.code });
      setLocalFeedback({ kind: "ok", text: msg });
      onResetDone?.(msg);
    } catch (err: unknown) {
      setLocalFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "איפוס המדידה נכשל",
      });
    } finally {
      setResetting(false);
    }
  };

  const handleOneClickMarkFull = async () => {
    if (!cabinet || !connected || !onMarkFull) return;
    setMarkingFull(true);
    setLocalFeedback(null);
    onClearExternalFeedback?.();
    try {
      const updated = await onMarkFull();
      const preservedLying = updated ? Number(updated.lying_cm) || 0 : currentSavedDoc ? Number(currentSavedDoc.lying_cm) || 0 : 0;
      const totalWidth = updated ? Number(updated.width_cm) || parsedWidthCm : parsedWidthCm;
      setShelfType("standard");
      setFreeCmText("0");
      setLyingCmText(String(preservedLying));
      onSaved?.({
        cabinet,
        shelfNumber,
        shelfType: "standard",
        standingCm: updated ? Number(updated.standing_cm) || totalWidth : totalWidth,
        lyingCm: preservedLying,
        totalCm: Math.round((totalWidth + preservedLying) * 10) / 10,
        measuredAt: String(updated?.measured_at || updated?.updated_at || new Date().toISOString()),
      });
    } catch (err: unknown) {
      setLocalFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "סימון מדף כמלא נכשל",
      });
    } finally {
      setMarkingFull(false);
    }
  };

  const activeFeedback = localFeedback || externalFeedback || null;

  return (
    <>
      {staleAdditionsCount > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100 space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5">
              <p className="font-bold">מדף זה לבדיקה חוזרת</p>
              <p className="text-[11px] leading-relaxed">
                {staleAdditionsCount === 1
                  ? "נוסף ספר 1 למדף זה לאחר המדידה האחרונה."
                  : `נוספו ${staleAdditionsCount} ספרים למדף זה לאחר המדידה האחרונה.`}
              </p>
            </div>
          </div>
          {onMarkFull && (
            <button
              type="button"
              disabled={markingFull || saving || !connected || !cabinet}
              onClick={() => void handleOneClickMarkFull()}
              className="w-full min-h-[40px] rounded-xl border border-emerald-400 bg-emerald-600 px-3 text-xs font-bold text-white shadow-xs active:scale-[0.99] disabled:opacity-50"
            >
              {markingFull ? "מסמן כמלא..." : "סמן כמלא (0 פנוי)"}
            </button>
          )}
        </div>
      )}
      {activeFeedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
            activeFeedback.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
              : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
          }`}
        >
          {activeFeedback.kind === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
          <span>{activeFeedback.text}</span>
        </div>
      )}

      {/* Type Toggle & Width */}
      <div className="rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--otzar-text-muted)]">סוג המדף</span>
          {isAlreadyMeasured && (
            <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
              מדף זה נמדד בעבר (מוצגים ערכים שמורים)
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setShelfType("standard")}
            className={`min-h-[44px] rounded-xl border text-xs font-bold ${
              shelfType === "standard"
                ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)]"
                : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"
            }`}
          >
            {t("mobile.quickMeasureShelfTypeStandard")}
          </button>
          <button
            type="button"
            onClick={() => setShelfType("overflow")}
            className={`min-h-[44px] rounded-xl border text-xs font-bold ${
              shelfType === "overflow"
                ? "border-purple-500 bg-purple-50 text-purple-800 dark:bg-purple-950/40 dark:text-purple-200"
                : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)]"
            }`}
          >
            {t("mobile.quickMeasureShelfTypeOverflow")}
          </button>
        </div>

        {/* Width cm + Mic */}
        <div>
          <label className="block text-xs font-bold text-[var(--otzar-text-muted)] mb-1">
            רוחב מדף (ס״מ)
          </label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              step="0.5"
              min={1}
              value={widthCmText}
              onChange={(e) => setWidthCmText(e.target.value)}
              className="flex-1 min-h-[46px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-base font-bold tabular-nums"
            />
            <button
              type="button"
              onClick={() =>
                void handleVoiceFill("width", "אמור רוחב מדף בסנטימטרים", setWidthCmText)
              }
              disabled={Boolean(listeningField)}
              aria-label="הזנה קולית רוחב מדף"
              className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border ${
                listeningField === "width"
                  ? "border-rose-500 bg-rose-50 text-rose-600 animate-pulse"
                  : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)]"
              }`}
            >
              <Mic className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Main Measure Input: Free Cm (standard) OR Direct Book Span (overflow) */}
        {shelfType === "standard" ? (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-xs font-bold text-[var(--otzar-text)]">
                {t("mobile.quickMeasureFreeRemainingLabel")}
              </label>
              <button
                type="button"
                onClick={() => setFreeCmText("0")}
                className="min-h-[34px] rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
              >
                מדף מלא (0)
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                inputMode="decimal"
                step="0.5"
                min={0}
                placeholder="לדוגמה: 18 או 0 למלא"
                value={freeCmText}
                onChange={(e) => setFreeCmText(e.target.value)}
                className="flex-1 min-h-[48px] rounded-xl border-2 border-[var(--otzar-accent)]/60 bg-[var(--otzar-bg)] px-3 text-lg font-bold tabular-nums"
              />
              <button
                type="button"
                onClick={() =>
                  void handleVoiceFill("free", "אמור שטח פנוי נותר בסנטימטרים", setFreeCmText)
                }
                disabled={Boolean(listeningField)}
                aria-label="הזנה קולית שטח פנוי"
                className={`flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-xl border ${
                  listeningField === "free"
                    ? "border-rose-500 bg-rose-50 text-rose-600 animate-pulse"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)]"
                }`}
              >
                <Mic className="h-5 w-5" />
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-xs font-bold text-[var(--otzar-text)]">
                {t("mobile.quickMeasureOverflowLengthLabel")}
              </label>
              <button
                type="button"
                onClick={() => setStandingCmText("0")}
                className="min-h-[34px] rounded-lg border border-purple-300 bg-purple-50 px-2.5 py-1 text-[11px] font-bold text-purple-800 dark:border-purple-800 dark:bg-purple-950/30 dark:text-purple-200"
              >
                0 (גג שכבר נמדד)
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                inputMode="decimal"
                step="0.5"
                min={0}
                placeholder="הזן אורך ספרים (אפשר 0)"
                value={standingCmText}
                onChange={(e) => setStandingCmText(e.target.value)}
                className="flex-1 min-h-[48px] rounded-xl border-2 border-purple-500/60 bg-[var(--otzar-bg)] px-3 text-lg font-bold tabular-nums"
              />
              <button
                type="button"
                onClick={() =>
                  void handleVoiceFill("standing", "אמור אורך ספרים בסנטימטרים", setStandingCmText)
                }
                disabled={Boolean(listeningField)}
                aria-label="הזנה קולית אורך ספרים"
                className={`flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-xl border ${
                  listeningField === "standing"
                    ? "border-rose-500 bg-rose-50 text-rose-600 animate-pulse"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)]"
                }`}
              >
                <Mic className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}

        {/* Lying thickness */}
        <div>
          <label className="block text-xs font-bold text-[var(--otzar-text-muted)] mb-1">
            {t("mobile.quickMeasureLyingThicknessLabel")}
          </label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              step="0.5"
              min={0}
              value={lyingCmText}
              onChange={(e) => setLyingCmText(e.target.value)}
              className="flex-1 min-h-[46px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-base font-bold tabular-nums"
            />
            <button
              type="button"
              onClick={() =>
                void handleVoiceFill("lying", "אמור עובי ספרים שוכבים בסנטימטרים", setLyingCmText)
              }
              disabled={Boolean(listeningField)}
              aria-label="הזנה קולית שוכבים"
              className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl border ${
                listeningField === "lying"
                  ? "border-rose-500 bg-rose-50 text-rose-600 animate-pulse"
                  : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-accent)]"
              }`}
            >
              <Mic className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Live Calculated Preview */}
        <div className="rounded-xl bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] p-3 text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span className="text-[var(--otzar-text-muted)]">תפוסה שתירשם:</span>
          <strong className="text-sm text-[var(--otzar-accent)]">
            {previewStandingCm} עומד + {parsedLyingCm} שוכב = {previewTotalCm} ס״מ
          </strong>
        </div>

        {isAlreadyMeasured && (
          <button
            type="button"
            disabled={resetting || !connected}
            onClick={() => void handleReset()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200 text-xs font-bold disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            <span>{resetting ? "מאפס..." : t("mobile.quickMeasureResetBtn")}</span>
          </button>
        )}
      </div>

      {/* Actions */}
      {footerMode === "sticky-sheet" ? (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-4 py-3">
          <button
            type="button"
            disabled={saving || !connected || !cabinet}
            onClick={() => void handleSave()}
            className="w-full min-h-[52px] rounded-2xl bg-[var(--otzar-accent)] text-white text-base font-bold shadow-md active:scale-[0.99] disabled:opacity-50"
          >
            {saving ? "שומר..." : primaryButtonLabel}
          </button>
        </div>
      ) : (
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={saving || !connected || !cabinet}
            onClick={() => void handleSave()}
            className="w-full min-h-[50px] rounded-2xl bg-[var(--otzar-accent)] text-white text-base font-bold shadow-md active:scale-[0.99] disabled:opacity-50"
          >
            {saving ? "שומר..." : primaryButtonLabel}
          </button>
          {secondaryAction && (
            <button
              type="button"
              disabled={saving}
              onClick={secondaryAction.onClick}
              className="w-full min-h-[44px] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-sm font-semibold text-[var(--otzar-text)] active:scale-[0.99] disabled:opacity-50"
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </>
  );
};
