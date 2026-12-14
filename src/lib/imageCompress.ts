import type { RelayQualityProfile } from "./relayQualityPref.ts";

export type RelaySlotKind = "standard" | "shelf-title" | "shelf-spine";

export interface CompressionStep {
  maxDim: number;
  quality: number;
}

export interface CompressionPlan {
  slot: RelaySlotKind;
  profile: RelayQualityProfile;
  highResHorizontal: boolean;
  maxBytesB64: number;
  steps: CompressionStep[];
}

export interface CompressedCapture {
  base64: string;
  previewUrl: string;
  byteSize: number;
  rotation?: number;
  slot?: RelaySlotKind;
  highResHorizontal?: boolean;
  /** Capped <= 3200px @ 0.94 working source kept in memory before crop/rotate/send to protect WebView RAM and prevent double compression */
  workingPreviewUrl?: string;
}

/** Safety limit for raw working copy held in Android WebView memory prior to crop/rotate */
export const WORKING_SOURCE_MAX_DIM = 3200;
export const WORKING_SOURCE_JPEG_QUALITY = 0.94;

const STANDARD_STEPS_SMART: CompressionStep[] = [
  { maxDim: 2000, quality: 0.88 },
  { maxDim: 1800, quality: 0.84 },
  { maxDim: 1560, quality: 0.78 },
  { maxDim: 1360, quality: 0.72 },
  { maxDim: 1180, quality: 0.64 },
  { maxDim: 960, quality: 0.54 },
];

const SHELF_TITLE_STEPS_SMART: CompressionStep[] = [
  { maxDim: 2000, quality: 0.88 },
  { maxDim: 1760, quality: 0.84 },
  { maxDim: 1520, quality: 0.78 },
  { maxDim: 1320, quality: 0.70 },
  { maxDim: 1120, quality: 0.62 },
  { maxDim: 920, quality: 0.52 },
];

const SHELF_SPINE_STEPS_SMART: CompressionStep[] = [
  { maxDim: 3000, quality: 0.90 },
  { maxDim: 2600, quality: 0.88 },
  { maxDim: 2200, quality: 0.84 },
  { maxDim: 1920, quality: 0.80 },
  { maxDim: 1680, quality: 0.74 },
  { maxDim: 1440, quality: 0.66 },
  { maxDim: 1200, quality: 0.56 },
];

const STANDARD_STEPS_ULTRA: CompressionStep[] = [
  { maxDim: 2400, quality: 0.90 },
  { maxDim: 2100, quality: 0.86 },
  { maxDim: 1840, quality: 0.82 },
  { maxDim: 1600, quality: 0.76 },
  { maxDim: 1360, quality: 0.68 },
  { maxDim: 1120, quality: 0.58 },
];

const SHELF_SPINE_STEPS_ULTRA: CompressionStep[] = [
  { maxDim: 3200, quality: 0.92 },
  { maxDim: 2900, quality: 0.90 },
  { maxDim: 2600, quality: 0.88 },
  { maxDim: 2200, quality: 0.84 },
  { maxDim: 1920, quality: 0.78 },
  { maxDim: 1680, quality: 0.72 },
];

const STANDARD_STEPS_ECONOMY: CompressionStep[] = [
  { maxDim: 1400, quality: 0.80 },
  { maxDim: 1240, quality: 0.72 },
  { maxDim: 1080, quality: 0.64 },
  { maxDim: 920, quality: 0.54 },
  { maxDim: 760, quality: 0.44 },
  { maxDim: 600, quality: 0.36 },
];

const SHELF_SPINE_STEPS_ECONOMY: CompressionStep[] = [
  { maxDim: 2000, quality: 0.80 },
  { maxDim: 1760, quality: 0.74 },
  { maxDim: 1520, quality: 0.68 },
  { maxDim: 1280, quality: 0.60 },
  { maxDim: 1040, quality: 0.52 },
  { maxDim: 840, quality: 0.42 },
];

export function getCompressionPlan(
  slot: RelaySlotKind = "standard",
  profile: RelayQualityProfile = "auto_smart"
): CompressionPlan {
  if (profile === "ultra_sharp") {
    if (slot === "shelf-spine") {
      return {
        slot,
        profile,
        highResHorizontal: true,
        maxBytesB64: 3_100_000,
        steps: SHELF_SPINE_STEPS_ULTRA,
      };
    }
    return {
      slot,
      profile,
      highResHorizontal: false,
      maxBytesB64: slot === "shelf-title" ? 1_300_000 : 1_450_000,
      steps: STANDARD_STEPS_ULTRA,
    };
  }

  if (profile === "economy") {
    if (slot === "shelf-spine") {
      return {
        slot,
        profile,
        highResHorizontal: true,
        maxBytesB64: 700_000,
        steps: SHELF_SPINE_STEPS_ECONOMY,
      };
    }
    return {
      slot,
      profile,
      highResHorizontal: false,
      maxBytesB64: slot === "shelf-title" ? 380_000 : 420_000,
      steps: STANDARD_STEPS_ECONOMY,
    };
  }

  if (slot === "shelf-spine") {
    return {
      slot,
      profile: "auto_smart",
      highResHorizontal: true,
      maxBytesB64: 2_350_000,
      steps: SHELF_SPINE_STEPS_SMART,
    };
  }
  if (slot === "shelf-title") {
    return {
      slot,
      profile: "auto_smart",
      highResHorizontal: false,
      maxBytesB64: 850_000,
      steps: SHELF_TITLE_STEPS_SMART,
    };
  }
  return {
    slot: "standard",
    profile: "auto_smart",
    highResHorizontal: false,
    maxBytesB64: 950_000,
    steps: STANDARD_STEPS_SMART,
  };
}

export function resolveBatchItemCompressionPlan(params: {
  item: Pick<CompressedCapture, "slot" | "highResHorizontal">;
  index: number;
  safeTitleCount: number;
  isShelfSet: boolean;
  profile: RelayQualityProfile;
}): CompressionPlan {
  const isSpine = Boolean(
    params.item.highResHorizontal ||
      params.item.slot === "shelf-spine" ||
      (params.isShelfSet && params.index >= params.safeTitleCount)
  );
  const slot: RelaySlotKind = isSpine
    ? "shelf-spine"
    : params.item.slot || (params.isShelfSet ? "shelf-title" : "standard");
  return getCompressionPlan(slot, params.profile);
}

function loadImageElement(dataUrlOrBlobUrl: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      el.onload = null;
      el.onerror = null;
      try {
        el.src = "";
      } catch {}
      reject(new Error("פג הזמן לטעינת התמונה — נסה תמונה קטנה יותר או צלם מחדש"));
    }, 15000);
    el.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(el);
    };
    el.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error("לא ניתן לטעון את התמונה שצולמה"));
    };
    el.src = dataUrlOrBlobUrl;
  });
}

function drawRotatedToCanvas(
  img: HTMLImageElement,
  maxDim: number,
  rotation: number,
  quality: number
): string {
  const normRot = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  const isRotated90or270 = normRot === 90 || normRot === 270;
  const origW = img.naturalWidth || img.width || 1;
  const origH = img.naturalHeight || img.height || 1;
  const ratio = Math.min(1, maxDim / Math.max(origW, origH));
  const drawW = Math.max(1, Math.round(origW * ratio));
  const drawH = Math.max(1, Math.round(origH * ratio));

  const canvas = document.createElement("canvas");
  canvas.width = isRotated90or270 ? drawH : drawW;
  canvas.height = isRotated90or270 ? drawW : drawH;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("שגיאת עיבוד גרפי של התמונה");

    if (normRot === 90) {
      ctx.translate(canvas.width, 0);
      ctx.rotate((90 * Math.PI) / 180);
    } else if (normRot === 180) {
      ctx.translate(canvas.width, canvas.height);
      ctx.rotate((180 * Math.PI) / 180);
    } else if (normRot === 270) {
      ctx.translate(0, canvas.height);
      ctx.rotate((270 * Math.PI) / 180);
    }
    ctx.drawImage(img, 0, 0, drawW, drawH);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function prepareWorkingSourceDataUrl(
  dataUrlOrBlobUrl: string,
  rotation = 0
): Promise<string> {
  const normRot = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  const img = await loadImageElement(dataUrlOrBlobUrl);
  const origW = img.naturalWidth || img.width || 1;
  const origH = img.naturalHeight || img.height || 1;
  if (
    normRot === 0 &&
    Math.max(origW, origH) <= WORKING_SOURCE_MAX_DIM &&
    dataUrlOrBlobUrl.startsWith("data:image/jpeg") &&
    dataUrlOrBlobUrl.length <= 4_200_000
  ) {
    return dataUrlOrBlobUrl;
  }
  return drawRotatedToCanvas(img, WORKING_SOURCE_MAX_DIM, normRot, WORKING_SOURCE_JPEG_QUALITY);
}

export async function compressImageDataUrl(
  dataUrlOrBlobUrl: string,
  maxBytesB64 = 950_000,
  rotation = 0,
  options?: { highResHorizontal?: boolean; customSteps?: CompressionStep[]; slot?: RelaySlotKind }
): Promise<CompressedCapture> {
  const img = await loadImageElement(dataUrlOrBlobUrl);
  const steps =
    options?.customSteps && options.customSteps.length > 0
      ? options.customSteps
      : options?.highResHorizontal
      ? SHELF_SPINE_STEPS_SMART
      : STANDARD_STEPS_SMART;

  const normRot = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;

  let bestResult: CompressedCapture | null = null;
  for (const step of steps) {
    const jpegDataUrl = drawRotatedToCanvas(img, step.maxDim, normRot, step.quality);
    const b64 = jpegDataUrl.includes(",") ? jpegDataUrl.split(",")[1] : jpegDataUrl;

    bestResult = {
      base64: b64,
      previewUrl: jpegDataUrl,
      byteSize: Math.round((b64.length * 3) / 4),
      rotation: normRot,
      slot: options?.slot ?? (options?.highResHorizontal ? "shelf-spine" : undefined),
      highResHorizontal: Boolean(options?.highResHorizontal),
    };

    if (b64.length <= maxBytesB64) {
      return bestResult;
    }
  }

  if (bestResult) return bestResult;
  throw new Error("לא ניתן לכווץ את התמונה");
}

export type CompressBatchOptions = {
  profile?: RelayQualityProfile;
  isShelfSet?: boolean;
  titleCount?: number;
  maxTotalB64Chars?: number;
};

export async function compressBatchForRelay(
  captures: CompressedCapture[],
  maxTotalB64CharsOrOptions: number | CompressBatchOptions = 750_000,
  titleCountArg = 1
): Promise<{ mainBase64: string; extraBase64s: string[] }> {
  if (captures.length === 0) {
    throw new Error("אין תמונות לשליחה");
  }

  const opts: CompressBatchOptions =
    typeof maxTotalB64CharsOrOptions === "number"
      ? { maxTotalB64Chars: maxTotalB64CharsOrOptions, titleCount: titleCountArg }
      : maxTotalB64CharsOrOptions;

  const profile: RelayQualityProfile = opts.profile ?? "auto_smart";
  const count = captures.length;
  const safeTitleCount = Math.max(0, Math.min(count, Math.round(opts.titleCount ?? 1)));
  const spineCount = count - safeTitleCount;
  const isShelfSet = Boolean(opts.isShelfSet ?? (spineCount > 0 && count > 1));
  const hasExplicitTotalCap = typeof opts.maxTotalB64Chars === "number" && opts.maxTotalB64Chars > 0;

  const getLegacyCapForIndex = (i: number): number => {
    const maxTotal = opts.maxTotalB64Chars!;
    if (count === 1) return maxTotal;
    if (safeTitleCount === 0 || spineCount === 0) {
      return Math.floor(maxTotal / count);
    }
    if (safeTitleCount === 1) {
      const mainBudget = Math.round(maxTotal * 0.34);
      return i === 0 ? mainBudget : Math.floor((maxTotal - mainBudget) / spineCount);
    }
    const titlePool = Math.round(maxTotal * 0.55);
    const spinePool = maxTotal - titlePool;
    return i < safeTitleCount
      ? Math.floor(titlePool / safeTitleCount)
      : Math.floor(spinePool / spineCount);
  };

  const outBase64s: string[] = [];
  for (let i = 0; i < captures.length; i++) {
    const item = captures[i];
    const plan = resolveBatchItemCompressionPlan({
      item,
      index: i,
      safeTitleCount,
      isShelfSet,
      profile,
    });
    const targetBudget = hasExplicitTotalCap ? getLegacyCapForIndex(i) : plan.maxBytesB64;
    const needsRotationBake = (item.rotation || 0) % 360 !== 0;

    if (item.base64.length <= targetBudget && !needsRotationBake) {
      outBase64s.push(item.base64);
    } else {
      const src =
        item.workingPreviewUrl ||
        item.previewUrl ||
        `data:image/jpeg;base64,${item.base64}`;
      const recompressed = await compressImageDataUrl(src, targetBudget, item.rotation || 0, {
        highResHorizontal: plan.highResHorizontal,
        customSteps: plan.steps,
        slot: plan.slot,
      });
      outBase64s.push(recompressed.base64);
    }
  }

  return {
    mainBase64: outBase64s[0],
    extraBase64s: outBase64s.slice(1),
  };
}
