import React, { useState } from "react";
import { BookPlus, Search } from "lucide-react";
import type { BookDoc } from "../../types.ts";
import { useStrings } from "../../lib/stringsContext.tsx";

interface AddBookToShelfPanelProps {
  query: string;
  onQueryChange: (val: string) => void;
  results: BookDoc[];
  formatVolumeLabel: (raw: string) => string;
  onSelectCatalogBook: (book: BookDoc) => void;
  onAddUncatalogedBook: (params: {
    title: string;
    barcode: string;
    placementOrientation: "standing" | "lying_top";
  }) => void;
}

export const AddBookToShelfPanel: React.FC<AddBookToShelfPanelProps> = ({
  query,
  onQueryChange,
  results,
  formatVolumeLabel,
  onSelectCatalogBook,
  onAddUncatalogedBook,
}) => {
  const { t } = useStrings();
  const [newFormOpen, setNewFormOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBarcode, setNewBarcode] = useState("");
  const [newOrientation, setNewOrientation] = useState<"standing" | "lying_top">("standing");

  const openQuickNewBook = () => {
    const q = query.trim();
    const looksLikeCode = /^[0-9A-Za-z-]+$/.test(q) && q.length >= 3;
    if (q) {
      if (looksLikeCode) {
        setNewBarcode((prev) => prev || q);
      } else {
        setNewTitle((prev) => prev || q);
      }
    }
    setNewFormOpen(true);
  };

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) return;
    onAddUncatalogedBook({
      title: cleanTitle,
      barcode: newBarcode.trim(),
      placementOrientation: newOrientation,
    });
    setNewTitle("");
    setNewBarcode("");
    setNewOrientation("standing");
    setNewFormOpen(false);
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[var(--otzar-accent)]/50 bg-[var(--otzar-surface)] p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--otzar-text-muted)]" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="חפש לפי שם ספר, מחבר או ברקוד..."
          className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] pl-3 pr-9 text-sm text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
        />
      </div>

      {query.trim() && (
        <div className="max-h-52 divide-y divide-[var(--otzar-border-muted)] overflow-y-auto rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
          {results.length === 0 ? (
            <p className="p-3 text-center text-xs text-[var(--otzar-text-muted)]">
              לא נמצאו ספרים תואמים בקטלוג
            </p>
          ) : (
            results.map((b) => (
              <button
                key={b.sync_id}
                type="button"
                onClick={() => onSelectCatalogBook(b)}
                className="flex w-full items-start justify-between gap-2.5 px-3 py-2.5 text-right active:bg-[var(--otzar-surface-alt)]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                    {b.title}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                    {b.sub_series && (
                      <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                        {b.sub_series}
                      </span>
                    )}
                    {b.volume && (
                      <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                        {formatVolumeLabel(b.volume)}
                      </span>
                    )}
                    <span>
                      ברקוד{" "}
                      <span dir="ltr" className="font-mono font-semibold text-[var(--otzar-text)]">
                        {b.barcode}
                      </span>
                    </span>
                    {b.cabinet_code && (
                      <span>
                        · רשום כעת: ארון {b.cabinet_code} מדף {b.shelf_number || 1}
                      </span>
                    )}
                  </div>
                </div>
                <span className="mt-0.5 shrink-0 rounded-lg bg-[var(--otzar-accent)] px-2.5 py-1 text-xs font-bold text-white">
                  הוסף
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {!newFormOpen ? (
        <button
          type="button"
          onClick={openQuickNewBook}
          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--otzar-accent)]/60 bg-[var(--otzar-bg)] px-3 text-xs font-bold text-[var(--otzar-accent)] active:scale-98"
        >
          <BookPlus className="h-4 w-4 shrink-0" />
          <span>{t("mobile.shelfAuditNewBookSectionTitle")}</span>
        </button>
      ) : (
        <form
          onSubmit={handleSubmitNew}
          className="space-y-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-2.5"
        >
          <div className="flex items-center justify-between text-xs font-bold text-[var(--otzar-text)]">
            <span>{t("mobile.shelfAuditNewBookSectionTitle")}</span>
            <button
              type="button"
              onClick={() => setNewFormOpen(false)}
              className="text-[11px] font-semibold text-[var(--otzar-text-muted)]"
            >
              ביטול
            </button>
          </div>

          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={t("mobile.shelfAuditNewBookTitlePlaceholder")}
            className="min-h-[42px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3 text-sm text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
          />

          <input
            type="text"
            dir="ltr"
            value={newBarcode}
            onChange={(e) => setNewBarcode(e.target.value)}
            placeholder={t("mobile.shelfAuditNewBookBarcodePlaceholder")}
            className="min-h-[40px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3 text-xs font-mono text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setNewOrientation("standing")}
                className={`min-h-[36px] rounded-lg border px-2.5 font-bold ${
                  newOrientation === "standing"
                    ? "border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-[var(--otzar-text-muted)]"
                }`}
              >
                {t("mobile.shelfAuditStatusStanding")}
              </button>
              <button
                type="button"
                onClick={() => setNewOrientation("lying_top")}
                className={`min-h-[36px] rounded-lg border px-2.5 font-bold ${
                  newOrientation === "lying_top"
                    ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                    : "border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] text-[var(--otzar-text-muted)]"
                }`}
              >
                {t("mobile.shelfAuditStatusLyingTop")}
              </button>
            </div>

            <button
              type="submit"
              disabled={!newTitle.trim()}
              className="min-h-[36px] rounded-xl bg-[var(--otzar-accent)] px-3.5 text-xs font-bold text-white disabled:opacity-45"
            >
              {t("mobile.shelfAuditNewBookSubmitBtn")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
