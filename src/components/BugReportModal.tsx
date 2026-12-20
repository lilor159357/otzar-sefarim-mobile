import React, { useEffect, useRef, useState } from "react";
import {
  Bug,
  Check,
  Copy,
  ExternalLink,
  ImagePlus,
  Lightbulb,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { BACK_PRIORITY, useAndroidBackLayer } from "../lib/androidBackButton.ts";
import {
  formatReportContextText,
  formatReportFixPrompt,
  type BugReportListItem,
  type BugReportType,
} from "../../shared/torah/bugReportUtils.ts";
import { getBugContextSnapshot } from "../lib/bugReportContext.ts";
import {
  compressImageToJpegDataUrl,
  extractImageFileFromPasteEvent,
} from "../lib/imagePasteCompress.ts";
import {
  enqueueMobileBugReport,
  loadMobileBugOutbox,
} from "../lib/mobileBugReportQueue.ts";

interface BugReportModalProps {
  open: boolean;
  onClose: () => void;
  onSubmittedToast?: (msg: string) => void;
  onQueued?: () => void;
  loadRemoteReports?: () => Promise<Array<{
    reportId: string;
    reportType: "bug" | "idea";
    title: string;
    category: string;
    description: string;
    contextText: string;
    platform: string;
    appVersion: string;
    screenshotBase64: string | null;
    status: string;
    githubIssueUrl: string | null;
    createdAt: string;
  }>>;
  appVersion: string;
  activeTab?: string;
  booksCount: number;
  cabinetsCount: number;
  connected: boolean;
}

function statusPill(label: string, status: string) {
  const cls =
    status === "sent" || status === "processed"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
      : status === "failed"
      ? "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
      : status === "disabled"
      ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      : "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300";
  const he =
    status === "sent"
      ? "נשלח"
      : status === "processed"
      ? "טופל"
      : status === "failed"
      ? "נכשל"
      : status === "disabled"
      ? "כבוי"
      : status === "open"
      ? "פתוח"
      : "ממתין";
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{label}: {he}</span>;
}

export const BugReportModal: React.FC<BugReportModalProps> = ({
  open,
  onClose,
  onSubmittedToast,
  onQueued,
  loadRemoteReports,
  appVersion,
  activeTab,
  booksCount,
  cabinetsCount,
  connected,
}) => {
  const [modalTab, setModalTab] = useState<"compose" | "sent">("compose");
  const [reportType, setReportType] = useState<BugReportType>("bug");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("סנכרון ומובייל");
  const [description, setDescription] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [screenshotBase64, setScreenshotBase64] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reports, setReports] = useState<BugReportListItem[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useAndroidBackLayer(open, BACK_PRIORITY.DIALOG_OR_MODAL, () => {
    if (!submitting) onClose();
    return true;
  });

  useEffect(() => {
    if (!open || modalTab !== "sent") return;
    let cancelled = false;
    setLoadingReports(true);
    Promise.all([
      loadMobileBugOutbox(),
      loadRemoteReports ? loadRemoteReports().catch(() => []) : Promise.resolve([]),
    ])
      .then(([localItems, remoteItems]) => {
        if (cancelled) return;
        const map = new Map<string, BugReportListItem>();
        for (const row of localItems) {
          map.set(row.reportId, {
            reportId: row.reportId,
            reportType: row.reportType,
            title: row.title,
            category: row.category,
            description: row.description,
            contextText: row.contextText,
            platform: "mobile",
            appVersion: row.appVersion,
            screenshotBase64: row.screenshotBase64,
            firestoreStatus: row.firestoreStatus,
            emailStatus: row.emailStatus,
            githubIssueUrl: row.githubIssueUrl,
            attempts: row.attempts,
            lastError: row.lastError,
            createdAt: row.createdAt,
            source: "local",
          });
        }
        for (const r of remoteItems) {
          const ex = map.get(r.reportId);
          if (ex) {
            ex.source = "merged";
            ex.firestoreStatus = r.status === "processed" ? "processed" : "sent";
            if (r.githubIssueUrl) ex.githubIssueUrl = r.githubIssueUrl;
            if (!ex.screenshotBase64 && r.screenshotBase64) ex.screenshotBase64 = r.screenshotBase64;
          } else {
            map.set(r.reportId, {
              reportId: r.reportId,
              reportType: r.reportType,
              title: r.title,
              category: r.category,
              description: r.description,
              contextText: r.contextText,
              platform: r.platform,
              appVersion: r.appVersion,
              screenshotBase64: r.screenshotBase64,
              firestoreStatus: r.status === "processed" ? "processed" : "open",
              emailStatus: "disabled",
              githubIssueUrl: r.githubIssueUrl,
              attempts: 0,
              lastError: null,
              createdAt: r.createdAt,
              source: "firestore",
            });
          }
        }
        setReports(Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      })
      .finally(() => {
        if (!cancelled) setLoadingReports(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, modalTab, loadRemoteReports]);

  if (!open) return null;

  const isIdea = reportType === "idea";

  const handleImageFile = async (file: File | Blob) => {
    setImageError(null);
    setCompressing(true);
    try {
      const compressed = await compressImageToJpegDataUrl(file);
      setScreenshotBase64(compressed);
    } catch (err: any) {
      setImageError(err?.message || "שגיאה בדחיסת התמונה");
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const ctxSnap = getBugContextSnapshot();
      const resolvedTab = activeTab || ctxSnap.activeTab;
      const contextText = includeDiagnostics
        ? formatReportContextText({
            appVersion: `v${appVersion}`,
            platform: "Mobile",
            activeTab: resolvedTab,
            openBookBarcode: ctxSnap.openBookBarcode,
            lastSearchQuery: ctxSnap.lastSearchQuery,
            counts: `${booksCount} ספרים, ${cabinetsCount} ארונות (${connected ? "מחובר" : "אופליין"})`,
            errors: ctxSnap.errors,
          })
        : "";

      const diagnosticsJson = includeDiagnostics
        ? JSON.stringify({
            platform: "Android/Mobile",
            app_version: appVersion,
            connected,
            active_tab: resolvedTab,
            open_book_barcode: ctxSnap.openBookBarcode,
            last_search_query: ctxSnap.lastSearchQuery,
            books_count: booksCount,
            cabinets_count: cabinetsCount,
            user_agent: navigator.userAgent,
            time: new Date().toISOString(),
          })
        : "{}";

      await enqueueMobileBugReport({
        reportType,
        title: title.trim(),
        category,
        description: description.trim(),
        contextText,
        diagnosticsJson,
        screenshotBase64,
        appVersion: `v${appVersion}`,
      });

      setTitle("");
      setDescription("");
      setScreenshotBase64(null);
      setImageError(null);
      onQueued?.();
      onClose();
      onSubmittedToast?.("נשמר ונשלח ברקע");
    } catch (err: any) {
      setSubmitError(err?.message || "שגיאה בשמירת הדיווח במכשיר");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onPaste={(e) => {
        const f = extractImageFileFromPasteEvent(e);
        if (f) {
          e.preventDefault();
          void handleImageFile(f);
        }
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-[var(--otzar-text)] shadow-2xl overflow-hidden">
        <div className="shrink-0 flex items-center justify-between border-b border-[var(--otzar-border-muted)] p-4">
          <div className="flex items-center gap-2.5">
            <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${isIdea ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-600"}`}>
              {isIdea ? <Lightbulb className="h-5 w-5" /> : <Bug className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="font-bold text-base">
                {modalTab === "sent" ? "דיווחים שנשלחו" : isIdea ? "שליחת רעיון / שיפור" : "דיווח על באג / תקלה"}
              </h2>
              <p className="text-[11px] text-[var(--otzar-text-muted)]">גרסה v{appVersion} · נשמר ונשלח ברקע</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="shrink-0 flex gap-1 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-4 pt-2">
          <button
            type="button"
            onClick={() => setModalTab("compose")}
            className={`rounded-t-lg px-3 py-1.5 text-xs font-bold ${modalTab === "compose" ? "bg-[var(--otzar-bg)] text-[var(--otzar-accent)]" : "text-[var(--otzar-text-muted)]"}`}
          >
            דיווח חדש
          </button>
          <button
            type="button"
            onClick={() => setModalTab("sent")}
            className={`rounded-t-lg px-3 py-1.5 text-xs font-bold ${modalTab === "sent" ? "bg-[var(--otzar-bg)] text-[var(--otzar-accent)]" : "text-[var(--otzar-text-muted)]"}`}
          >
            דיווחים שנשלחו
          </button>
        </div>

        {modalTab === "compose" ? (
          <form onSubmit={handleSubmit} className="overflow-y-auto p-4 space-y-3">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-1">
              <button
                type="button"
                onClick={() => setReportType("bug")}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold ${!isIdea ? "bg-rose-600 text-white" : "text-[var(--otzar-text-muted)]"}`}
              >
                <Bug className="h-4 w-4" />
                <span>באג / תקלה</span>
              </button>
              <button
                type="button"
                onClick={() => setReportType("idea")}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold ${isIdea ? "bg-amber-500 text-white" : "text-[var(--otzar-text-muted)]"}`}
              >
                <Lightbulb className="h-4 w-4" />
                <span>רעיון / שיפור</span>
              </button>
            </div>

            {submitError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{submitError}</div>
            )}

            <div>
              <label htmlFor="bug-report-title" className="block text-xs font-bold mb-1">
                {isIdea ? "כותרת הרעיון *" : "כותרת התקלה *"}
              </label>
              <input
                id="bug-report-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isIdea ? "לדוגמה: כפתור סינון חדש בחיפוש" : "לדוגמה: שליחת סט נתקעת / ספרים לא מסתנכרנים"}
                className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="bug-report-category" className="block text-xs font-bold mb-1">קטגוריה</label>
              <select
                id="bug-report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 text-sm"
              >
                <option value="סנכרון ומובייל">סנכרון, ענן וחיפוש</option>
                <option value="צילום ו-AI">צילום שערים ושליחה ל-AI</option>
                <option value="השאלות">השאלות והחזרות</option>
                <option value="כללי">כללי / ממשק</option>
              </select>
            </div>

            <div>
              <label htmlFor="bug-report-description" className="block text-xs font-bold mb-1">
                {isIdea ? "פירוט הרעיון" : "תיאור וצעדים לשחזור"}
              </label>
              <textarea
                id="bug-report-description"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={isIdea ? "תאר מה תרצה לשפר..." : "תאר מה קרה..."}
                className="w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3 text-sm resize-none"
              />
            </div>

            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImageFile(f);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={compressing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 text-xs font-semibold"
              >
                <ImagePlus className="h-4 w-4 text-[var(--otzar-accent)]" />
                <span>{compressing ? "דוחס תמונה..." : "צרף צילום מסך / תמונה"}</span>
              </button>
              {imageError && <div className="text-xs text-rose-600">{imageError}</div>}
              {screenshotBase64 && (
                <div className="relative inline-block overflow-hidden rounded-xl border border-[var(--otzar-border-muted)]">
                  <img src={screenshotBase64} alt="תצוגה מקדימה" className="max-h-28 object-contain" />
                  <button
                    type="button"
                    aria-label="הסר תמונה"
                    onClick={() => setScreenshotBase64(null)}
                    className="absolute top-1 left-1 rounded-full bg-black/70 p-1 text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[var(--otzar-text-muted)]">
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                className="accent-[var(--otzar-accent)]"
              />
              <span>צרף הקשר אוטומטי (גרסה, טאב, ברקוד, חיפוש ושגיאות אחרונות)</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-[var(--otzar-border-muted)] px-4 text-sm font-medium"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={submitting || !title.trim() || compressing}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-5 text-sm font-bold text-white disabled:opacity-50 ${isIdea ? "bg-amber-500" : "bg-rose-600"}`}
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? "שומר..." : isIdea ? "שלח רעיון" : "שלח דיווח"}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto p-4 space-y-2.5">
            {loadingReports ? (
              <div className="py-8 text-center text-xs text-[var(--otzar-text-muted)]">טוען דיווחים...</div>
            ) : reports.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--otzar-text-muted)]">לא נמצאו דיווחים שנשלחו.</div>
            ) : (
              reports.map((r) => (
                <div key={r.reportId} className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="font-bold">
                      <span className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] ${r.reportType === "idea" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"}`}>
                        {r.reportType === "idea" ? "רעיון" : "באג"}
                      </span>
                      {r.title}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {statusPill("Firestore", r.firestoreStatus)}
                      {statusPill("מייל", r.emailStatus)}
                    </div>
                  </div>
                  {r.description && <p className="whitespace-pre-wrap text-[var(--otzar-text-muted)]">{r.description}</p>}
                  {r.screenshotBase64 && (
                    <img src={r.screenshotBase64} alt="צילום" className="max-h-20 rounded border border-[var(--otzar-border-muted)] object-contain" />
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(formatReportFixPrompt(r));
                        setCopiedId(r.reportId);
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--otzar-border-muted)] px-2 py-1 text-[11px] font-semibold"
                    >
                      {copiedId === r.reportId ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedId === r.reportId ? "הועתק!" : "העתק פרומפט לתיקון"}</span>
                    </button>
                    {r.githubIssueUrl && (
                      <a href={r.githubIssueUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--otzar-accent)]">
                        <ExternalLink className="h-3 w-3" />
                        <span>GitHub Issue</span>
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
