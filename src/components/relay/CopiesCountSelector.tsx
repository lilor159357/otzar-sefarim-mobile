import React from "react";
import { Copy, Minus, Plus } from "lucide-react";

interface CopiesCountSelectorProps {
  value: number;
  onChange: (next: number) => void;
  isShelfSet?: boolean;
  disabled?: boolean;
}

const QUICK_PRESETS = [1, 2, 3];

export const CopiesCountSelector: React.FC<CopiesCountSelectorProps> = ({
  value,
  onChange,
  isShelfSet = false,
  disabled = false,
}) => {
  const safeVal = Math.max(1, Math.min(20, Math.round(value || 1)));

  return (
    <div className="space-y-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--otzar-text)]">
          <Copy className="h-3.5 w-3.5 text-[var(--otzar-accent)]" />
          <span>כמות עותקים זהים:</span>
        </span>
        <div className="flex items-center gap-1.5">
          {QUICK_PRESETS.map((preset) => {
            const active = safeVal === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={disabled}
                onClick={() => onChange(preset)}
                className={
                  "min-h-[44px] min-w-[44px] rounded-xl px-2.5 text-xs font-bold transition-colors disabled:opacity-45 " +
                  (active
                    ? "bg-[var(--otzar-accent)] text-white shadow-xs"
                    : "border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)]")
                }
              >
                ×{preset}
              </button>
            );
          })}
          <div className="flex items-center overflow-hidden rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
            <button
              type="button"
              disabled={disabled || safeVal <= 1}
              aria-label="הפחת עותק"
              onClick={() => onChange(Math.max(1, safeVal - 1))}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--otzar-text)] disabled:opacity-35"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="min-w-[28px] text-center text-xs font-extrabold tabular-nums text-[var(--otzar-text)]">
              {safeVal}
            </span>
            <button
              type="button"
              disabled={disabled || safeVal >= 20}
              aria-label="הוסף עותק"
              onClick={() => onChange(Math.min(20, safeVal + 1))}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--otzar-text)] disabled:opacity-35"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      {safeVal > 1 && (
        <p className="text-[11px] font-medium text-[var(--otzar-text-muted)]">
          {isShelfSet
            ? `המחשב יגדיר אוטומטית ${safeVal} עותקים זהים כברירת מחדל לכל כרך בסט (בלי לשכפל תמונות)`
            : `המחשב יכין אוטומטית ${safeVal} עותקים זהים לקליטה באותו צילום (בלי לשכפל תמונה)`}
        </p>
      )}
    </div>
  );
};
