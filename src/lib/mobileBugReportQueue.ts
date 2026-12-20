import { idbGet, idbSet } from "./indexedDbStorage.ts";
import {
  buildWebhookPayload,
  normalizeReportType,
  sanitizeErrorEntry,
  sanitizeScreenshotBase64,
  type BugReportDeliveryStatus,
  type BugReportType,
  type BugReportWebhookPayload,
} from "../../shared/torah/bugReportUtils.ts";

const OUTBOX_STORAGE_KEY = "otzar_mobile_bug_outbox_v1";
const WEBHOOK_STORAGE_KEY = "otzar_mobile_webhook_cfg_v1";
const MAX_LOCAL_REPORTS = 25;
const MAX_ATTEMPTS = 10;

export interface MobileWebhookConfig {
  enabled: boolean;
  url: string;
  secret: string;
}

export interface MobileQueuedBugReport {
  reportId: string;
  reportType: BugReportType;
  title: string;
  category: string;
  description: string;
  contextText: string;
  diagnosticsJson: string;
  screenshotBase64: string | null;
  appVersion: string;
  firestoreStatus: BugReportDeliveryStatus;
  emailStatus: BugReportDeliveryStatus;
  githubIssueUrl: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export function loadMobileWebhookConfig(): MobileWebhookConfig {
  try {
    const raw = localStorage.getItem(WEBHOOK_STORAGE_KEY);
    if (!raw) return { enabled: false, url: "", secret: "" };
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      url: typeof parsed?.url === "string" ? parsed.url.trim() : "",
      secret: typeof parsed?.secret === "string" ? parsed.secret : "",
    };
  } catch {
    return { enabled: false, url: "", secret: "" };
  }
}

export function saveMobileWebhookConfig(cfg: MobileWebhookConfig): void {
  const next: MobileWebhookConfig = {
    enabled: Boolean(cfg.enabled),
    url: String(cfg.url || "").trim(),
    secret: String(cfg.secret || ""),
  };
  if (next.url && !/^https?:\/\//i.test(next.url)) {
    throw new Error("כתובת ה-Webhook חייבת להתחיל ב-https://");
  }
  localStorage.setItem(WEBHOOK_STORAGE_KEY, JSON.stringify(next));
}

export function isMobileWebhookReady(cfg: MobileWebhookConfig): boolean {
  return Boolean(cfg.enabled && cfg.url && cfg.secret);
}

export async function sendMobileWebhookReport(
  cfg: MobileWebhookConfig,
  payload: BugReportWebhookPayload
): Promise<{ ok: boolean; error?: string }> {
  if (!cfg.url) return { ok: false, error: "כתובת Webhook לא הוגדרה" };
  if (!cfg.secret) return { ok: false, error: "סוד (Secret) לא הוגדר" };
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      // text/plain avoids CORS OPTIONS preflight which Google Apps Script Web Apps do not handle
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}: ${sanitizeErrorEntry(text || res.statusText)}` };
    }
    if (text.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.ok === false) {
          return { ok: false, error: sanitizeErrorEntry(parsed.error || "ה-Webhook החזיר שגיאה") };
        }
      } catch {}
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: sanitizeErrorEntry(err?.message || "שגיאת רשת בשליחה ל-Webhook") };
  }
}

export async function loadMobileBugOutbox(): Promise<MobileQueuedBugReport[]> {
  try {
    const fromIdb = await idbGet<MobileQueuedBugReport[]>(OUTBOX_STORAGE_KEY);
    if (Array.isArray(fromIdb)) return fromIdb;
  } catch {}
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

async function saveMobileBugOutbox(items: MobileQueuedBugReport[]): Promise<void> {
  const trimmed = items.slice(0, MAX_LOCAL_REPORTS);
  try {
    await idbSet(OUTBOX_STORAGE_KEY, trimmed);
    return;
  } catch {}
  try {
    localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Fallback without screenshots if localStorage quota is tight
    const light = trimmed.map((x) => ({ ...x, screenshotBase64: null }));
    try {
      localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(light.slice(0, 10)));
    } catch {}
  }
}

export async function enqueueMobileBugReport(params: {
  reportType: BugReportType;
  title: string;
  category: string;
  description: string;
  contextText: string;
  diagnosticsJson: string;
  screenshotBase64?: string | null;
  appVersion: string;
}): Promise<MobileQueuedBugReport> {
  const randBytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const reportId = `mobrep_${Date.now()}_${randHex}`;
  const cfg = loadMobileWebhookConfig();

  const item: MobileQueuedBugReport = {
    reportId,
    reportType: normalizeReportType(params.reportType),
    title: params.title.trim(),
    category: params.category.trim() || "סנכרון ומובייל",
    description: params.description.trim(),
    contextText: params.contextText.trim(),
    diagnosticsJson: params.diagnosticsJson || "{}",
    screenshotBase64: sanitizeScreenshotBase64(params.screenshotBase64),
    appVersion: params.appVersion,
    firestoreStatus: "pending",
    emailStatus: isMobileWebhookReady(cfg) ? "pending" : "disabled",
    githubIssueUrl: null,
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
  };

  const existing = await loadMobileBugOutbox();
  await saveMobileBugOutbox([item, ...existing]);
  return item;
}

let flushInFlight: Promise<void> | null = null;

export async function flushMobileBugOutbox(client: {
  isConnected: () => boolean;
  submitBugReport: (params: {
    reportId?: string;
    reportType?: BugReportType;
    title: string;
    description: string;
    category: string;
    diagnostics: string;
    contextText?: string;
    screenshotBase64?: string | null;
  }) => Promise<{ ok: boolean; reportId: string }>;
}): Promise<void> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    const items = await loadMobileBugOutbox();
    if (items.length === 0) return;
    const cfg = loadMobileWebhookConfig();
    const webhookReady = isMobileWebhookReady(cfg);
    let changed = false;

    for (const row of items) {
      if (row.attempts >= MAX_ATTEMPTS) continue;
      const needsFs = row.firestoreStatus === "pending" || row.firestoreStatus === "failed";
      const needsEmail = row.emailStatus === "pending" || row.emailStatus === "failed";
      if (!needsFs && !needsEmail) continue;

      const errors: string[] = [];
      let attempted = false;

      if (needsFs && client.isConnected()) {
        attempted = true;
        try {
          await client.submitBugReport({
            reportId: row.reportId,
            reportType: row.reportType,
            title: row.title,
            description: row.description,
            category: row.category,
            diagnostics: row.diagnosticsJson,
            contextText: row.contextText,
            screenshotBase64: row.screenshotBase64,
          });
          row.firestoreStatus = "sent";
          changed = true;
        } catch (err: any) {
          row.firestoreStatus = "failed";
          errors.push(`Firestore: ${sanitizeErrorEntry(err?.message || "שגיאה")}`);
          changed = true;
        }
      }

      if (needsEmail) {
        if (!webhookReady) {
          row.emailStatus = "disabled";
          changed = true;
        } else {
          attempted = true;
          const payload = buildWebhookPayload({
            secret: cfg.secret,
            reportType: row.reportType,
            platform: "mobile",
            title: row.title,
            category: row.category,
            description: row.description,
            contextText: row.contextText,
            screenshotBase64: row.screenshotBase64,
          });
          const res = await sendMobileWebhookReport(cfg, payload);
          if (res.ok) {
            row.emailStatus = "sent";
          } else {
            row.emailStatus = "failed";
            errors.push(`Email: ${res.error || "שגיאה"}`);
          }
          changed = true;
        }
      }

      if (attempted) {
        row.attempts += 1;
        row.lastError = errors.length > 0 ? errors.join(" | ") : null;
        changed = true;
      }
    }

    if (changed) {
      await saveMobileBugOutbox(items);
    }
  })();

  try {
    await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}
