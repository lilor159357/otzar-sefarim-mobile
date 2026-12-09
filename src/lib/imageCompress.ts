export interface CompressedCapture {
  base64: string;
  previewUrl: string;
  byteSize: number;
  rotation?: number;
}

export async function compressImageDataUrl(
  dataUrlOrBlobUrl: string,
  maxBytesB64 = 500000,
  rotation = 0,
  options?: { highResHorizontal?: boolean }
): Promise<CompressedCapture> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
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
      reject(new Error("פג זמן טעינת התמונה — נסה תמונה אחרת או צלם מחדש"));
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

  const steps = options?.highResHorizontal
    ? [
        { maxDim: 2200, quality: 0.86 },
        { maxDim: 1920, quality: 0.80 },
        { maxDim: 1680, quality: 0.72 },
        { maxDim: 1440, quality: 0.64 },
        { maxDim: 1200, quality: 0.56 },
        { maxDim: 960, quality: 0.46 },
        { maxDim: 760, quality: 0.38 },
      ]
    : [
        { maxDim: 1400, quality: 0.78 },
        { maxDim: 1200, quality: 0.66 },
        { maxDim: 1000, quality: 0.54 },
        { maxDim: 820, quality: 0.44 },
        { maxDim: 700, quality: 0.38 },
        { maxDim: 580, quality: 0.32 },
        { maxDim: 480, quality: 0.28 },
      ];

  const normRot = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  const isRotated90or270 = normRot === 90 || normRot === 270;
  const origW = img.width || 1;
  const origH = img.height || 1;

  let bestResult: CompressedCapture | null = null;
  for (const step of steps) {
    const ratio = Math.min(1, step.maxDim / Math.max(origW, origH));
    const drawW = Math.max(1, Math.round(origW * ratio));
    const drawH = Math.max(1, Math.round(origH * ratio));

    const canvas = document.createElement("canvas");
    canvas.width = isRotated90or270 ? drawH : drawW;
    canvas.height = isRotated90or270 ? drawW : drawH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("שגיאה בעיבוד התמונה");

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

    const jpegDataUrl = canvas.toDataURL("image/jpeg", step.quality);
    const b64 = jpegDataUrl.includes(",") ? jpegDataUrl.split(",")[1] : jpegDataUrl;

    bestResult = {
      base64: b64,
      previewUrl: jpegDataUrl,
      byteSize: Math.round((b64.length * 3) / 4),
      rotation: normRot,
    };

    if (b64.length <= maxBytesB64) {
      return bestResult;
    }
  }

  if (bestResult) return bestResult;
  throw new Error("לא ניתן לדחוס את התמונה");
}

export async function compressBatchForRelay(
  captures: CompressedCapture[],
  maxTotalB64Chars = 750000,
  titleCount = 1
): Promise<{ mainBase64: string; extraBase64s: string[] }> {
  if (captures.length === 0) {
    throw new Error("אין תמונות לשליחה");
  }

  const count = captures.length;
  const safeTitleCount = Math.max(0, Math.min(count, Math.round(titleCount)));
  const spineCount = count - safeTitleCount;

  const getBudgetForIndex = (i: number): number => {
    if (count === 1) return maxTotalB64Chars;
    if (safeTitleCount === 0 || spineCount === 0) {
      return Math.floor(maxTotalB64Chars / count);
    }
    if (safeTitleCount === 1) {
      const mainBudget = Math.round(maxTotalB64Chars * 0.34);
      return i === 0 ? mainBudget : Math.floor((maxTotalB64Chars - mainBudget) / spineCount);
    }
    const titlePool = Math.round(maxTotalB64Chars * 0.55);
    const spinePool = maxTotalB64Chars - titlePool;
    return i < safeTitleCount
      ? Math.floor(titlePool / safeTitleCount)
      : Math.floor(spinePool / spineCount);
  };

  const outBase64s: string[] = [];
  for (let i = 0; i < captures.length; i++) {
    const targetBudget = getBudgetForIndex(i);
    const item = captures[i];
    const needsRotationBake = (item.rotation || 0) % 360 !== 0;

    if (item.base64.length <= targetBudget && !needsRotationBake) {
      outBase64s.push(item.base64);
    } else {
      const src = item.previewUrl || `data:image/jpeg;base64,${item.base64}`;
      const recompressed = await compressImageDataUrl(src, targetBudget, item.rotation || 0);
      outBase64s.push(recompressed.base64);
    }
  }

  return {
    mainBase64: outBase64s[0],
    extraBase64s: outBase64s.slice(1),
  };
}
