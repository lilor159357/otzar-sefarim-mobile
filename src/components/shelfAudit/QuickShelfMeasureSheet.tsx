import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Mic, RotateCcw, Ruler, X } from "lucide-react";
import type { CabinetDoc, LibraryMetaDoc, UnifiedShelfDoc } from "../../types.ts";
import { BACK_PRIORITY, useAndroidBackLayer } from "../../lib/androidBackButton.ts";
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

interface QuickShelfMeasureSheetProps {
  open: boolean;
  cabinets: CabinetDoc[];
  cabinetShelves: UnifiedShelfDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  onClose: () => void;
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
  meta,
  connected,
  onClose,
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
  const [shelfType, setShelfType] = useState<ShelfType>("standard");
  const [widthCmText, setWidthCmText] = useState<string>("116");
  const [freeCmText, setFreeCmText] = useState<string>("");
  const [standingCmText, setStandingCmText] = useState<string>("");
  const [lyingCmText, setLyingCmText] = useState<string>("0");
  const [saving, setSaving] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [listeningField, setListeningField] = useState<"width" | "free" | "standing" | "lying" | null>(null);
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

  const activeDefaultWidthCm = useMemo(() => {
    if (!selectedCabinet) return 116;
    const eff = getEffectiveShelfWidthCm(
      {
        width_cm: selectedCabinet.width_cm,
        height_cm: selectedCabinet.height_cm,
        shelves_count: selectedCabinet.shelves_count,
        wall_thickness_cm: selectedCabinet.wall_thickness_cm,
        shelf_thickness_cm: selectedCabinet.shelf_thickness_cm,
        internal_dividers: selectedCabinet.internal_dividers,
        left_wall_mode: parseSideWallMode(selectedCabinet.left_wall_mode),
        right_wall_mode: parseSideWallMode(selectedCabinet.right_wall_mode),
        shelf_widths_json: selectedCabinet.shelf_widths_json,
      },
      shelfNumber,
      {
        default_wall_thickness_cm: meta.default_wall_thickness_cm ?? 2,
        default_shelf_thickness_cm: meta.default_shelf_thickness_cm ?? 2,
        default_cabinet_height_cm: meta.default_cabinet_height_cm ?? null,
      }
    );
    return eff.widthCm;
  }, [selectedCabinet, shelfNumber, meta]);

  const currentSavedDoc = useMemo(() => {
    if (!selectedCabinet) return null;
    return shelvesMapByCabAndNum.get(buildCabinetShelfSyncId(selectedCabinet.sync_id, shelfNumber)) || null;
  }, [selectedCabinet, shelfNumber, shelvesMapByCabAndNum]);

  useEffect(() => {
    if (!open || !selectedCabinet) return;
    const isRoofSlot = shelfNumber > (selectedCabinet.shelves_count || 5);
    const values = extractShelfQuickFormValues(currentSavedDoc, activeDefaultWidthCm, { isRoofSlot });
    setShelfType(values.shelfType);
    setWidthCmText(values.widthCmText);
    setFreeCmText(values.freeCmText);
    setStandingCmText(values.standingCmText);
    setLyingCmText(values.lyingCmText);
  }, [open, selectedCabinet, shelfNumber, currentSavedDoc, activeDefaultWidthCm]);

  if (!open) return null;

  const shelvesCount = Math.max(1, Number(selectedCabinet?.shelves_count) || 5);
  const roofShelfNumber = shelvesCount + 1;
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

  const handleCabinetChange = (nextSyncId: string) => {
    setCabinetSyncId(nextSyncId);
    setShelfNumber(1);
    setFeedback(null);
    try {
      localStorage.setItem(LAST_CAB_KEY, nextSyncId);
    } catch {}
  };

  const handleVoiceFill = async (
    field: "width" | "free" | "standing" | "lying",
    prompt: string,
    setter: (v: string) => void
  ) => {
    if (listeningField) return;
    setListeningField(field);
    setFeedback(null);
    try {
      const outcome = await listenHebrewNumberOnce(prompt);
      if (!outcome.ok) {
        if (outcome.reason !== "cancelled") {
          setFeedback({ kind: "err", text: outcome.message });
        }
        return;
      }
      if (outcome.parsedNumber != null && Number.isFinite(outcome.parsedNumber)) {
        setter(String(Math.round(outcome.parsedNumber * 10) / 10));
      } else {
        setFeedback({ kind: "err", text: `נקלט: "${outcome.transcript}" — לא זוהה מספר ברור.` });
      }
    } finally {
      setListeningField(null);
    }
  };

  const handleSaveAndAdvance = async () => {
    if (!selectedCabinet) {
      setFeedback({ kind: "err", text: "יש לבחור ארון מהרשימה" });
      return;
    }
    if (!connected) {
      setFeedback({ kind: "err", text: "אין חיבור פעיל לענן — בדוק חיבור לפני שמירה" });
      return;
    }
    const w = Number(widthCmText);
    if (!Number.isFinite(w) || w <= 0) {
      setFeedback({ kind: "err", text: "נא להזין רוחב מדף תקין גדול מ-0" });
      return;
    }
    const lying = lyingCmText.trim() === "" ? 0 : Number(lyingCmText);
    if (!Number.isFinite(lying) || lying < 0) {
      setFeedback({ kind: "err", text: "עובי שוכבים חייב להיות 0 ומעלה" });
      return;
    }

    let freeCm: number | null = null;
    let directStandingCm: number | null = null;
    if (shelfType === "standard") {
      if (freeCmText.trim() === "") {
        setFeedback({ kind: "err", text: "הזן שטח פנוי בס״מ (או לחץ על 'מדף מלא (0)')" });
        return;
      }
      const f = Number(freeCmText);
      if (!Number.isFinite(f) || f < 0) {
        setFeedback({ kind: "err", text: "שטח פנוי חייב להיות 0 ומעלה" });
        return;
      }
      freeCm = f;
    } else {
      const st = standingCmText.trim() === "" ? 0 : Number(standingCmText);
      if (!Number.isFinite(st) || st < 0) {
        setFeedback({ kind: "err", text: "אורך הספרים בגג חייב להיות 0 ומעלה" });
        return;
      }
      directStandingCm = st;
    }

    setSaving(true);
    setFeedback(null);
    try {
      await onSaveShelf({
        cabinetSyncId: selectedCabinet.sync_id,
        cabinetCode: selectedCabinet.code,
        shelfNumber,
        shelfType,
        widthCm: w,
        freeCm,
        directStandingCm,
        lyingCm: lying,
      });

      if (shelfNumber < shelvesCount) {
        const nextShelf = shelfNumber + 1;
        setShelfNumber(nextShelf);
        setFeedback({
          kind: "ok",
          text: `מדף ${shelfNumber} נשמר (${previewTotalCm} ס״מ) · עובר למדף ${nextShelf}`,
        });
      } else {
        setFeedback({
          kind: "ok",
          text:
            shelfNumber === roofShelfNumber
              ? `גג הארון (${selectedCabinet.code}) נשמר בהצלחה`
              : `מדף ${shelfNumber} נשמר — זהו המדף האחרון בארון ${selectedCabinet.code}`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "שמירת מדידת המדף נכשלה",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!selectedCabinet || !connected) return;
    setResetting(true);
    setFeedback(null);
    try {
      await onResetShelf({
        cabinetSyncId: selectedCabinet.sync_id,
        cabinetCode: selectedCabinet.code,
        shelfNumber,
        widthCm: parsedWidthCm,
        shelfType,
      });
      setFreeCmText("");
      setStandingCmText("");
      setLyingCmText("0");
      setFeedback({ kind: "ok", text: t("mobile.quickMeasureResetToast", { shelf: shelfNumber, cabinet: selectedCabinet.code }) });
    } catch (err: unknown) {
      setFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "איפוס המדידה נכשל",
      });
    } finally {
      setResetting(false);
    }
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

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
              feedback.kind === "ok"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            }`}
          >
            {feedback.kind === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
            <span>{feedback.text}</span>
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
                  setShelfType("overflow");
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
                        : measured
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 font-semibold"
                        : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)]"
                    }`}
                  >
                    <span className="text-sm">{num}</span>
                    {measured && !selected && (
                      <span className="text-[9px] font-bold leading-none mt-0.5">מדוד</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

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
              className={`min-h-[42px] rounded-xl border text-xs font-bold ${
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
              className={`min-h-[42px] rounded-xl border text-xs font-bold ${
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
                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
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
                  className="rounded-lg border border-purple-300 bg-purple-50 px-2.5 py-1 text-[11px] font-bold text-purple-800 dark:border-purple-800 dark:bg-purple-950/30 dark:text-purple-200"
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
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200 text-xs font-bold disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              <span>{resetting ? "מאפס..." : t("mobile.quickMeasureResetBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Sticky Thumb-Zone Save CTA */}
      <div className="border-t border-[var(--otzar-border)] bg-[var(--otzar-surface)] px-4 py-3">
        <button
          type="button"
          disabled={saving || !connected || !selectedCabinet}
          onClick={() => void handleSaveAndAdvance()}
          className="w-full min-h-[52px] rounded-2xl bg-[var(--otzar-accent)] text-white text-base font-bold shadow-md active:scale-[0.99] disabled:opacity-50"
        >
          {saving ? "שומר..." : t("mobile.quickMeasureSaveNextBtn")}
        </button>
      </div>
    </div>
  );
};
