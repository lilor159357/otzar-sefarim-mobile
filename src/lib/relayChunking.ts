export const SINGLE_DOC_TOTAL_LIMIT_CHARS = 580_000;
export const SINGLE_IMAGE_WHOLE_DOC_LIMIT_CHARS = 760_000;
export const BYTE_CHUNK_SIZE_CHARS = 650_000;

export interface ByteChunkedRelayDocSpec {
  docId: string;
  groupId: string;
  chunkMode: "byte_v1";
  imageIndex: number;
  totalImages: number;
  byteChunkIndex: number;
  byteTotalChunks: number;
  partIndex: number;
  totalParts: number;
  imageBase64Slice: string;
}

export interface LegacyPartRelayDocSpec {
  docId: string;
  groupId: string;
  chunkMode: "legacy_part";
  imageIndex: number;
  totalImages: number;
  partIndex: number;
  totalParts: number;
  imageBase64: string;
}

export type RelaySendPlan =
  | {
      mode: "single_doc";
      relayId: string;
      mainBase64: string;
      extraBase64s: string[];
    }
  | {
      mode: "legacy_multi_part";
      groupId: string;
      docs: LegacyPartRelayDocSpec[];
    }
  | {
      mode: "byte_chunked";
      groupId: string;
      docs: ByteChunkedRelayDocSpec[];
    };

export function splitBase64IntoChunks(base64: string, chunkSizeChars = BYTE_CHUNK_SIZE_CHARS): string[] {
  const clean = String(base64 || "").trim();
  if (!clean) return [];
  const safeSize = Math.max(10_000, Math.floor(chunkSizeChars));
  if (clean.length <= safeSize) return [clean];
  const out: string[] = [];
  for (let offset = 0; offset < clean.length; offset += safeSize) {
    out.push(clean.slice(offset, offset + safeSize));
  }
  return out;
}

export function buildRelaySendPlan(
  rawImages: string[],
  nowMs = Date.now(),
  randSuffix = Math.random().toString(36).slice(2, 7)
): RelaySendPlan {
  const allImages = rawImages.map((s) => String(s || "").trim()).filter(Boolean);
  if (allImages.length === 0) {
    throw new Error("אין תמונות תקינות לשליחה.");
  }

  const totalChars = allImages.reduce((acc, s) => acc + s.length, 0);
  if (totalChars <= SINGLE_DOC_TOTAL_LIMIT_CHARS && allImages.length <= 4) {
    return {
      mode: "single_doc",
      relayId: `mob-${nowMs}-${randSuffix}`,
      mainBase64: allImages[0],
      extraBase64s: allImages.slice(1, 5),
    };
  }

  if (allImages.every((img) => img.length <= SINGLE_IMAGE_WHOLE_DOC_LIMIT_CHARS)) {
    const groupId = `mobgrp-${nowMs}-${randSuffix}`;
    const totalParts = allImages.length;
    return {
      mode: "legacy_multi_part",
      groupId,
      docs: allImages.map((img, idx) => ({
        docId: `${groupId}_p${idx}`,
        groupId,
        chunkMode: "legacy_part",
        imageIndex: idx,
        totalImages: allImages.length,
        partIndex: idx,
        totalParts,
        imageBase64: img,
      })),
    };
  }

  const groupId = `mobbyte-${nowMs}-${randSuffix}`;
  const perImageChunks = allImages.map((img) => splitBase64IntoChunks(img, BYTE_CHUNK_SIZE_CHARS));
  const totalChunkDocs = perImageChunks.reduce((acc, arr) => acc + arr.length, 0);
  const docs: ByteChunkedRelayDocSpec[] = [];
  let partIndex = 0;

  for (let imgIdx = 0; imgIdx < perImageChunks.length; imgIdx++) {
    const chunks = perImageChunks[imgIdx];
    for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
      docs.push({
        docId: `${groupId}_i${imgIdx}_c${chunkIdx}`,
        groupId,
        chunkMode: "byte_v1",
        imageIndex: imgIdx,
        totalImages: allImages.length,
        byteChunkIndex: chunkIdx,
        byteTotalChunks: chunks.length,
        partIndex,
        totalParts: totalChunkDocs,
        imageBase64Slice: chunks[chunkIdx],
      });
      partIndex += 1;
    }
  }

  return {
    mode: "byte_chunked",
    groupId,
    docs,
  };
}
