import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Mail, Send } from "lucide-react";
import {
  loadMobileWebhookConfig,
  saveMobileWebhookConfig,
  sendMobileWebhookReport,
} from "../lib/mobileBugReportQueue.ts";
import { buildWebhookPayload } from "../../shared/torah/bugReportUtils.ts";

interface BugReportWebhookSettingsProps {
  appVersion: string;
}

export const BugReportWebhookSettings: React.FC<BugReportWebhookSettingsProps> = ({ appVersion }) => {
  const initial = loadMobileWebhookConfig();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [url, setUrl] = useState(initial.url);
  const [secret, setSecret] = useState(initial.secret);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const handleSave = () => {
    setMsg(null);
    try {
      saveMobileWebhookConfig({ enabled, url: url.trim(), secret: secret.trim() });
      setMsg({ type: "ok", text: "הגדרות ההתראה למייל נשמרו במכשיר בלבד." });
    } catch (err: any) {
      setMsg({ type: "err", text: err?.message || "שגיאה בשמירת ההגדרות" });
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const payload = buildWebhookPayload({
        secret: secret.trim(),
        reportType: "idea",
        platform: "mobile",
        title: "מייל בדיקה — אוצר ספרים (Mobile)",
        category: "בדיקת מערכת",
        description: "זוהי הודעת בדיקה מהגדרות התראות הדיווחים והרעיונות למייל באפליקציה.",
        contextText: `גרסה: v${appVersion}\nפלטפורמה: mobile\nזמן: ${new Date().toISOString()}`,
        screenshotBase64: "",
      });
      const res = await sendMobileWebhookReport({ enabled: true, url: url.trim(), secret: secret.trim() }, payload);
      if (!res.ok) throw new Error(res.error || "שליחת מייל הבדיקה נכשלה");
      setMsg({ type: "ok", text: "מייל הבדיקה נשלח בהצלחה!" });
    } catch (err: any) {
      setMsg({ type: "err", text: err?.message || "שגיאה בשליחת מייל בדיקה" });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Mail className="h-4 w-4 text-[var(--otzar-accent)]" />
          <span>התראות דיווחים ורעיונות למייל</span>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-[var(--otzar-accent)]"
          />
          <span>הפעל שליחה</span>
        </label>
      </div>
      <p className="text-[11px] text-[var(--otzar-text-muted)]">
        נשמר מקומית במכשיר בלבד (אינו נשלח ל-Firestore או ל-Git). מתאים ל-Google Apps Script Web App.
      </p>

      <div className="space-y-2.5 text-xs">
        <div>
          <label htmlFor="mob-webhook-url" className="block font-semibold mb-1">Webhook URL</label>
          <input
            id="mob-webhook-url"
            type="url"
            dir="ltr"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="min-h-[42px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 font-mono text-[11px]"
          />
        </div>
        <div>
          <label htmlFor="mob-webhook-secret" className="block font-semibold mb-1">Secret</label>
          <input
            id="mob-webhook-secret"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder="הזן מפתח סודי תואם ל-Apps Script"
            className="min-h-[42px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 font-mono text-[11px]"
          />
        </div>
      </div>

      {msg && (
        <div
          className={
            "flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium " +
            (msg.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300")
          }
        >
          {msg.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleSave}
          className="min-h-[40px] rounded-xl bg-[var(--otzar-accent)] px-4 text-xs font-bold text-white"
        >
          שמור הגדרות
        </button>
        <button
          type="button"
          disabled={testing || !url.trim() || !secret.trim()}
          onClick={() => void handleTest()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-4 text-xs font-semibold disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{testing ? "שולח בדיקה..." : "שלח מייל בדיקה"}</span>
        </button>
      </div>
    </section>
  );
};
