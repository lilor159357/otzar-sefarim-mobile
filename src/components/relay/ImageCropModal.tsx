import React, { useEffect, useRef, useState } from "react";
import { Check, Crop, RotateCcw, X } from "lucide-react";
import { BACK_PRIORITY, useAndroidBackLayer } from "../../lib/androidBackButton.ts";

export interface MobileCropResult {
  dataUrl: string;
  width: number;
  height: number;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move" | "draw";

interface ImageCropModalProps {
  open: boolean;
  imageSrc: string;
  title?: string;
  subtitle?: string;
  maxOutputDim?: number;
  jpegQuality?: number;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (result: MobileCropResult) => Promise<void> | void;
}

const DEFAULT_CROP: CropRect = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
const MIN_FRAC = 0.05;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const ImageCropModal: React.FC<ImageCropModalProps> = ({
  open,
  imageSrc,
  title = "חיתוך תמונה",
  subtitle = "גרור את הפינות כדי להשאיר רק את הספרים הרצויים",
  maxOutputDim = 1800,
  jpegQuality = 0.92,
  busy = false,
  onClose,
  onConfirm,
}) => {
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);

  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 320, h: 420 });
  const [crop, setCrop] = useState<CropRect>(DEFAULT_CROP);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  useAndroidBackLayer(open, BACK_PRIORITY.DIALOG_OR_MODAL, () => {
    if (!busy && !processing) onClose();
    return true;
  });

  useEffect(() => {
    if (!open || !imageSrc) return;
    setCrop(DEFAULT_CROP);
    setLoadErr(null);
    setNatSize(null);
    loadedImgRef.current = null;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedImgRef.current = img;
      setNatSize({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
    };
    img.onerror = () => {
      if (!cancelled) setLoadErr("לא ניתן לטעון את התמונה לחיתוך");
    };
    img.src = imageSrc;
    return () => {
      cancelled = true;
    };
  }, [open, imageSrc]);

  useEffect(() => {
    if (!open) return;
    const el = stageWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 60 && rect.height > 60) {
        setBoxSize({ w: Math.floor(rect.width - 16), h: Math.floor(rect.height - 16) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  if (!open) return null;

  const natW = natSize?.w || 1;
  const natH = natSize?.h || 1;
  const fitScale = natSize ? Math.min(boxSize.w / natW, boxSize.h / natH) : 1;
  const drawW = Math.max(80, Math.round(natW * fitScale));
  const drawH = Math.max(80, Math.round(natH * fitScale));

  const outPxW = Math.max(1, Math.round(crop.w * natW));
  const outPxH = Math.max(1, Math.round(crop.h * natH));

  const beginDrag = (e: React.PointerEvent, handle: DragHandle) => {
    const ov = overlayRef.current;
    if (!ov) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = ov.getBoundingClientRect();
    const px = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const py = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);

    const effectiveHandle: DragHandle =
      handle === "move" && crop.w >= 0.99 && crop.h >= 0.99 ? "draw" : handle;

    dragRef.current = {
      handle: effectiveHandle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      anchorX: px,
      anchorY: py,
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const ov = overlayRef.current;
    if (!d || !ov) return;
    e.preventDefault();
    const rect = ov.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const dx = (e.clientX - d.startX) / w;
    const dy = (e.clientY - d.startY) / h;
    const sc = d.startCrop;

    if (d.handle === "draw") {
      const curX = clamp((e.clientX - rect.left) / w, 0, 1);
      const curY = clamp((e.clientY - rect.top) / h, 0, 1);
      const nx = Math.min(d.anchorX, curX);
      const ny = Math.min(d.anchorY, curY);
      const nw = Math.max(MIN_FRAC, Math.abs(curX - d.anchorX));
      const nh = Math.max(MIN_FRAC, Math.abs(curY - d.anchorY));
      setCrop({
        x: clamp(nx, 0, 1 - MIN_FRAC),
        y: clamp(ny, 0, 1 - MIN_FRAC),
        w: Math.min(nw, 1 - clamp(nx, 0, 1 - MIN_FRAC)),
        h: Math.min(nh, 1 - clamp(ny, 0, 1 - MIN_FRAC)),
      });
      return;
    }

    if (d.handle === "move") {
      setCrop({
        ...sc,
        x: clamp(sc.x + dx, 0, 1 - sc.w),
        y: clamp(sc.y + dy, 0, 1 - sc.h),
      });
      return;
    }

    let left = sc.x;
    let top = sc.y;
    let right = sc.x + sc.w;
    let bottom = sc.y + sc.h;

    if (d.handle.includes("w")) left = clamp(sc.x + dx, 0, right - MIN_FRAC);
    if (d.handle.includes("e")) right = clamp(sc.x + sc.w + dx, left + MIN_FRAC, 1);
    if (d.handle.includes("n")) top = clamp(sc.y + dy, 0, bottom - MIN_FRAC);
    if (d.handle.includes("s")) bottom = clamp(sc.y + sc.h + dy, top + MIN_FRAC, 1);

    setCrop({
      x: left,
      y: top,
      w: Math.max(MIN_FRAC, right - left),
      h: Math.max(MIN_FRAC, bottom - top),
    });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleConfirm = async () => {
    const img = loadedImgRef.current;
    if (!img || !natSize || busy || processing) return;
    setProcessing(true);
    try {
      const sx = Math.max(0, Math.round(crop.x * natSize.w));
      const sy = Math.max(0, Math.round(crop.y * natSize.h));
      const sw = Math.max(8, Math.min(natSize.w - sx, Math.round(crop.w * natSize.w)));
      const sh = Math.max(8, Math.min(natSize.h - sy, Math.round(crop.h * natSize.h)));

      const scale = Math.min(1, maxOutputDim / Math.max(sw, sh));
      const tw = Math.max(1, Math.round(sw * scale));
      const th = Math.max(1, Math.round(sh * scale));

      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);

      const dataUrl = canvas.toDataURL("image/jpeg", jpegQuality);
      await onConfirm({ dataUrl, width: tw, height: th });
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : "שגיאה בחיתוך התמונה");
    } finally {
      setProcessing(false);
    }
  };

  const handles: Array<{ id: DragHandle; pos: string }> = [
    { id: "nw", pos: "-top-4 -left-4" },
    { id: "n", pos: "-top-4 left-1/2 -translate-x-1/2" },
    { id: "ne", pos: "-top-4 -right-4" },
    { id: "e", pos: "top-1/2 -translate-y-1/2 -right-4" },
    { id: "se", pos: "-bottom-4 -right-4" },
    { id: "s", pos: "-bottom-4 left-1/2 -translate-x-1/2" },
    { id: "sw", pos: "-bottom-4 -left-4" },
    { id: "w", pos: "top-1/2 -translate-y-1/2 -left-4" },
  ];

  const isDisabled = busy || processing || !natSize;

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950 text-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-white/10 bg-slate-900">
        <div className="min-w-0">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Crop className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">{title}</span>
          </h3>
          <p className="text-[11px] text-slate-300 truncate">{subtitle}</p>
        </div>
        <button
          type="button"
          disabled={busy || processing}
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white disabled:opacity-40"
          aria-label="סגור"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        ref={stageWrapRef}
        dir="ltr"
        className="flex-1 min-h-0 flex items-center justify-center p-2 overflow-hidden touch-none select-none"
      >
        {loadErr ? (
          <div className="text-xs text-rose-400 px-4 text-center">{loadErr}</div>
        ) : !natSize ? (
          <div className="text-xs text-slate-300">טוען תמונה...</div>
        ) : (
          <div
            ref={overlayRef}
            onPointerDown={(e) => beginDrag(e, "draw")}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={{ width: `${drawW}px`, height: `${drawH}px` }}
            className="relative touch-none select-none shrink-0"
          >
            <img
              src={imageSrc}
              alt="תמונה לחיתוך"
              draggable={false}
              className="w-full h-full object-fill pointer-events-none select-none block"
            />

            <div
              className="absolute left-0 right-0 top-0 bg-black/65 pointer-events-none"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="absolute left-0 right-0 bottom-0 bg-black/65 pointer-events-none"
              style={{ height: `${Math.max(0, 1 - crop.y - crop.h) * 100}%` }}
            />
            <div
              className="absolute left-0 bg-black/65 pointer-events-none"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.h * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="absolute right-0 bg-black/65 pointer-events-none"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.h * 100}%`,
                width: `${Math.max(0, 1 - crop.x - crop.w) * 100}%`,
              }}
            />

            <div
              onPointerDown={(e) => beginDrag(e, "move")}
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
              }}
              className="absolute border-2 border-amber-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)] touch-none"
            >
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/30 pointer-events-none" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/30 pointer-events-none" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/30 pointer-events-none" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/30 pointer-events-none" />

              {handles.map((h) => (
                <div
                  key={h.id}
                  onPointerDown={(e) => beginDrag(e, h.id)}
                  className={`absolute ${h.pos} w-8 h-8 flex items-center justify-center touch-none`}
                >
                  <div className="w-4 h-4 rounded-full bg-amber-400 border-2 border-slate-950 shadow" />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="px-3 py-3 border-t border-white/10 bg-slate-900 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <button
            type="button"
            disabled={isDisabled}
            onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-white font-medium disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            תמונה מלאה
          </button>
          {natSize && (
            <span className="tabular-nums">
              {outPxW}×{outPxH} px
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy || processing}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-white/20 bg-white/5 text-xs font-semibold text-white disabled:opacity-40"
          >
            ביטול
          </button>
          <button
            type="button"
            disabled={isDisabled}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold disabled:opacity-40"
          >
            <Check className="w-4 h-4" />
            <span>{processing || busy ? "חותך..." : "אשר חיתוך"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
