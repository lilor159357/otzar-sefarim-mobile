import {
  doc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  type DocumentReference,
  type Firestore,
  type Unsubscribe,
} from "firebase/firestore";
import { markRelayHistoryPickedUp } from "./relayHistoryStore.ts";
import { buildRelaySendPlan } from "./relayChunking.ts";

export const RELAY_SETDOC_TIMEOUT_MS = 19000;
export const RELAY_VERIFY_TIMEOUT_MS = 7000;
export const RELAY_PICKUP_TTL_MS = 3 * 60 * 1000;
export const RELAY_FAST_PICKUP_CHECK_MS = 4500;
const RELAY_PERIODIC_VERIFY_MS = 8000;
const CHUNK_UPLOAD_CONCURRENCY = 2;

async function runWithTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export interface SendRelayPhotosInput {
  fsClient: Firestore;
  deviceId: string;
  clientRelayId?: string | null;
  mainBase64: string;
  extraBase64s: string[];
  cabinetSyncId: string | null;
  cabinetCode: string | null;
  shelfNumber: number | null;
  setBatchId?: string | null;
  isShelfSet?: boolean;
  presetSetName?: string | null;
  titleImagesCount?: number;
  copiesCount?: number;
  shelfMeasuredAt?: string | null;
  legacyItemId?: string | null;
  legacySetItemIds?: string[] | null;
  sourceBookBarcode?: string | null;
  onPickedUp?: (relayId: string) => void;
  registerCleanup: (fn: () => void) => void;
  unregisterCleanup: (fn: () => void) => void;
}

interface UploadedDocTracker {
  docRef: DocumentReference;
  seenServerExists: boolean;
  writeConfirmed: boolean;
  deletedByServer: boolean;
  unsub: Unsubscribe | null;
}

async function writeRelayDocAndTrackDeletion(params: {
  fsClient: Firestore;
  docId: string;
  payload: Record<string, unknown>;
}): Promise<UploadedDocTracker> {
  const docRef = doc(params.fsClient, "ai_relay_queue", params.docId);
  const tracker: UploadedDocTracker = {
    docRef,
    seenServerExists: false,
    writeConfirmed: false,
    deletedByServer: false,
    unsub: null,
  };

  // Register listener BEFORE setDoc so rapid Desktop pickup/deletion during upload is never missed
  tracker.unsub = onSnapshot(
    docRef,
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (snap.exists()) {
        tracker.seenServerExists = true;
      } else if (tracker.seenServerExists || tracker.writeConfirmed) {
        tracker.deletedByServer = true;
      }
    },
    () => {
      // Non-fatal: handled via server verification / TTL cleanup
    }
  );

  try {
    await runWithTimeout(
      setDoc(docRef, params.payload),
      RELAY_SETDOC_TIMEOUT_MS,
      "__RELAY_SETDOC_TIMEOUT__"
    );
    tracker.writeConfirmed = true;
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === "__RELAY_SETDOC_TIMEOUT__";
    if (!isTimeout) {
      if (tracker.unsub) {
        try {
          tracker.unsub();
        } catch {}
        tracker.unsub = null;
      }
      throw err;
    }

    // Race-safe server verification on timeout: keep user photos intact unless server arrival is confirmed
    let verifiedOnServer = tracker.deletedByServer || tracker.seenServerExists;
    if (!verifiedOnServer) {
      try {
        const serverSnap = await runWithTimeout(
          getDocFromServer(docRef),
          RELAY_VERIFY_TIMEOUT_MS,
          "__RELAY_VERIFY_TIMEOUT__"
        );
        if (serverSnap.exists()) {
          tracker.seenServerExists = true;
          verifiedOnServer = true;
        } else if (tracker.deletedByServer || tracker.seenServerExists) {
          verifiedOnServer = true;
        }
      } catch {
        verifiedOnServer = tracker.deletedByServer || tracker.seenServerExists;
      }
    }

    if (!verifiedOnServer) {
      if (tracker.unsub) {
        try {
          tracker.unsub();
        } catch {}
        tracker.unsub = null;
      }
      throw new Error(
        "לא התקבל אישור העלאה משרת Firebase (חיבור איטי או מנותק). התמונות נשמרו אצלך — נסה לשלוח שוב בעוד רגע."
      );
    }
    tracker.writeConfirmed = true;
  }

  return tracker;
}

function trackGroupPickupAfterAllUploaded(params: {
  trackers: UploadedDocTracker[];
  logicalRelayId: string;
  onPickedUp?: (relayId: string) => void;
  registerCleanup: (fn: () => void) => void;
  unregisterCleanup: (fn: () => void) => void;
}): void {
  const { trackers, logicalRelayId } = params;
  let pickedUp = false;
  let cleaned = false;
  let ttlTimer: ReturnType<typeof setTimeout> | null = null;
  let fastCheckTimer: ReturnType<typeof setTimeout> | null = null;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;
  const extraUnsubs: Unsubscribe[] = [];

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (ttlTimer !== null) {
      clearTimeout(ttlTimer);
      ttlTimer = null;
    }
    if (fastCheckTimer !== null) {
      clearTimeout(fastCheckTimer);
      fastCheckTimer = null;
    }
    if (periodicTimer !== null) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    for (const t of trackers) {
      if (t.unsub) {
        try {
          t.unsub();
        } catch {}
        t.unsub = null;
      }
    }
    for (const u of extraUnsubs) {
      try {
        u();
      } catch {}
    }
    extraUnsubs.length = 0;
    params.unregisterCleanup(cleanup);
  };

  const checkAllDeletedAndNotify = () => {
    if (cleaned || pickedUp) return;
    if (trackers.length > 0 && trackers.every((t) => t.writeConfirmed && t.deletedByServer)) {
      pickedUp = true;
      markRelayHistoryPickedUp(logicalRelayId);
      params.onPickedUp?.(logicalRelayId);
      cleanup();
    }
  };

  // Immediate check in case Desktop picked up and deleted all docs while upload completed
  checkAllDeletedAndNotify();
  if (pickedUp) return;

  ttlTimer = setTimeout(cleanup, RELAY_PICKUP_TTL_MS);
  params.registerCleanup(cleanup);

  for (const t of trackers) {
    if (t.deletedByServer) continue;
    const unsub = onSnapshot(
      t.docRef,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.exists()) {
          t.seenServerExists = true;
        } else if (t.seenServerExists || t.writeConfirmed) {
          t.deletedByServer = true;
          checkAllDeletedAndNotify();
        }
      },
      () => {
        // Non-fatal
      }
    );
    extraUnsubs.push(unsub);
  }

  const verifyRemainingFromServer = async () => {
    if (cleaned || pickedUp) return;
    for (const t of trackers) {
      if (cleaned || pickedUp) return;
      if (t.deletedByServer) continue;
      try {
        const snap = await runWithTimeout(
          getDocFromServer(t.docRef),
          RELAY_VERIFY_TIMEOUT_MS,
          "__RELAY_VERIFY_TIMEOUT__"
        );
        if (!snap.exists()) {
          t.deletedByServer = true;
        } else {
          t.seenServerExists = true;
        }
      } catch {
        // Keep listener active until TTL
      }
    }
    checkAllDeletedAndNotify();
  };

  fastCheckTimer = setTimeout(() => {
    void verifyRemainingFromServer();
  }, RELAY_FAST_PICKUP_CHECK_MS);

  periodicTimer = setInterval(() => {
    void verifyRemainingFromServer();
  }, RELAY_PERIODIC_VERIFY_MS);
}

export async function sendRelayPhotosWithReliability(input: SendRelayPhotosInput): Promise<string> {
  const allImages = [input.mainBase64, ...(input.extraBase64s || [])].filter(Boolean);
  const nowIso = new Date().toISOString();
  const safeCopies =
    typeof input.copiesCount === "number" && Number.isFinite(input.copiesCount)
      ? Math.max(1, Math.min(20, Math.round(input.copiesCount)))
      : 1;

  const baseMeta = {
    mime_type: "image/jpeg",
    default_cabinet_sync_id: input.cabinetSyncId,
    default_cabinet_code: input.cabinetCode,
    default_shelf_number: input.shelfNumber,
    set_batch_id: input.setBatchId || null,
    is_shelf_set: Boolean(input.isShelfSet),
    preset_set_name: input.presetSetName || "",
    copies_count: safeCopies,
    ...(typeof input.shelfMeasuredAt === "string" && input.shelfMeasuredAt.trim()
      ? { shelf_measured_at: input.shelfMeasuredAt.trim() }
      : {}),
    ...(typeof input.titleImagesCount === "number"
      ? { title_images_count: Math.max(0, Math.round(input.titleImagesCount)) }
      : {}),
    ...(typeof input.legacyItemId === "string" && input.legacyItemId.trim()
      ? { legacy_item_id: input.legacyItemId.trim() }
      : {}),
    ...(Array.isArray(input.legacySetItemIds)
      ? (() => {
          const cleaned = Array.from(
            new Set(
              input.legacySetItemIds
                .map((x) => (typeof x === "string" ? x.trim() : ""))
                .filter(Boolean)
            )
          );
          return cleaned.length > 0 ? { legacy_set_item_ids: cleaned } : {};
        })()
      : {}),
    ...(typeof input.sourceBookBarcode === "string" && input.sourceBookBarcode.trim()
      ? { source_book_barcode: input.sourceBookBarcode.trim() }
      : {}),
    created_at: nowIso,
    device_id: input.deviceId,
  };

  const plan = buildRelaySendPlan(allImages, undefined, undefined, input.clientRelayId);

  if (plan.mode === "single_doc") {
    const tracker = await writeRelayDocAndTrackDeletion({
      fsClient: input.fsClient,
      docId: plan.relayId,
      payload: {
        relay_id: plan.relayId,
        image_base64: plan.mainBase64,
        extra_images_base64: plan.extraBase64s,
        ...baseMeta,
      },
    });
    trackGroupPickupAfterAllUploaded({
      trackers: [tracker],
      logicalRelayId: plan.relayId,
      onPickedUp: input.onPickedUp,
      registerCleanup: input.registerCleanup,
      unregisterCleanup: input.unregisterCleanup,
    });
    return plan.relayId;
  }

  const docs = plan.docs;
  const trackers: UploadedDocTracker[] = new Array(docs.length);

  const cleanupUploadedTrackersOnError = () => {
    for (const t of trackers) {
      if (t?.unsub) {
        try {
          t.unsub();
        } catch {}
        t.unsub = null;
      }
    }
  };

  try {
    let cursor = 0;
    const workerCount = Math.min(CHUNK_UPLOAD_CONCURRENCY, docs.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= docs.length) break;
        const spec = docs[idx];
        const payload: Record<string, unknown> =
          spec.chunkMode === "byte_v1"
            ? {
                relay_id: spec.docId,
                group_id: spec.groupId,
                chunk_mode: "byte_v1",
                image_index: spec.imageIndex,
                total_images: spec.totalImages,
                byte_chunk_index: spec.byteChunkIndex,
                byte_total_chunks: spec.byteTotalChunks,
                part_index: spec.partIndex,
                total_parts: spec.totalParts,
                image_base64: spec.imageBase64Slice,
                ...baseMeta,
              }
            : {
                relay_id: spec.docId,
                group_id: spec.groupId,
                part_index: spec.partIndex,
                total_parts: spec.totalParts,
                image_base64: spec.imageBase64,
                ...baseMeta,
              };

        trackers[idx] = await writeRelayDocAndTrackDeletion({
          fsClient: input.fsClient,
          docId: spec.docId,
          payload,
        });
      }
    });

    await Promise.all(workers);
  } catch (err) {
    cleanupUploadedTrackersOnError();
    throw err;
  }

  trackGroupPickupAfterAllUploaded({
    trackers,
    logicalRelayId: plan.groupId,
    onPickedUp: input.onPickedUp,
    registerCleanup: input.registerCleanup,
    unregisterCleanup: input.unregisterCleanup,
  });

  return plan.groupId;
}
