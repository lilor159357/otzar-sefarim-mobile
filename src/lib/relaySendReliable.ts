import {
  doc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from "firebase/firestore";
import { markRelayHistoryPickedUp } from "./relayHistoryStore.ts";

export const RELAY_SETDOC_TIMEOUT_MS = 19000;
export const RELAY_VERIFY_TIMEOUT_MS = 7000;
export const RELAY_PICKUP_TTL_MS = 3 * 60 * 1000;
export const RELAY_FAST_PICKUP_CHECK_MS = 4500;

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
  onPickedUp?: (relayId: string) => void;
  registerCleanup: (fn: () => void) => void;
  unregisterCleanup: (fn: () => void) => void;
}

async function writeRelayDocWithTimeout(params: {
  fsClient: Firestore;
  docId: string;
  logicalRelayId: string;
  payload: Record<string, unknown>;
  trackPickupAfterWrite: boolean;
  onPickedUp?: (relayId: string) => void;
  registerCleanup: (fn: () => void) => void;
  unregisterCleanup: (fn: () => void) => void;
}): Promise<void> {
  const docRef = doc(params.fsClient, "ai_relay_queue", params.docId);
  let seenServerExists = false;
  let pickedUp = false;
  let writeConfirmed = false;
  let ttlTimer: ReturnType<typeof setTimeout> | null = null;
  let fastCheckTimer: ReturnType<typeof setTimeout> | null = null;
  let rawUnsub: Unsubscribe | null = null;
  let cleaned = false;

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
    if (rawUnsub) {
      try {
        rawUnsub();
      } catch {}
      rawUnsub = null;
    }
    params.unregisterCleanup(cleanup);
  };

  const notifyPickedUp = () => {
    if (pickedUp) return;
    pickedUp = true;
    if (params.trackPickupAfterWrite) {
      markRelayHistoryPickedUp(params.logicalRelayId);
      params.onPickedUp?.(params.logicalRelayId);
    }
    cleanup();
  };

  // Register onSnapshot BEFORE setDoc so fast Desktop pickup/delete is never missed
  rawUnsub = onSnapshot(
    docRef,
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (snap.exists()) {
        seenServerExists = true;
      } else if (seenServerExists || writeConfirmed) {
        notifyPickedUp();
      }
    },
    () => {
      // Non-fatal: cleanup handled via TTL / disconnect
    }
  );

  if (params.trackPickupAfterWrite) {
    ttlTimer = setTimeout(cleanup, RELAY_PICKUP_TTL_MS);
    params.registerCleanup(cleanup);
  }

  try {
    await runWithTimeout(setDoc(docRef, params.payload), RELAY_SETDOC_TIMEOUT_MS, "__RELAY_SETDOC_TIMEOUT__");
    writeConfirmed = true;
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === "__RELAY_SETDOC_TIMEOUT__";
    if (!isTimeout) {
      cleanup();
      throw err;
    }
    // Race-safe server verification on timeout: keep user photos intact unless arrival on server is confirmed
    let verifiedOnServer = pickedUp || seenServerExists;
    if (!verifiedOnServer) {
      try {
        const serverSnap = await runWithTimeout(
          getDocFromServer(docRef),
          RELAY_VERIFY_TIMEOUT_MS,
          "__RELAY_VERIFY_TIMEOUT__"
        );
        if (serverSnap.exists()) {
          seenServerExists = true;
          verifiedOnServer = true;
        } else if (pickedUp || seenServerExists) {
          verifiedOnServer = true;
        }
      } catch {
        verifiedOnServer = pickedUp || seenServerExists;
      }
    }
    if (!verifiedOnServer) {
      cleanup();
      throw new Error(
        "לא התקבל אישור שמירה מענן Firebase (חיבור איטי או מנותק). התמונות נשמרו על המכשיר — ניתן ללחוץ שוב לשליחה."
      );
    }
    writeConfirmed = true;
  }

  if (!params.trackPickupAfterWrite) {
    cleanup();
    return;
  }

  if (!seenServerExists && !pickedUp) {
    fastCheckTimer = setTimeout(async () => {
      if (cleaned || pickedUp || seenServerExists) return;
      try {
        const snap = await runWithTimeout(
          getDocFromServer(docRef),
          RELAY_VERIFY_TIMEOUT_MS,
          "__RELAY_VERIFY_TIMEOUT__"
        );
        if (!snap.exists()) {
          notifyPickedUp();
        }
      } catch {
        // Keep listener active until TTL
      }
    }, RELAY_FAST_PICKUP_CHECK_MS);
  }
}

export async function sendRelayPhotosWithReliability(input: SendRelayPhotosInput): Promise<string> {
  const allImages = [input.mainBase64, ...(input.extraBase64s || [])].filter(Boolean);
  const totalChars = allImages.reduce((acc, s) => acc + s.length, 0);
  const nowIso = new Date().toISOString();
  const safeCopies =
    typeof input.copiesCount === "number" && Number.isFinite(input.copiesCount)
      ? Math.max(1, Math.min(20, Math.round(input.copiesCount)))
      : 1;

  if (totalChars <= 580000 && allImages.length <= 4) {
    const relayId = `mob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await writeRelayDocWithTimeout({
      fsClient: input.fsClient,
      docId: relayId,
      logicalRelayId: relayId,
      trackPickupAfterWrite: true,
      onPickedUp: input.onPickedUp,
      registerCleanup: input.registerCleanup,
      unregisterCleanup: input.unregisterCleanup,
      payload: {
        relay_id: relayId,
        image_base64: input.mainBase64,
        extra_images_base64: input.extraBase64s.slice(0, 5),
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
        created_at: nowIso,
        device_id: input.deviceId,
      },
    });
    return relayId;
  }

  const groupId = `mobgrp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const totalParts = allImages.length;
  for (let idx = 0; idx < totalParts; idx++) {
    const partRelayId = `${groupId}_p${idx}`;
    const imgB64 = allImages[idx];
    await writeRelayDocWithTimeout({
      fsClient: input.fsClient,
      docId: partRelayId,
      logicalRelayId: groupId,
      trackPickupAfterWrite: idx === totalParts - 1,
      onPickedUp: input.onPickedUp,
      registerCleanup: input.registerCleanup,
      unregisterCleanup: input.unregisterCleanup,
      payload: {
        relay_id: partRelayId,
        group_id: groupId,
        part_index: idx,
        total_parts: totalParts,
        image_base64: imgB64,
        mime_type: "image/jpeg",
        default_cabinet_sync_id: input.cabinetSyncId,
        default_cabinet_code: input.cabinetCode,
        default_shelf_number: input.shelfNumber,
        set_batch_id: input.setBatchId || null,
        is_shelf_set: Boolean(input.isShelfSet),
        preset_set_name: input.presetSetName || "",
        ...(idx === 0 ? { copies_count: safeCopies } : {}),
        ...(typeof input.shelfMeasuredAt === "string" && input.shelfMeasuredAt.trim()
          ? { shelf_measured_at: input.shelfMeasuredAt.trim() }
          : {}),
        ...(typeof input.titleImagesCount === "number"
          ? { title_images_count: Math.max(0, Math.round(input.titleImagesCount)) }
          : {}),
        created_at: nowIso,
        device_id: input.deviceId,
      },
    });
  }

  return groupId;
}
