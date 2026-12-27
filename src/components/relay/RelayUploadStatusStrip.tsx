import React, { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RotateCcw, X } from "lucide-react";
import {
  computeRelayQueueSummary,
  getSentAutoDismissDelayMs,
  removeRelayUploadItem,
  retryRelayUploadItem,
  SENT_DISPLAY_TTL_MS,
  useRelayUploadQueue,
} from "../../lib/relayUploadQueue.ts";

interface RelayUploadStatusStripProps {
  onKickQueue?: () => void;
}

export const RelayUploadStatusStrip: React.FC<RelayUploadStatusStripProps> = ({
  onKickQueue,
}) => {
  const items = useRelayUploadQueue();
  const dismissTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = dismissTimersRef.current;
    const now = Date.now();
    const activeSentIds = new Set<string>();

    for (const item of items) {
      const delayMs = getSentAutoDismissDelayMs(item, now, SENT_DISPLAY_TTL_MS);
      if (delayMs === null) {
        // Never auto-dismiss pending, sending, or failed items
        const stale = timers.get(item.id);
        if (stale !== undefined) {
          window.clearTimeout(stale);
          timers.delete(item.id);
        }
        continue;
      }
      activeSentIds.add(item.id);
      if (!timers.has(item.id)) {
        const timerId = window.setTimeout(() => {
          timers.delete(item.id);
          void removeRelayUploadItem(item.id);
        }, delayMs);
        timers.set(item.id, timerId);
      }
    }

    for (const [id, timerId] of timers.entries()) {
      if (!activeSentIds.has(id)) {
        window.clearTimeout(timerId);
        timers.delete(id);
      }
    }
  }, [items]);

  // Clean up all pending auto-dismiss timers on unmount
  useEffect(() => {
    const timers = dismissTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  if (items.length === 0) return null;

  const now = Date.now();
  const displayItems = items.filter((it) => {
    const delay = getSentAutoDismissDelayMs(it, now, SENT_DISPLAY_TTL_MS);
    return delay === null || delay > 0;
  });
  if (displayItems.length === 0) return null;

  const summary = computeRelayQueueSummary(displayItems);
  const visible = [...displayItems].reverse().slice(0, 5);

  return (
    <div
      dir="rtl"
      className="space-y-1.5 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[var(--otzar-text)]">
          {summary.sendingCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--otzar-accent)]" />
          ) : summary.failedCount > 0 ? (
            <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
          ) : summary.pendingCount > 0 ? (
            <Clock className="h-3.5 w-3.5 text-amber-600" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          )}
          <span>תור שליחה ברקע</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-semibold tabular-nums text-[var(--otzar-text-muted)]">
          {summary.sendingCount > 0 && <span className="text-[var(--otzar-accent)]">שולח {summary.sendingCount}</span>}
          {summary.pendingCount > 0 && <span className="text-amber-700 dark:text-amber-300">ממתין {summary.pendingCount}</span>}
          {summary.failedCount > 0 && <span className="text-rose-600">נכשל {summary.failedCount}</span>}
          {summary.sentCount > 0 && <span className="text-emerald-700 dark:text-emerald-300">נשלח {summary.sentCount}</span>}
        </div>
      </div>

      {summary.isAtCapacity && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
          התור מלא כרגע — המתן רגע שהמשלוחים הקודמים יעברו לפני צילום כבד נוסף (אף תמונה לא נמחקה).
        </div>
      )}

      <div className="space-y-1">
        {visible.map((item) => {
          const loc = item.cabinetCode
            ? `ארון ${item.cabinetCode}${item.shelfNumber != null ? ` · מדף ${item.shelfNumber}` : ""}`
            : "ללא מדף";
          const label = item.presetSetName
            ? `${item.presetSetName} (${item.photoCount} תמ׳)`
            : `${item.photoCount} תמונות`;

          return (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-[var(--otzar-text)]">
                  {label} <span className="text-[11px] font-normal text-[var(--otzar-text-muted)]">· {loc}</span>
                </div>
                {item.status === "failed" && item.lastError && (
                  <div className="truncate text-[10px] text-rose-600">{item.lastError}</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {item.status === "pending" && (
                  <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                    ממתין
                  </span>
                )}
                {item.status === "sending" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:bg-orange-900/40 dark:text-orange-200">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    שולח
                  </span>
                )}
                {item.status === "sent" && (
                  <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                    נשלח
                  </span>
                )}
                {item.status === "failed" && (
                  <button
                    type="button"
                    onClick={() => {
                      void retryRelayUploadItem(item.id).then((ok) => {
                        if (ok) onKickQueue?.();
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white cursor-pointer"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    נכשל — נסה שוב
                  </button>
                )}
                {(item.status === "sent" || item.status === "failed") && (
                  <button
                    type="button"
                    aria-label="הסר מהרשימה"
                    onClick={() => void removeRelayUploadItem(item.id)}
                    className="rounded p-0.5 text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
