import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera as CameraIcon,
  CheckCircle2,
  ImagePlus,
  Mic,
  Plus,
  RotateCcw,
  RotateCw,
  Ruler,
  ScanLine,
  Search,
  Send,
  SkipForward,
  X,
} from "lucide-react";
import type { BookDoc, CabinetDoc, LibraryMetaDoc } from "../../types.ts";
import {
  buildIdenticalCopyKey,
  getEffectiveShelfWidthCm,
  type CabinetCapacityDefaults,
} from "../../../shared/torah/cabinetCapacity.ts";
import { compressImageDataUrl, type CompressedCapture } from "../../lib/imageCompress.ts";
import { listenHebrewNumberOnce } from "../../lib/speechRecognition.ts";
import { useStrings } from "../../lib/stringsContext.tsx";
import { BarcodeScannerModal } from "../BarcodeScannerModal.tsx";

export type AuditStatusChoice = "standing" | "lying_top" | "missing";

interface DraftAuditBookItem {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  sub_series: string;
  volume: string;
  publisher: string;
  author: string;
  original_status: string;
  status_choice: AuditStatusChoice;
  added_from_mobile: boolean;
}

interface CaliperAnchorDraft {
  book_sync_id: string | null;
  barcode: string;
  title: string;
  sub_series: string;
  volume: string;
  publisher: string;
  thicknessMmText: string;
}

const formatAuditVolumeLabel = (raw: string): string => {
  const v = String(raw || "").trim();
  if (!v) return "";
  return /^(כרך|חלק|ספר|מסכת|שו\"ת|סימן)/.test(v) ? v : `כרך ${v}`;
};

interface ShelfAuditWizardProps {
  open: boolean;
  cabinets: CabinetDoc[];
  books: BookDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  onClose: () => void;
  onSendAudit: (params: {
    imageBase64: string;
    cabinetSyncId: string | null;
    cabinetCode: string;
    shelfNumber: number;
    reportedWidthCm: number;
    imageRotation: number;
    items: Array<{
      book_sync_id: string | null;
      barcode: string;
      title: string;
      volume?: string;
      publisher?: string;
      status_choice: AuditStatusChoice;
      added_from_mobile?: boolean;
    }>;
    caliperAnchors: Array<{
      book_sync_id: string | null;
      barcode: string;
      title: string;
      thickness_mm: number;
    }>;
  }) => Promise<string>;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("לא ניתן לקרוא את קובץ התמונה"));
    reader.readAsDataURL(file);
  });
}

function sortCabinetsNaturally(list: CabinetDoc[]): CabinetDoc[] {
  return [...list]
    .filter((c) => !c.deleted_at)
    .sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "he", { numeric: true }));
}

function cycleAuditChoice(current: AuditStatusChoice): AuditStatusChoice {
  if (current === "standing") return "lying_top";
  if (current === "lying_top") return "missing";
  return "standing";
}

export const ShelfAuditWizard: React.FC<ShelfAuditWizardProps> = ({
  open,
  cabinets,
  books,
  meta,
  connected,
  onClose,
  onSendAudit,
}) => {
  const { t } = useStrings();
  const activeCabinets = useMemo(() => sortCabinetsNaturally(cabinets), [cabinets]);
  const activeBooks = useMemo(() => books.filter((b) => !b.deleted_at), [books]);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedCabinetSyncId, setSelectedCabinetSyncId] = useState<string>("");
  const [shelfNumber, setShelfNumber] = useState<number>(1);
  const [netWidthText, setNetWidthText] = useState<string>("");
  const [isMeasuredWidth, setIsMeasuredWidth] = useState<boolean>(false);

  const [listeningTarget, setListeningTarget] = useState<"width" | number | null>(null);
  const [voiceBanner, setVoiceBanner] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const widthInputRef = useRef<HTMLInputElement | null>(null);
  const caliperInputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  const [draftItems, setDraftItems] = useState<DraftAuditBookItem[]>([]);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [addSearchQuery, setAddSearchQuery] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);

  const [photoCapture, setPhotoCapture] = useState<CompressedCapture | null>(null);
  const [photoRotation, setPhotoRotation] = useState<number>(0);
  const [processingPhoto, setProcessingPhoto] = useState<boolean>(false);
  const [caliperAnchors, setCaliperAnchors] = useState<CaliperAnchorDraft[]>([]);
  const [sending, setSending] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const selectedCabinet = useMemo(
    () => activeCabinets.find((c) => c.sync_id === selectedCabinetSyncId) || activeCabinets[0] || null,
    [activeCabinets, selectedCabinetSyncId]
  );

  useEffect(() => {
    if (!open) return;
    if (!selectedCabinetSyncId && activeCabinets.length > 0) {
      setSelectedCabinetSyncId(activeCabinets[0].sync_id);
      setShelfNumber(1);
    }
  }, [open, selectedCabinetSyncId, activeCabinets]);

  const capacityMeta: CabinetCapacityDefaults = useMemo(
    () => ({
      default_wall_thickness_cm: meta.default_wall_thickness_cm,
      default_shelf_thickness_cm: meta.default_shelf_thickness_cm,
      default_cabinet_height_cm: meta.default_cabinet_height_cm,
    }),
    [meta]
  );

  const hydrateShelfContext = useCallback(
    (cab: CabinetDoc | null, shelfNum: number) => {
      if (!cab) {
        setNetWidthText("");
        setIsMeasuredWidth(false);
        setDraftItems([]);
        return;
      }

      const eff = getEffectiveShelfWidthCm(cab, shelfNum, capacityMeta);
      setNetWidthText(eff.widthCm > 0 ? String(eff.widthCm) : "");
      setIsMeasuredWidth(eff.isMeasured);

      const onShelf = activeBooks
        .filter((b) => b.cabinet_sync_id === cab.sync_id && Number(b.shelf_number) === shelfNum)
        .sort((a, b) => {
          const sa = String(a.set_name || a.title || "");
          const sb = String(b.set_name || b.title || "");
          const c = sa.localeCompare(sb, "he");
          if (c !== 0) return c;
          return (Number(a.set_global_number) || 0) - (Number(b.set_global_number) || 0);
        });

      setDraftItems(
        onShelf.map((b) => {
          let initialChoice: AuditStatusChoice = "standing";
          if (b.status === "loaned" || b.status === "lost") {
            initialChoice = "missing";
          } else if (b.placement_orientation === "lying_top") {
            initialChoice = "lying_top";
          }
          return {
            book_sync_id: b.sync_id,
            barcode: String(b.barcode || ""),
            title: String(b.title || ""),
            sub_series: String(b.sub_series || ""),
            volume: String(b.volume || ""),
            publisher: String(b.publisher || ""),
            author: String(b.author || ""),
            original_status: String(b.status || "available"),
            status_choice: initialChoice,
            added_from_mobile: false,
          };
        })
      );
      setCaliperAnchors([]);
      setVoiceBanner(null);
    },
    [activeBooks, capacityMeta]
  );

  useEffect(() => {
    if (!open) return;
    hydrateShelfContext(selectedCabinet, shelfNumber);
  }, [open, selectedCabinet, shelfNumber, hydrateShelfContext]);

  const counts = useMemo(() => {
    let standing = 0;
    let lyingTop = 0;
    let missing = 0;
    for (const item of draftItems) {
      if (item.status_choice === "standing") standing++;
      else if (item.status_choice === "lying_top") lyingTop++;
      else missing++;
    }
    return { standing, lyingTop, missing };
  }, [draftItems]);

  const standingCandidates = useMemo(
    () => draftItems.filter((it) => it.status_choice === "standing"),
    [draftItems]
  );

  const identicalSiblingCountByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of standingCandidates) {
      const k = buildIdenticalCopyKey({
        title: item.title,
        volume: item.volume,
        publisher: item.publisher,
      });
      if (k) map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [standingCandidates]);

  const addSearchResults = useMemo(() => {
    const q = addSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const existingSyncIds = new Set(draftItems.map((d) => d.book_sync_id).filter(Boolean));
    const existingBarcodes = new Set(draftItems.map((d) => d.barcode).filter(Boolean));
    const out: BookDoc[] = [];
    for (const b of activeBooks) {
      if (existingSyncIds.has(b.sync_id) || (b.barcode && existingBarcodes.has(b.barcode))) continue;
      const hay = `${b.barcode} ${b.title} ${b.sub_series || ""} ${b.author} ${b.volume} ${b.set_name || ""}`.toLowerCase();
      if (hay.includes(q)) {
        out.push(b);
        if (out.length >= 20) break;
      }
    }
    return out;
  }, [addSearchQuery, activeBooks, draftItems]);

  const appendBookToShelfDraft = useCallback((book: BookDoc) => {
    setDraftItems((prev) => {
      if (prev.some((x) => x.book_sync_id === book.sync_id || (book.barcode && x.barcode === book.barcode))) {
        return prev.map((x) =>
          x.book_sync_id === book.sync_id ? { ...x, status_choice: "standing" } : x
        );
      }
      return [
        ...prev,
        {
          book_sync_id: book.sync_id,
          barcode: String(book.barcode || ""),
          title: String(book.title || ""),
          sub_series: String(book.sub_series || ""),
          volume: String(book.volume || ""),
          publisher: String(book.publisher || ""),
          author: String(book.author || ""),
          original_status: String(book.status || "available"),
          status_choice: "standing",
          added_from_mobile: true,
        },
      ];
    });
    setAddDrawerOpen(false);
    setAddSearchQuery("");
  }, []);

  const handleDetectedBarcode = useCallback(
    (code: string) => {
      setScannerOpen(false);
      const clean = code.trim();
      const matched = activeBooks.find(
        (b) => String(b.barcode || "").trim().toLowerCase() === clean.toLowerCase()
      );
      if (matched) {
        appendBookToShelfDraft(matched);
        setFeedback({ type: "ok", text: `הספר "${matched.title}" נוסף למדף.` });
      } else {
        setAddDrawerOpen(true);
        setAddSearchQuery(clean);
        setFeedback({ type: "err", text: `לא נמצא ספר בקטלוג עם ברקוד ${clean}.` });
      }
    },
    [activeBooks, appendBookToShelfDraft]
  );

  const handleVoiceForWidth = async () => {
    if (listeningTarget !== null) return;
    setVoiceBanner(null);
    setListeningTarget("width");
    try {
      const outcome = await listenHebrewNumberOnce("אמור את רוחב המדף בסנטימטרים (לדוגמה: תשעים וארבע וחצי)");
      if (outcome.ok) {
        if (outcome.parsedNumber != null && outcome.parsedNumber > 0) {
          setNetWidthText(String(outcome.parsedNumber));
          setVoiceBanner({
            kind: "ok",
            text: `זוהה: "${outcome.transcript}" ← ${outcome.parsedNumber} ס"מ`,
          });
        } else {
          setVoiceBanner({
            kind: "warn",
            text: `נקלט "${outcome.transcript}" אך לא זוהה כמספר — הקלד ידנית.`,
          });
          setTimeout(() => widthInputRef.current?.focus(), 60);
        }
      } else {
        setVoiceBanner({
          kind: "warn",
          text:
            outcome.reason === "unavailable" || outcome.reason === "denied"
              ? t("mobile.shelfAuditVoiceUnavailable")
              : outcome.message,
        });
        setTimeout(() => widthInputRef.current?.focus(), 60);
      }
    } finally {
      setListeningTarget(null);
    }
  };

  const handleVoiceForCaliper = async (anchorIndex: number) => {
    if (listeningTarget !== null) return;
    setVoiceBanner(null);
    setListeningTarget(anchorIndex);
    try {
      const outcome = await listenHebrewNumberOnce("אמור את עובי הספר במילימטרים (לדוגמה: עשרים ושמונה)");
      if (outcome.ok && outcome.parsedNumber != null && outcome.parsedNumber > 0) {
        setCaliperAnchors((prev) =>
          prev.map((a, idx) =>
            idx === anchorIndex ? { ...a, thicknessMmText: String(outcome.parsedNumber) } : a
          )
        );
        setVoiceBanner({
          kind: "ok",
          text: `זוהה: "${outcome.transcript}" ← ${outcome.parsedNumber} מ"מ`,
        });
      } else {
        setVoiceBanner({
          kind: "warn",
          text:
            !outcome.ok && (outcome.reason === "unavailable" || outcome.reason === "denied")
              ? t("mobile.shelfAuditVoiceUnavailable")
              : !outcome.ok
              ? outcome.message
              : `נקלט "${outcome.transcript}" — הקלד עובי במ"מ.`,
        });
        setTimeout(() => caliperInputRefs.current[anchorIndex]?.focus(), 60);
      }
    } finally {
      setListeningTarget(null);
    }
  };

  const processPickedPhoto = async (dataUrl: string, rotationOverride = 0) => {
    setProcessingPhoto(true);
    setFeedback(null);
    try {
      const compressed = await compressImageDataUrl(dataUrl, 760000, rotationOverride, {
        highResHorizontal: true,
      });
      setPhotoCapture(compressed);
      setPhotoRotation(rotationOverride);
    } catch (err: unknown) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "עיבוד התמונה נכשל",
      });
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleRotatePhoto = async (deltaDeg: number) => {
    if (!photoCapture) return;
    const nextRot = ((photoRotation + deltaDeg) % 360 + 360) % 360;
    setProcessingPhoto(true);
    try {
      const baked = await compressImageDataUrl(photoCapture.previewUrl, 760000, deltaDeg, {
        highResHorizontal: true,
      });
      setPhotoCapture(baked);
      setPhotoRotation(nextRot);
    } catch (err: unknown) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "סיבוב התמונה נכשל",
      });
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleTakePhoto = async () => {
    setFeedback(null);
    if (Capacitor.isNativePlatform()) {
      try {
        const photo = await Camera.getPhoto({
          quality: 90,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Camera,
        });
        if (photo.dataUrl) {
          await processPickedPhoto(photo.dataUrl, 0);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "";
        if (!msg.toLowerCase().includes("cancel")) {
          setFeedback({ type: "err", text: "לא ניתן לפתוח מצלמה — נסה בחירה מהגלריה." });
        }
      }
      return;
    }
    cameraInputRef.current?.click();
  };

  const handlePickGallery = async () => {
    setFeedback(null);
    if (Capacitor.isNativePlatform()) {
      try {
        const photo = await Camera.getPhoto({
          quality: 90,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });
        if (photo.dataUrl) {
          await processPickedPhoto(photo.dataUrl, 0);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "";
        if (!msg.toLowerCase().includes("cancel")) {
          setFeedback({ type: "err", text: "בחירת התמונה מהגלריה נכשלה." });
        }
      }
      return;
    }
    galleryInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await processPickedPhoto(dataUrl, 0);
    } catch (err: unknown) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "קריאת הקובץ נכשלה",
      });
    }
  };

  const toggleCaliperAnchorBook = (book: DraftAuditBookItem) => {
    setCaliperAnchors((prev) => {
      const existsIdx = prev.findIndex((a) => a.barcode === book.barcode && a.book_sync_id === book.book_sync_id);
      if (existsIdx >= 0) {
        return prev.filter((_, idx) => idx !== existsIdx);
      }
      if (prev.length >= 2) {
        return [
          prev[1],
          {
            book_sync_id: book.book_sync_id,
            barcode: book.barcode,
            title: book.title,
            sub_series: book.sub_series,
            volume: book.volume,
            publisher: book.publisher,
            thicknessMmText: "",
          },
        ];
      }
      return [
        ...prev,
        {
          book_sync_id: book.book_sync_id,
          barcode: book.barcode,
          title: book.title,
          sub_series: book.sub_series,
          volume: book.volume,
          publisher: book.publisher,
          thicknessMmText: "",
        },
      ];
    });
  };

  const parsedWidthNum = useMemo(() => {
    const n = Number(netWidthText.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : 0;
  }, [netWidthText]);

  const handleSend = async (advanceToNextShelf: boolean) => {
    if (!selectedCabinet || !photoCapture || parsedWidthNum <= 0) {
      setFeedback({ type: "err", text: "יש להזין רוחב מדף תקין ולצרף צילום חזיתי לפני השליחה." });
      return;
    }
    setSending(true);
    setFeedback(null);
    try {
      const validAnchors = caliperAnchors
        .map((a) => ({
          book_sync_id: a.book_sync_id,
          barcode: a.barcode,
          title: a.title,
          thickness_mm: Math.round(Number(a.thicknessMmText.replace(",", ".")) * 10) / 10,
        }))
        .filter((a) => Number.isFinite(a.thickness_mm) && a.thickness_mm > 0 && a.thickness_mm <= 400);

      await onSendAudit({
        imageBase64: photoCapture.base64,
        cabinetSyncId: selectedCabinet.sync_id,
        cabinetCode: selectedCabinet.code,
        shelfNumber,
        reportedWidthCm: parsedWidthNum,
        imageRotation: photoRotation,
        items: draftItems.map((d) => ({
          book_sync_id: d.book_sync_id,
          barcode: d.barcode,
          title: d.title,
          volume: d.volume || undefined,
          publisher: d.publisher || undefined,
          status_choice: d.status_choice,
          added_from_mobile: d.added_from_mobile || undefined,
        })),
        caliperAnchors: validAnchors,
      });

      setPhotoCapture(null);
      setPhotoRotation(0);
      setCaliperAnchors([]);

      const maxShelves = Math.max(1, Number(selectedCabinet.shelves_count || 1));
      if (advanceToNextShelf) {
        if (shelfNumber < maxShelves) {
          const nextNum = shelfNumber + 1;
          setShelfNumber(nextNum);
          setStep(1);
          setFeedback({
            type: "ok",
            text: `מדף ${shelfNumber} נשלח לדסקטופ! הוכן מדף ${nextNum} בארון ${selectedCabinet.code}.`,
          });
        } else {
          setStep(1);
          setFeedback({
            type: "ok",
            text: `מדף ${shelfNumber} (האחרון בארון ${selectedCabinet.code}) נשלח בהצלחה לדסקטופ!`,
          });
        }
      } else {
        setStep(1);
        setFeedback({
          type: "ok",
          text: `בדיקת מדף ${shelfNumber} בארון ${selectedCabinet.code} נשלחה לתור הכיול בדסקטופ.`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "השליחה לדסקטופ נכשלה — הנתונים נשמרו במסך לניסיון חוזר.",
      });
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  const maxShelves = Math.max(1, Number(selectedCabinet?.shelves_count || 1));

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--otzar-bg)] text-[var(--otzar-text)]">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3 py-2.5 shadow-xs">
        <div className="min-w-0">
          <h1 className="truncate text-base font-bold text-[var(--otzar-text)]">
            {t("mobile.shelfAuditTitle")}
          </h1>
          <p className="truncate text-xs text-[var(--otzar-text-muted)]">
            {step === 1
              ? t("mobile.shelfAuditStep1Title")
              : step === 2
              ? t("mobile.shelfAuditStep2Title")
              : t("mobile.shelfAuditStep3Title")}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            dir="ltr"
            className="rounded-lg bg-[var(--otzar-surface-alt)] px-2.5 py-1 text-xs font-bold tabular-nums text-[var(--otzar-accent)]"
          >
            {step} / 3
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור אשף בדיקת מדף"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5 max-w-2xl w-full mx-auto">
        {!connected && (
          <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>האפליקציה לא מחוברת כרגע לענן — ניתן לעבור על המדף אך השליחה לדסקטופ דורשת חיבור פעיל.</span>
          </div>
        )}

        {feedback && (
          <div
            className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-medium ${
              feedback.type === "ok"
                ? "border-emerald-300/70 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                : "border-rose-300/70 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {voiceBanner && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              voiceBanner.kind === "ok"
                ? "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                : "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
            }`}
          >
            {voiceBanner.text}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4">
              <label className="block text-xs font-bold text-[var(--otzar-text-muted)]">
                בחר ארון
              </label>
              {activeCabinets.length === 0 ? (
                <p className="rounded-xl bg-[var(--otzar-surface-alt)] p-3 text-xs text-[var(--otzar-text-muted)]">
                  לא נמצאו ארונות במאגר. בצע סנכרון מול הענן.
                </p>
              ) : (
                <select
                  value={selectedCabinet?.sync_id || ""}
                  onChange={(e) => {
                    setSelectedCabinetSyncId(e.target.value);
                    setShelfNumber(1);
                    setFeedback(null);
                  }}
                  className="min-h-[48px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-sm font-bold text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
                >
                  {activeCabinets.map((cab) => (
                    <option key={cab.sync_id} value={cab.sync_id}>
                      ארון {cab.code}
                      {cab.main_subject ? ` · ${cab.main_subject}` : ""}
                      {` (${cab.shelves_count || 1} מדפים)`}
                    </option>
                  ))}
                </select>
              )}

              {selectedCabinet && (
                <div className="space-y-2 pt-1">
                  <span className="block text-xs font-bold text-[var(--otzar-text-muted)]">
                    בחר מספר מדף (מלמעלה למטה)
                  </span>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                    {Array.from({ length: maxShelves }, (_, idx) => idx + 1).map((num) => {
                      const active = shelfNumber === num;
                      const eff = getEffectiveShelfWidthCm(selectedCabinet, num, capacityMeta);
                      const shelfBookCount = activeBooks.filter(
                        (b) => b.cabinet_sync_id === selectedCabinet.sync_id && Number(b.shelf_number) === num
                      ).length;
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => {
                            setShelfNumber(num);
                            setFeedback(null);
                          }}
                          className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition-all active:scale-95 ${
                            active
                              ? "border-[var(--otzar-accent)] bg-[var(--otzar-accent)] text-white shadow-xs"
                              : "border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-[var(--otzar-text)]"
                          }`}
                        >
                          <span className="text-sm font-extrabold tabular-nums">מדף {num}</span>
                          <span
                            className={`text-[10px] tabular-nums ${
                              active ? "text-white/90" : "text-[var(--otzar-text-muted)]"
                            }`}
                          >
                            {shelfBookCount} ספרים{eff.isMeasured ? " · מדוד" : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="shelf-audit-width-input"
                  className="flex items-center gap-1.5 text-sm font-bold text-[var(--otzar-text)]"
                >
                  <Ruler className="h-4 w-4 text-[var(--otzar-accent)]" />
                  <span>{t("mobile.shelfAuditNetWidthLabel")}</span>
                </label>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    isMeasuredWidth
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "bg-[var(--otzar-surface-alt)] text-[var(--otzar-text-muted)]"
                  }`}
                >
                  {isMeasuredWidth ? "נמדד למדף זה" : "ברירת מחדל מהארון"}
                </span>
              </div>

              <div className="flex items-stretch gap-2">
                <input
                  id="shelf-audit-width-input"
                  ref={widthInputRef}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={netWidthText}
                  onChange={(e) => setNetWidthText(e.target.value)}
                  placeholder="94.5"
                  className="min-h-[54px] min-w-0 flex-1 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 sm:px-4 text-center text-xl sm:text-2xl font-extrabold tabular-nums text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    void handleVoiceForWidth();
                  }}
                  disabled={listeningTarget !== null}
                  className={`flex min-h-[54px] shrink-0 items-center justify-center gap-1.5 sm:gap-2 rounded-2xl px-3 sm:px-4 text-xs sm:text-sm font-bold shadow-xs whitespace-nowrap active:scale-95 ${
                    listeningTarget === "width"
                      ? "bg-rose-600 text-white animate-pulse"
                      : "bg-[var(--otzar-accent)] text-white"
                  }`}
                >
                  <Mic className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
                  <span>
                    {listeningTarget === "width"
                      ? t("mobile.shelfAuditVoiceListening")
                      : t("mobile.shelfAuditVoiceButton")}
                  </span>
                </button>
              </div>
              <p className="text-[11px] text-[var(--otzar-text-muted)]">
                ניתן להקליט בעברית (למשל: &quot;תשעים וארבע וחצי&quot; ← 94.5) או לתקן מספרית כשהארון אינו ישר לחלוטין.
              </p>
            </section>
          </div>
        )}

        {step === 2 && selectedCabinet && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3.5 py-2.5 text-xs">
              <div className="font-bold text-[var(--otzar-text)]">
                ארון {selectedCabinet.code} · מדף {shelfNumber} · {parsedWidthNum} ס&quot;מ
              </div>
              <div className="flex items-center gap-2.5 tabular-nums font-semibold">
                <span className="text-emerald-700 dark:text-emerald-300">עומדים: {counts.standing}</span>
                <span className="text-amber-700 dark:text-amber-300">שוכבים: {counts.lyingTop}</span>
                <span className="text-[var(--otzar-text-muted)]">לא כאן: {counts.missing}</span>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAddDrawerOpen((v) => !v)}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-2xl border border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] px-3 text-sm font-bold text-[var(--otzar-accent)] active:scale-95"
              >
                <Plus className="h-4 w-4" />
                <span>{t("mobile.shelfAuditAddBookBtn")}</span>
              </button>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                aria-label="סרוק ברקוד ספר להוספה למדף"
                className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-4 text-sm font-bold text-[var(--otzar-text)] active:scale-95"
              >
                <ScanLine className="h-4 w-4 text-[var(--otzar-accent)]" />
                <span>סרוק</span>
              </button>
            </div>

            {addDrawerOpen && (
              <div className="space-y-2 rounded-2xl border border-[var(--otzar-accent)]/50 bg-[var(--otzar-surface)] p-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--otzar-text-muted)]" />
                  <input
                    type="text"
                    value={addSearchQuery}
                    onChange={(e) => setAddSearchQuery(e.target.value)}
                    placeholder="חפש לפי שם ספר, מחבר או ברקוד..."
                    className="min-h-[44px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] pl-3 pr-9 text-sm text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
                  />
                </div>
                {addSearchQuery.trim() && (
                  <div className="max-h-52 divide-y divide-[var(--otzar-border-muted)] overflow-y-auto rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                    {addSearchResults.length === 0 ? (
                      <p className="p-3 text-center text-xs text-[var(--otzar-text-muted)]">
                        לא נמצאו ספרים תואמים בקטלוג
                      </p>
                    ) : (
                      addSearchResults.map((b) => (
                        <button
                          key={b.sync_id}
                          type="button"
                          onClick={() => appendBookToShelfDraft(b)}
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
                                  {formatAuditVolumeLabel(b.volume)}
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
              </div>
            )}

            {draftItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-6 text-center text-xs text-[var(--otzar-text-muted)]">
                אין ספרים רשומים כרגע על מדף {shelfNumber} בארון {selectedCabinet.code}. ניתן להוסיף ספרים מהקטלוג או להמשיך לצילום.
              </div>
            ) : (
              <div className="space-y-2">
                {draftItems.map((item) => {
                  const statusLabel =
                    item.status_choice === "standing"
                      ? t("mobile.shelfAuditStatusStanding")
                      : item.status_choice === "lying_top"
                      ? t("mobile.shelfAuditStatusLyingTop")
                      : t("mobile.shelfAuditStatusMissing");
                  const pillCls =
                    item.status_choice === "standing"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : item.status_choice === "lying_top"
                      ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                      : "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";

                  return (
                    <div
                      key={item.book_sync_id || item.barcode}
                      className="space-y-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-3"
                    >
                      <p className="text-sm font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                        {item.title}
                      </p>
                      <div className="flex items-end justify-between gap-2.5">
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                          {item.sub_series && (
                            <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                              {item.sub_series}
                            </span>
                          )}
                          {item.volume && (
                            <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                              {formatAuditVolumeLabel(item.volume)}
                            </span>
                          )}
                          <span dir="ltr" className="rounded-md bg-[var(--otzar-bg)] px-1.5 py-0.5 font-mono font-semibold text-[var(--otzar-text)]">
                            {item.barcode}
                          </span>
                          {item.publisher && <span>· {item.publisher}</span>}
                          {item.original_status === "loaned" && (
                            <span className="font-semibold text-amber-700 dark:text-amber-300">· מושאל במערכת</span>
                          )}
                          {item.added_from_mobile && (
                            <span className="font-semibold text-[var(--otzar-accent)]">· נוסף בסריקה</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftItems((prev) =>
                              prev.map((x) =>
                                x.book_sync_id === item.book_sync_id && x.barcode === item.barcode
                                  ? { ...x, status_choice: cycleAuditChoice(x.status_choice) }
                                  : x
                              )
                            );
                          }}
                          className={`min-h-[40px] min-w-[88px] shrink-0 rounded-xl border px-3 text-xs font-extrabold transition-transform active:scale-95 ${pillCls}`}
                        >
                          {statusLabel}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {step === 3 && selectedCabinet && (
          <div className="space-y-4">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFileChange}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
            />

            <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[var(--otzar-text)]">
                  צילום חזיתי של המדף
                </h2>
                <span className="text-xs font-semibold tabular-nums text-[var(--otzar-text-muted)]">
                  ארון {selectedCabinet.code} · מדף {shelfNumber}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={processingPhoto || sending}
                  onClick={() => {
                    void handleTakePhoto();
                  }}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-3 text-sm font-bold text-white shadow-xs active:scale-95 disabled:opacity-50"
                >
                  <CameraIcon className="h-5 w-5" />
                  <span>{photoCapture ? "צלם מחדש" : "צלם מדף"}</span>
                </button>
                <button
                  type="button"
                  disabled={processingPhoto || sending}
                  onClick={() => {
                    void handlePickGallery();
                  }}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-sm font-bold text-[var(--otzar-text)] active:scale-95 disabled:opacity-50"
                >
                  <ImagePlus className="h-5 w-5 text-[var(--otzar-accent)]" />
                  <span>בחר מגלריה</span>
                </button>
              </div>

              {photoCapture && (
                <div className="space-y-2">
                  <div className="overflow-hidden rounded-xl border border-[var(--otzar-border-muted)] bg-black/5">
                    <img
                      src={photoCapture.previewUrl}
                      alt="תמונת מדף לכיול"
                      className="max-h-64 w-full object-contain"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={processingPhoto}
                        onClick={() => {
                          void handleRotatePhoto(-90);
                        }}
                        className="flex min-h-[42px] items-center gap-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-xs font-bold active:scale-95"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>סובב שמאלה</span>
                      </button>
                      <button
                        type="button"
                        disabled={processingPhoto}
                        onClick={() => {
                          void handleRotatePhoto(90);
                        }}
                        className="flex min-h-[42px] items-center gap-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-xs font-bold active:scale-95"
                      >
                        <RotateCw className="h-4 w-4" />
                        <span>סובב ימינה</span>
                      </button>
                    </div>
                    <span className="text-[11px] font-semibold tabular-nums text-[var(--otzar-text-muted)]">
                      {Math.round(photoCapture.byteSize / 1024)} KB
                    </span>
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] p-4">
              <div>
                <h2 className="text-sm font-bold text-[var(--otzar-text)]">
                  עוגן קליבר אופציונלי (1–2 ספרים עומדים במ&quot;מ)
                </h2>
                <p className="mt-0.5 text-[11px] text-[var(--otzar-text-muted)]">
                  מדוד ספר אחד או שניים בקליבר כדי להשוות קנה מידה מדויק ולסנכרן עותקים זהים על המדף.
                </p>
              </div>

              {standingCandidates.length > 0 && (
                <div className="max-h-56 overflow-y-auto divide-y divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  {standingCandidates.map((bk) => {
                    const selected = caliperAnchors.some(
                      (a) => a.barcode === bk.barcode && a.book_sync_id === bk.book_sync_id
                    );
                    const copyKey = buildIdenticalCopyKey({
                      title: bk.title,
                      volume: bk.volume,
                      publisher: bk.publisher,
                    });
                    const copyCount = copyKey ? identicalSiblingCountByKey.get(copyKey) || 1 : 1;
                    return (
                      <button
                        key={bk.book_sync_id || bk.barcode}
                        type="button"
                        onClick={() => toggleCaliperAnchorBook(bk)}
                        className={`flex w-full items-start justify-between gap-2.5 px-3 py-2.5 text-right text-xs ${
                          selected ? "bg-[var(--otzar-accent-soft)]" : ""
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                            {bk.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                            {bk.sub_series && (
                              <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                                {bk.sub_series}
                              </span>
                            )}
                            {bk.volume && (
                              <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                                {formatAuditVolumeLabel(bk.volume)}
                              </span>
                            )}
                            <span dir="ltr" className="font-mono font-semibold text-[var(--otzar-text)]">
                              {bk.barcode}
                            </span>
                            {copyCount > 1 && <span>· {copyCount} עותקים זהים</span>}
                          </div>
                        </div>
                        <span className="shrink-0 pt-0.5 font-bold text-[var(--otzar-accent)]">
                          {selected ? "נבחר ✓" : "בחר לעוגן"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {caliperAnchors.map((anchor, idx) => (
                <div
                  key={`${anchor.barcode}-${idx}`}
                  className="space-y-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-bold leading-snug text-[var(--otzar-text)] whitespace-normal break-words">
                        {anchor.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--otzar-text-muted)]">
                        {anchor.sub_series && (
                          <span className="rounded-md border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-1.5 py-0.5 font-medium text-[var(--otzar-text)]">
                            {anchor.sub_series}
                          </span>
                        )}
                        {anchor.volume && (
                          <span className="rounded-md bg-[var(--otzar-accent-soft)] px-1.5 py-0.5 font-bold text-[var(--otzar-accent)]">
                            {formatAuditVolumeLabel(anchor.volume)}
                          </span>
                        )}
                        <span dir="ltr" className="font-mono font-semibold text-[var(--otzar-text)]">
                          {anchor.barcode}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCaliperAnchors((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="shrink-0 text-xs font-semibold text-rose-600"
                    >
                      הסר
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={(el) => {
                        caliperInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={anchor.thicknessMmText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCaliperAnchors((prev) =>
                          prev.map((a, i) => (i === idx ? { ...a, thicknessMmText: val } : a))
                        );
                      }}
                      placeholder="עובי במ״מ (למשל 28.5)"
                      className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3 text-center text-sm sm:text-base font-bold tabular-nums outline-none focus:border-[var(--otzar-accent)]"
                    />
                    <button
                      type="button"
                      disabled={listeningTarget !== null}
                      onClick={() => {
                        void handleVoiceForCaliper(idx);
                      }}
                      aria-label="הקלט עובי קליבר בקול"
                      className={`flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 sm:px-3.5 text-xs font-bold text-white whitespace-nowrap active:scale-95 ${
                        listeningTarget === idx ? "bg-rose-600 animate-pulse" : "bg-[var(--otzar-accent)]"
                      }`}
                    >
                      <Mic className="h-4 w-4 shrink-0" />
                      <span>דיבור</span>
                    </button>
                  </div>
                </div>
              ))}
            </section>
          </div>
        )}
      </div>

      <footer className="border-t border-[var(--otzar-border-muted)] bg-[var(--otzar-surface)] px-3.5 py-3">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          {step === 1 && (
            <button
              type="button"
              disabled={!selectedCabinet || parsedWidthNum <= 0}
              onClick={() => {
                setFeedback(null);
                setStep(2);
              }}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-4 text-base font-bold text-white shadow-sm active:scale-95 disabled:opacity-45"
            >
              <span>המשך לאימות ספרים ({draftItems.length})</span>
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}

          {step === 2 && (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-4 text-sm font-bold active:scale-95"
              >
                <ArrowRight className="h-4 w-4" />
                <span>חזור</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setStep(3);
                }}
                className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-4 text-base font-bold text-white shadow-sm active:scale-95"
              >
                <span>{t("mobile.shelfAuditContinueToPhoto")}</span>
                <ArrowLeft className="h-5 w-5" />
              </button>
            </>
          )}

          {step === 3 && (
            <>
              <button
                type="button"
                disabled={sending}
                onClick={() => setStep(2)}
                className="flex min-h-[52px] items-center justify-center gap-1 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-sm font-bold active:scale-95 disabled:opacity-45"
              >
                <ArrowRight className="h-4 w-4" />
                <span>חזור</span>
              </button>
              <button
                type="button"
                disabled={sending || processingPhoto || !connected || !photoCapture}
                onClick={() => {
                  void handleSend(false);
                }}
                className="flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[var(--otzar-accent)] px-3 text-sm font-bold text-white shadow-sm active:scale-95 disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
                <span>{sending ? "שולח..." : t("mobile.shelfAuditSendToDesktop")}</span>
              </button>
              <button
                type="button"
                disabled={sending || processingPhoto || !connected || !photoCapture}
                onClick={() => {
                  void handleSend(true);
                }}
                className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl border border-[var(--otzar-accent)] bg-[var(--otzar-accent-soft)] px-3 text-xs font-extrabold text-[var(--otzar-accent)] active:scale-95 disabled:opacity-45"
              >
                <SkipForward className="h-4 w-4" />
                <span>{t("mobile.shelfAuditNextShelfBtn")}</span>
              </button>
            </>
          )}
        </div>
      </footer>

      <BarcodeScannerModal
        open={scannerOpen}
        title="סריקת ברקוד ספר למדף"
        onDetected={handleDetectedBarcode}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
};
