import React, { useMemo, useState } from "react";
import { Check, CheckCheck, ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import {
  isBorrowedBookStatus,
  type Step2VerificationStatus,
} from "../../../shared/torah/shelfAuditOrder.ts";
import { useStrings } from "../../lib/stringsContext.tsx";

export interface Step2ChecklistBookItem {
  book_sync_id: string | null;
  barcode: string;
  temp_id?: string;
  title: string;
  sub_series: string;
  volume: string;
  publisher: string;
  author: string;
  original_status: string;
  verification_status: Step2VerificationStatus;
  seen_order: number | null;
  added_from_mobile: boolean;
  pending_catalog_creation?: boolean;
}

interface ShelfAuditStep2ChecklistProps {
  cabinetCode: string;
  shelfNumber: number;
  reportedWidthCm: number;
  items: Step2ChecklistBookItem[];
  formatVolumeLabel: (raw: string) => string;
  onChangeStatus: (
    target: { book_sync_id: string | null; barcode: string; temp_id?: string },
    nextStatus: Step2VerificationStatus
  ) => void;
  onMarkAllStanding: () => void;
  remainingPromptOpen: boolean;
  onCloseRemainingPrompt: () => void;
  onResolveRemainingAndContinue: (mode: "missing" | "standing") => void;
}

export const ShelfAuditStep2Checklist: React.FC<ShelfAuditStep2ChecklistProps> = ({
  cabinetCode,
  shelfNumber,
  reportedWidthCm,
  items,
  formatVolumeLabel,
  onChangeStatus,
  onMarkAllStanding,
  remainingPromptOpen,
  onCloseRemainingPrompt,
  onResolveRemainingAndContinue,
}) => {
  const { t } = useStrings();
  const [checkedCollapsed, setCheckedCollapsed] = useState(false);

  const { unverifiedItems, checkedItems, counts } = useMemo(() => {
    const unverified: Step2ChecklistBookItem[] = [];
    const checked: Step2ChecklistBookItem[] = [];
    let standing = 0;
    let lyingTop = 0;
    let missing = 0;
    for (const item of items) {
      if (item.verification_status === "unverified") {
        unverified.push(item);
      } else {
        checked.push(item);
        if (item.verification_status === "standing") standing++;
        else if (item.verification_status === "lying_top") lyingTop++;
        else missing++;
      }
    }
    return {
      unverifiedItems: unverified,
      checkedItems: checked,
      counts: { standing, lyingTop, missing },
    };
  }, [items]);

  const itemKey = (it: Step2ChecklistBookItem, idx: number) =>
    it.temp_id || it.book_sync_id || it.barcode || String(idx);

  return (
    <div className="space-y-3">
      {/* Top Progress & Quick Bulk Action */}
      <div className="rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-[var(--otzar-text)]">
            ארון {cabinetCode} · מדף {shelfNumber} · {reportedWidthCm} ס&quot;מ
          </div>
          <div className="rounded-lg bg-[var(--otzar-accent-soft)] px-2.5 py-1 font-extrabold tabular-nums text-[var(--otzar-accent)]">
            {t("mobile.shelfAuditCheckedProgress", {
              checked: checkedItems.length,
              total: items.length,
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2.5 tabular-nums font-semibold">
            <span className="text-[var(--otzar-text-muted)]">
              {t("mobile.shelfAuditStatusUnverified")}: {unverifiedItems.length}
            </span>
            <span className="text-emerald-700 dark:text-emerald-300">
              {t("mobile.shelfAuditStatusStanding")}: {counts.standing}
            </span>
            <span className="text-amber-700 dark:text-amber-300">
              {t("mobile.shelfAuditStatusLyingTop")}: {counts.lyingTop}
            </span>
            <span className="text-slate-600 dark:text-slate-400">
              {t("mobile.shelfAuditStatusMissing")}: {counts.missing}
            </span>
          </div>

          {unverifiedItems.length > 0 && (
            <button
              type="button"
              onClick={onMarkAllStanding}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-800 active:scale-95 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCheck className="h-3.5 w-3.5 shrink-0" />
              <span>{t("mobile.shelfAuditMarkAllStandingBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-6 text-center text-xs text-[var(--otzar-text-muted)]">
          אין ספרים רשומים כרגע על מדף {shelfNumber} בארון {cabinetCode}. ניתן להוסיף ספרים מהקטלוג או להמשיך לצילום.
        </div>
      ) : (
        <>
          {/* Unverified Books at Top */}
          {unverifiedItems.length === 0 ? (
            <div className="rounded-2xl border border-emerald-300/70 bg-emerald-50/70 px-4 py-3 text-center text-xs font-bold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
              כל הספרים במדף נבדקו — לחץ על &quot;{t("mobile.shelfAuditContinueToPhoto")}&quot; למעבר לצילום.
            </div>
          ) : (
            <div className="space-y-2">
              {unverifiedItems.map((item, idx) => {
                const target = { book_sync_id: item.book_sync_id, barcode: item.barcode, temp_id: item.temp_id };
                const borrowed = isBorrowedBookStatus(item.original_status);
                return (
                  <div
                    key={itemKey(item, idx)}
                    className="overflow-hidden rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] shadow-2xs"
                  >
                    {/* Main single-tap zone: marks book as Found · Standing */}
                    <button
                      type="button"
                      onClick={() => onChangeStatus(target, "standing")}
                      className="flex w-full items-start justify-between gap-2.5 p-3 text-right active:bg-emerald-50/70 dark:active:bg-emerald-950/30"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-sm font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                          {item.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                          {item.sub_series && (
                            <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                              {item.sub_series}
                            </span>
                          )}
                          {item.volume && (
                            <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                              {formatVolumeLabel(item.volume)}
                            </span>
                          )}
                          {item.barcode && (
                            <span
                              dir="ltr"
                              className="rounded-md bg-[var(--otzar-bg)] px-1.5 py-0.5 font-mono font-semibold text-[var(--otzar-text)]"
                            >
                              {item.barcode}
                            </span>
                          )}
                          {item.publisher && <span>· {item.publisher}</span>}
                          {borrowed && (
                            <span className="rounded-md border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                              {t("mobile.shelfAuditBorrowedTag")}
                            </span>
                          )}
                          {item.added_from_mobile && (
                            <span className="font-semibold text-[var(--otzar-accent)]">· נוסף בסריקה</span>
                          )}
                          {item.pending_catalog_creation && (
                            <span className="rounded-md bg-sky-100 px-1.5 py-0.5 font-bold text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
                              {t("mobile.shelfAuditUncatalogedTag")}
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-extrabold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200">
                        <Check className="h-3.5 w-3.5" />
                        <span>{t("mobile.shelfAuditStatusStanding")}</span>
                      </span>
                    </button>

                    {/* Clean secondary controls row */}
                    <div className="flex items-center justify-between gap-2 border-t border-[var(--otzar-border-muted)]/70 bg-[var(--otzar-bg)]/60 px-3 py-1.5 text-[11px]">
                      <span className="font-medium text-[var(--otzar-text-muted)]">
                        {t("mobile.shelfAuditStatusUnverified")}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onChangeStatus(target, "lying_top")}
                          className="min-h-[32px] rounded-lg border border-amber-300/80 bg-amber-50 px-2.5 font-bold text-amber-900 active:scale-95 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                        >
                          {t("mobile.shelfAuditStatusLyingTop")}
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeStatus(target, "missing")}
                          className="min-h-[32px] rounded-lg border border-slate-300 bg-slate-100 px-2.5 font-bold text-slate-700 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {t("mobile.shelfAuditStatusMissing")}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Checked Books Collapsible Section at Bottom */}
          {checkedItems.length > 0 && (
            <section className="rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]/70 overflow-hidden opacity-90">
              <button
                type="button"
                onClick={() => setCheckedCollapsed((v) => !v)}
                className="flex w-full items-center justify-between gap-2 bg-[var(--otzar-surface-alt)]/70 px-3.5 py-2.5 text-xs font-bold text-[var(--otzar-text)]"
              >
                <span>{t("mobile.shelfAuditCheckedSectionTitle", { count: checkedItems.length })}</span>
                {checkedCollapsed ? (
                  <ChevronDown className="h-4 w-4 text-[var(--otzar-text-muted)]" />
                ) : (
                  <ChevronUp className="h-4 w-4 text-[var(--otzar-text-muted)]" />
                )}
              </button>

              {!checkedCollapsed && (
                <div className="divide-y divide-[var(--otzar-border-muted)]/70">
                  {checkedItems.map((item, idx) => {
                    const target = { book_sync_id: item.book_sync_id, barcode: item.barcode, temp_id: item.temp_id };
                    const borrowed = isBorrowedBookStatus(item.original_status);
                    const badgeLabel =
                      item.verification_status === "standing"
                        ? t("mobile.shelfAuditFoundStandingLabel")
                        : item.verification_status === "lying_top"
                        ? t("mobile.shelfAuditStatusLyingTop")
                        : t("mobile.shelfAuditStatusMissing");
                    const badgeCls =
                      item.verification_status === "standing"
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                        : item.verification_status === "lying_top"
                        ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                        : "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";

                    return (
                      <div key={itemKey(item, idx)} className="space-y-2 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                              {item.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                              {item.sub_series && (
                                <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                                  {item.sub_series}
                                </span>
                              )}
                              {item.volume && (
                                <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                                  {formatVolumeLabel(item.volume)}
                                </span>
                              )}
                              {item.barcode && (
                                <span dir="ltr" className="font-mono font-semibold text-[var(--otzar-text)]">
                                  {item.barcode}
                                </span>
                              )}
                              {item.seen_order != null && (
                                <span dir="ltr" className="font-bold text-[var(--otzar-accent)]">
                                  #{item.seen_order}
                                </span>
                              )}
                              {item.added_from_mobile && (
                                <span className="font-semibold text-[var(--otzar-accent)]">· נוסף בסריקה</span>
                              )}
                              {item.pending_catalog_creation && (
                                <span className="rounded-md bg-sky-100 px-1.5 py-0.5 font-bold text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
                                  {t("mobile.shelfAuditUncatalogedTag")}
                                </span>
                              )}
                              {borrowed && (
                                <span className="rounded-md border border-amber-300/70 bg-amber-50/70 px-1.5 py-0.5 font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                  {t("mobile.shelfAuditBorrowedTag")}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-extrabold ${badgeCls}`}>
                            {badgeLabel}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1">
                            {item.verification_status !== "standing" && (
                              <button
                                type="button"
                                onClick={() => onChangeStatus(target, "standing")}
                                className="min-h-[30px] rounded-lg border border-emerald-300 bg-emerald-50 px-2 font-bold text-emerald-800 active:scale-95 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
                              >
                                {t("mobile.shelfAuditStatusStanding")}
                              </button>
                            )}
                            {item.verification_status !== "lying_top" && (
                              <button
                                type="button"
                                onClick={() => onChangeStatus(target, "lying_top")}
                                className="min-h-[30px] rounded-lg border border-amber-300 bg-amber-50 px-2 font-bold text-amber-800 active:scale-95 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                              >
                                {t("mobile.shelfAuditStatusLyingTop")}
                              </button>
                            )}
                            {item.verification_status !== "missing" && (
                              <button
                                type="button"
                                onClick={() => onChangeStatus(target, "missing")}
                                className="min-h-[30px] rounded-lg border border-slate-300 bg-slate-100 px-2 font-bold text-slate-700 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              >
                                {t("mobile.shelfAuditStatusMissing")}
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => onChangeStatus(target, "unverified")}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2 font-semibold text-[var(--otzar-text-muted)] active:scale-95"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{t("mobile.shelfAuditUnmarkBtn")}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Remaining Unverified Books Confirmation Sheet */}
      {remainingPromptOpen && unverifiedItems.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md space-y-3 rounded-t-3xl sm:rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4 shadow-xl"
          >
            <h3 className="text-base font-extrabold text-[var(--otzar-text)]">
              {t("mobile.shelfAuditRemainingTitle", { count: unverifiedItems.length })}
            </h3>
            <p className="text-xs text-[var(--otzar-text-muted)]">
              בחר כיצד לסמן את הספרים שנותרו ב&quot;{t("mobile.shelfAuditStatusUnverified")}&quot; לפני המעבר לצילום:
            </p>
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => onResolveRemainingAndContinue("missing")}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-3 text-sm font-extrabold text-slate-800 active:scale-98 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {t("mobile.shelfAuditMarkRemainingMissingBtn", { count: unverifiedItems.length })}
              </button>
              <button
                type="button"
                onClick={() => onResolveRemainingAndContinue("standing")}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[var(--otzar-accent)] px-3 text-sm font-extrabold text-white shadow-xs active:scale-98"
              >
                {t("mobile.shelfAuditMarkRemainingStandingBtn")}
              </button>
              <button
                type="button"
                onClick={onCloseRemainingPrompt}
                className="flex min-h-[42px] w-full items-center justify-center rounded-xl text-xs font-bold text-[var(--otzar-text-muted)]"
              >
                חזור לבדיקת המדף
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
