import React, { useState } from "react";
import { Camera, Check, Layers, X } from "lucide-react";
import type { LegacyImportItemDoc } from "../../lib/legacyVerifyStore.ts";

interface LegacyQuizDrawerProps {
  item: LegacyImportItemDoc;
  siblingCount: number;
  onClose: () => void;
  onSaveFields: (params: {
    author?: string;
    publisher?: string;
    applyToSet: boolean;
  }) => Promise<void>;
  onCaptureCover: () => void;
}

export const LegacyQuizDrawer: React.FC<LegacyQuizDrawerProps> = ({
  item,
  siblingCount,
  onClose,
  onSaveFields,
  onCaptureCover,
}) => {
  const [author, setAuthor] = useState(item.author || "");
  const [publisher, setPublisher] = useState(item.publisher || "");
  const [applyToSet, setApplyToSet] = useState(siblingCount > 0);
  const [saving, setSaving] = useState(false);

  const authorCands = item.candidates?.author || [];
  const pubCands = item.candidates?.publisher || [];

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: { author?: string; publisher?: string; applyToSet: boolean } = { applyToSet };
      if (author.trim() !== (item.author || "").trim()) payload.author = author.trim();
      if (publisher.trim() !== (item.publisher || "").trim()) payload.publisher = publisher.trim();
      await onSaveFields(payload);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-xs p-2 sm:items-center"
    >
      <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-3xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-4 shadow-2xl space-y-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-[var(--otzar-accent)]">תיקון מהיר / Quiz מול המדף</div>
            <h3 className="text-base font-bold text-[var(--otzar-text)] truncate">{item.title || item.raw_text}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full border border-[var(--otzar-border)] flex items-center justify-center shrink-0"
            aria-label="סגור"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Author choices */}
        <div className="space-y-2">
          <label className="text-xs font-bold text-[var(--otzar-text)] block">מחבר</label>
          {authorCands.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {authorCands.map((cand) => (
                <button
                  key={`qa-${cand}`}
                  type="button"
                  onClick={() => setAuthor(cand)}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold active:scale-[0.98] ${
                    author.trim() === cand.trim()
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "bg-indigo-50 border-indigo-200 text-indigo-900 dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-200"
                  }`}
                >
                  {cand}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="הזן מחבר ידנית..."
            className="w-full min-h-[42px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] px-3 text-sm"
          />
        </div>

        {/* Publisher choices */}
        <div className="space-y-2">
          <label className="text-xs font-bold text-[var(--otzar-text)] block">הוצאה לאור</label>
          {pubCands.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pubCands.map((cand) => (
                <button
                  key={`qp-${cand}`}
                  type="button"
                  onClick={() => setPublisher(cand)}
                  className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold active:scale-[0.98] ${
                    publisher.trim() === cand.trim()
                      ? "bg-teal-600 border-teal-600 text-white"
                      : "bg-teal-50 border-teal-200 text-teal-900 dark:bg-teal-950/40 dark:border-teal-800 dark:text-teal-200"
                  }`}
                >
                  {cand}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={publisher}
            onChange={(e) => setPublisher(e.target.value)}
            placeholder="הזן הוצאה ידנית..."
            className="w-full min-h-[42px] rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] px-3 text-sm"
          />
        </div>

        {siblingCount > 0 && (
          <label className="flex items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/70 dark:border-indigo-800 dark:bg-indigo-950/30 px-3 py-2.5 text-xs font-bold text-indigo-900 dark:text-indigo-200 cursor-pointer">
            <input
              type="checkbox"
              checked={applyToSet}
              onChange={(e) => setApplyToSet(e.target.checked)}
              className="w-4 h-4"
            />
            <Layers className="w-4 h-4 shrink-0" />
            <span>החל גם על שאר הכרכים הממתינים בסט ({siblingCount})</span>
          </label>
        )}

        <div className="grid grid-cols-1 gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[48px] w-full rounded-2xl bg-[var(--otzar-accent)] text-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? "שומר..." : "שמור בחירה"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onCaptureCover();
            }}
            className="min-h-[44px] w-full rounded-2xl border border-[var(--otzar-border)] bg-[var(--otzar-bg)] text-xs font-bold flex items-center justify-center gap-1.5"
          >
            <Camera className="w-4 h-4" />
            <span>צלם שער להחלפה / זיהוי AI</span>
          </button>
        </div>
      </div>
    </div>
  );
};