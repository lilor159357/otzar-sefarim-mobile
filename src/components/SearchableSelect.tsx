import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { matchesSearchableSelectOption } from "../../shared/torah/cascadingFilters.ts";
import { BACK_PRIORITY, useAndroidBackLayer } from "../lib/androidBackButton.ts";
import { useStrings } from "../lib/stringsContext.tsx";

export interface SearchableSelectOption {
  value: string;
  label: string;
  count?: number;
  keywords?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  allLabel?: string;
  allValue?: string;
  allCount?: number;
  title?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  value,
  onChange,
  options,
  allLabel,
  allValue = "all",
  allCount,
  title,
  placeholder,
  searchPlaceholder,
  emptyText,
  ariaLabel,
  disabled = false,
  className = "",
  buttonClassName = "",
}) => {
  const { t } = useStrings();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useAndroidBackLayer(open, BACK_PRIORITY.DIALOG_OR_MODAL, () => {
    setOpen(false);
    return true;
  });

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const allEntry: SearchableSelectOption | null = useMemo(() => {
    if (allLabel === undefined) return null;
    return {
      value: allValue,
      label: allLabel,
      count: allCount,
    };
  }, [allLabel, allValue, allCount]);

  const visibleOptions = useMemo(() => {
    const out: SearchableSelectOption[] = [];
    if (allEntry && matchesSearchableSelectOption(allEntry.label, query)) {
      out.push(allEntry);
    }
    for (const opt of options) {
      if (matchesSearchableSelectOption(opt.label, query, opt.keywords)) {
        out.push(opt);
      }
    }
    return out;
  }, [allEntry, options, query]);

  const showClearButton =
    !disabled &&
    allLabel !== undefined &&
    value !== allValue &&
    value !== "";

  const displayLabel = selectedOption
    ? selectedOption.label
    : value === allValue && allLabel !== undefined
    ? allLabel
    : placeholder || allLabel || "";

  const displayCount = selectedOption?.count ?? (value === allValue ? allCount : undefined);

  return (
    <div className={`relative ${className}`}>
      <div className="relative flex items-center">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel || title}
          onClick={() => !disabled && setOpen(true)}
          className={`min-h-[44px] w-full flex items-center justify-between gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-2.5 text-right text-xs font-semibold text-[var(--otzar-text)] outline-none active:scale-[0.99] disabled:opacity-50 ${
            showClearButton ? "pl-12" : "pl-7"
          } ${buttonClassName}`}
        >
          <span className="truncate flex-1">
            {displayLabel}
            {displayCount != null ? (
              <span className="text-[var(--otzar-text-muted)] tabular-nums mr-1">
                ({displayCount})
              </span>
            ) : null}
          </span>
        </button>

        {showClearButton && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(allValue);
            }}
            aria-label={t("search.comboboxClearAria")}
            className="absolute left-6 top-1/2 flex h-9 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--otzar-text-muted)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        <ChevronDown className="h-3.5 w-3.5 text-[var(--otzar-text-muted)] pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--otzar-border)] bg-[var(--otzar-bg)] shadow-2xl flex flex-col max-h-[82dvh] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)]">
              <h3 className="text-sm font-bold text-[var(--otzar-text)] truncate">
                {title || ariaLabel || placeholder || allLabel}
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t("common.close")}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--otzar-text-muted)] active:bg-[var(--otzar-surface-alt)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-3 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]">
              <div className="relative flex items-center">
                <Search className="h-4 w-4 text-[var(--otzar-text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder || t("search.comboboxSearchPlaceholder")}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] pr-10 pl-10 text-base text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                    aria-label={t("search.comboboxClearAria")}
                    className="absolute left-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl text-[var(--otzar-text-muted)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            <div role="listbox" className="flex-1 overflow-y-auto divide-y divide-[var(--otzar-border-muted)]/60">
              {visibleOptions.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-[var(--otzar-text-muted)]">
                  {emptyText || t("search.comboboxEmpty")}
                </div>
              ) : (
                visibleOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value + "::" + idx}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`min-h-[48px] w-full flex items-center justify-between gap-3 px-4 py-2.5 text-right text-sm transition-colors disabled:opacity-40 ${
                        isSelected
                          ? "bg-[var(--otzar-accent-soft)] text-[var(--otzar-accent)] font-bold"
                          : "text-[var(--otzar-text)] active:bg-[var(--otzar-surface-alt)]"
                      }`}
                    >
                      <span className="truncate flex-1">{opt.label}</span>
                      <span className="inline-flex items-center gap-2 shrink-0">
                        {opt.count != null && (
                          <span className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
                            ({opt.count})
                          </span>
                        )}
                        {isSelected && <Check className="h-4 w-4 text-[var(--otzar-accent)]" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
