import React from "react";
import { Sparkles } from "lucide-react";
import {
  RELAY_QUALITY_OPTIONS,
  type RelayQualityProfile,
} from "../../lib/relayQualityPref.ts";

interface RelayQualitySelectorProps {
  value: RelayQualityProfile;
  onChange: (next: RelayQualityProfile) => void;
  disabled?: boolean;
}

export const RelayQualitySelector: React.FC<RelayQualitySelectorProps> = ({
  value,
  onChange,
  disabled = false,
}) => {
  const activeOption =
    RELAY_QUALITY_OPTIONS.find((opt) => opt.id === value) ?? RELAY_QUALITY_OPTIONS[0];

  return (
    <div className="rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-2.5 text-xs space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-bold text-[var(--otzar-text)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--otzar-accent)]" />
          <span>חדות צילום ל-AI</span>
        </span>
        <span className="text-[11px] font-medium text-[var(--otzar-text-muted)] tabular-nums">
          {activeOption.shortDesc}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-1">
        {RELAY_QUALITY_OPTIONS.map((opt) => {
          const active = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              onClick={() => onChange(opt.id)}
              title={opt.detailDesc}
              className={`min-h-[34px] rounded-lg px-2 text-[11px] font-bold transition-colors disabled:opacity-50 ${
                active
                  ? "bg-[var(--otzar-accent)] text-white shadow-xs"
                  : "text-[var(--otzar-text-muted)] hover:text-[var(--otzar-text)]"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-[var(--otzar-text-muted)] leading-snug">
        {activeOption.detailDesc}
      </p>
    </div>
  );
};
