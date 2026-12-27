import { useSyncExternalStore } from "react";
import { idbGet, idbRemove, idbSet, type IdbStorageOptions } from "./indexedDbStorage.ts";
import { createClientRelayId } from "./relayChunking.ts";

export const RELAY_QUEUE_INDEX_KEY = "otzar_mobile_relay_upload_index_v1";
export const RELAY_QUEUE_PAYLOAD_PREFIX = "otzar_mobile_relay_upload_payload_v1_";
export const MAX_QUEUED_RELAY_BATCHES = 5;
export const MAX_QUEUED_RELAY_CHARS = 40 * 1024 * 1024; // ~40MB base64 ceiling
export const SENT_DISPLAY_TTL_MS = 4500;
const MAX_SENT_VISIBLE = 5;

export type RelayUploadStatus = "pending" | "sending" | "sent" | "failed";

export interface RelayUploadPayload {
  mainBase64: string;
  extraBase64s: string[];
}

export interface RelayUploadSnapshotInput extends RelayUploadPayload {
  clientRelayId?: string;
  photoCount: number;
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
}

export interface RelayUploadQueueItemMeta {
  id: string; // stable clientRelayId
  createdAt: string;
  status: RelayUploadStatus;
  attempts: number;
  lastError: string | null;
  payloadChars: number;
  photoCount: number;
  cabinetSyncId: string | null;
  cabinetCode: string | null;
  shelfNumber: number | null;
  setBatchId: string | null;
  isShelfSet: boolean;
  presetSetName: string;
  titleImagesCount?: number;
  copiesCount: number;
  shelfMeasuredAt: string | null;
  legacyItemId: string | null;
  legacySetItemIds: string[] | null;
  sourceBookBarcode: string | null;
  sentRelayId?: string;
  sentAt?: string;
}

export interface RelayQueueSummary {
  pendingCount: number;
  sendingCount: number;
  failedCount: number;
  sentCount: number;
  activeCount: number;
  totalChars: number;
  isAtCapacity: boolean;
}

export interface RelayQueueStorageAdapter {
  get<T = unknown>(key: string, options?: IdbStorageOptions): Promise<T | null>;
  set<T = unknown>(key: string, value: T, options?: IdbStorageOptions): Promise<void>;
  remove(key: string, options?: IdbStorageOptions): Promise<void>;
}

export interface RelayQueueSendClient {
  isConnected: () => boolean;
  sendRelayPhotos: (params: {
    clientRelayId: string;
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
  }) => Promise<string>;
  onItemSent?: (item: RelayUploadQueueItemMeta, sentRelayId: string) => void;
  onPickedUp?: (relayId: string) => void;
}

export function payloadKeyFor(id: string): string {
  return `${RELAY_QUEUE_PAYLOAD_PREFIX}${id}`;
}

export function computePayloadChars(payload: RelayUploadPayload): number {
  const extras = Array.isArray(payload.extraBase64s) ? payload.extraBase64s : [];
  return String(payload.mainBase64 || "").length + extras.reduce((sum, s) => sum + String(s || "").length, 0);
}

/**
 * Returns remaining ms before a `sent` item should auto-dismiss from the UI.
 * Always returns `null` for `pending`, `sending`, and `failed` so active or failed items never auto-hide.
 */
export function getSentAutoDismissDelayMs(
  item: Pick<RelayUploadQueueItemMeta, "status" | "sentAt">,
  nowMs: number,
  ttlMs: number = SENT_DISPLAY_TTL_MS
): number | null {
  if (item.status !== "sent") return null;
  const sentTs = item.sentAt ? Date.parse(item.sentAt) : Number.NaN;
  if (Number.isNaN(sentTs)) return Math.max(0, ttlMs);
  const elapsed = Math.max(0, nowMs - sentTs);
  return Math.max(0, ttlMs - elapsed);
}

export function computeRelayQueueSummary(items: RelayUploadQueueItemMeta[]): RelayQueueSummary {
  let pendingCount = 0;
  let sendingCount = 0;
  let failedCount = 0;
  let sentCount = 0;
  let totalChars = 0;

  for (const it of items) {
    if (it.status === "pending") {
      pendingCount++;
      totalChars += it.payloadChars;
    } else if (it.status === "sending") {
      sendingCount++;
      totalChars += it.payloadChars;
    } else if (it.status === "failed") {
      failedCount++;
      totalChars += it.payloadChars;
    } else if (it.status === "sent") {
      sentCount++;
    }
  }
  const activeCount = pendingCount + sendingCount + failedCount;
  const isAtCapacity =
    activeCount >= MAX_QUEUED_RELAY_BATCHES || totalChars >= MAX_QUEUED_RELAY_CHARS;
  return {
    pendingCount,
    sendingCount,
    failedCount,
    sentCount,
    activeCount,
    totalChars,
    isAtCapacity,
  };
}

function normalizeQueueErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "שליחת התמונות נכשלה";
  if (raw.includes("exceeds the maximum allowed size") || raw.includes("1,048,576")) {
    return "משקל התמונות חרג ממגבלת הענן — נסה לשלוח שוב.";
  }
  return raw;
}

export function createRelayUploadQueueManager(
  storage: RelayQueueStorageAdapter,
  options?: {
    maxBatches?: number;
    maxChars?: number;
    nowFn?: () => number;
  }
) {
  const maxBatches = options?.maxBatches ?? MAX_QUEUED_RELAY_BATCHES;
  const maxChars = options?.maxChars ?? MAX_QUEUED_RELAY_CHARS;
  const nowFn = options?.nowFn ?? (() => Date.now());
  const idbOpts: IdbStorageOptions = { skipMemoryFallback: true };

  let itemsState: RelayUploadQueueItemMeta[] = [];
  let hydrated = false;
  let hydratePromise: Promise<RelayUploadQueueItemMeta[]> | null = null;
  let flushInFlight: Promise<{ sent: number; failed: number; remaining: number }> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const fn of listeners) fn();
  };

  const persistIndex = async (next: RelayUploadQueueItemMeta[]) => {
    const now = nowFn();
    const active = next.filter((it) => it.status !== "sent");
    const sent = next
      .filter((it) => it.status === "sent")
      .filter((it) => {
        const ts = it.sentAt ? Date.parse(it.sentAt) : now;
        return Number.isNaN(ts) || now - ts < SENT_DISPLAY_TTL_MS;
      })
      .slice(-MAX_SENT_VISIBLE);
    const cleaned = [...active, ...sent];
    itemsState = cleaned;
    await storage.set(RELAY_QUEUE_INDEX_KEY, cleaned, idbOpts);
    emit();
  };

  const hydrate = async (): Promise<RelayUploadQueueItemMeta[]> => {
    if (hydrated) return itemsState;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        const stored = await storage.get<RelayUploadQueueItemMeta[]>(RELAY_QUEUE_INDEX_KEY, idbOpts);
        const list = Array.isArray(stored) ? stored : [];
        let changed = false;
        // Recover any items left in "sending" if the WebView/app was killed mid-upload
        const recovered = list.map((it) => {
          if (it.status === "sending") {
            changed = true;
            return { ...it, status: "pending" as const };
          }
          return it;
        });
        itemsState = recovered;
        hydrated = true;
        if (changed) {
          await persistIndex(recovered);
        } else {
          emit();
        }
        return itemsState;
      } finally {
        hydratePromise = null;
      }
    })();
    return hydratePromise;
  };

  const canEnqueue = (incomingChars: number): { ok: boolean; reason?: string } => {
    const summary = computeRelayQueueSummary(itemsState);
    if (summary.activeCount >= maxBatches) {
      return {
        ok: false,
        reason: `כבר ממתינים ${summary.activeCount} צילומים בתור השליחה — המתן רגע שיישלחו לפני צילום נוסף (הצילומים הקיימים שמורים).`,
      };
    }
    if (summary.totalChars + incomingChars > maxChars) {
      const mb = Math.max(1, Math.round(maxChars / (1024 * 1024)));
      return {
        ok: false,
        reason: `נפח התור הגיע לכ-~${mb}MB — המתן רגע להשלמת ההעלאות לפני צילום כבד נוסף (הצילומים הקיימים שמורים).`,
      };
    }
    return { ok: true };
  };

  const enqueue = async (snapshot: RelayUploadSnapshotInput): Promise<RelayUploadQueueItemMeta> => {
    await hydrate();
    const payload: RelayUploadPayload = {
      mainBase64: String(snapshot.mainBase64 || ""),
      extraBase64s: Array.isArray(snapshot.extraBase64s) ? snapshot.extraBase64s.filter(Boolean) : [],
    };
    const payloadChars = computePayloadChars(payload);
    if (payloadChars <= 0) {
      throw new Error("אין תמונות תקינות לשמירה בתור.");
    }
    const guard = canEnqueue(payloadChars);
    if (!guard.ok) {
      throw new Error(guard.reason || "תור השליחה מלא כרגע — המתן רגע ונסה שוב.");
    }

    const id = snapshot.clientRelayId || createClientRelayId(nowFn());
    const meta: RelayUploadQueueItemMeta = {
      id,
      createdAt: new Date(nowFn()).toISOString(),
      status: "pending",
      attempts: 0,
      lastError: null,
      payloadChars,
      photoCount: Math.max(1, Math.round(snapshot.photoCount || 1 + payload.extraBase64s.length)),
      cabinetSyncId: snapshot.cabinetSyncId ?? null,
      cabinetCode: snapshot.cabinetCode ?? null,
      shelfNumber: snapshot.shelfNumber ?? null,
      setBatchId: snapshot.setBatchId ?? null,
      isShelfSet: Boolean(snapshot.isShelfSet),
      presetSetName: String(snapshot.presetSetName || "").trim(),
      ...(typeof snapshot.titleImagesCount === "number"
        ? { titleImagesCount: Math.max(0, Math.round(snapshot.titleImagesCount)) }
        : {}),
      copiesCount: Math.max(1, Math.min(20, Math.round(snapshot.copiesCount || 1))),
      shelfMeasuredAt: snapshot.shelfMeasuredAt ?? null,
      legacyItemId: snapshot.legacyItemId ?? null,
      legacySetItemIds:
        Array.isArray(snapshot.legacySetItemIds) && snapshot.legacySetItemIds.length > 0
          ? Array.from(new Set(snapshot.legacySetItemIds.filter(Boolean)))
          : null,
      sourceBookBarcode: snapshot.sourceBookBarcode ?? null,
    };

    // Write payload FIRST so index never points to missing image data
    await storage.set(payloadKeyFor(id), payload, idbOpts);
    try {
      await persistIndex([...itemsState, meta]);
    } catch (err) {
      await storage.remove(payloadKeyFor(id), idbOpts).catch(() => {});
      throw err;
    }
    return meta;
  };

  const retryItem = async (id: string): Promise<boolean> => {
    await hydrate();
    const target = itemsState.find((it) => it.id === id);
    if (!target || target.status !== "failed") return false;
    const next = itemsState.map((it) =>
      it.id === id ? { ...it, status: "pending" as const, lastError: null } : it
    );
    await persistIndex(next);
    return true;
  };

  const removeItem = async (id: string): Promise<void> => {
    await hydrate();
    const target = itemsState.find((it) => it.id === id);
    if (!target || target.status === "sending") return;
    await storage.remove(payloadKeyFor(id), idbOpts).catch(() => {});
    await persistIndex(itemsState.filter((it) => it.id !== id));
  };

  const flush = async (
    client: RelayQueueSendClient
  ): Promise<{ sent: number; failed: number; remaining: number }> => {
    if (flushInFlight) return flushInFlight;
    flushInFlight = (async () => {
      await hydrate();
      let sent = 0;
      let failed = 0;

      while (true) {
        if (!client.isConnected()) break;
        const nextItem = itemsState.find((it) => it.status === "pending");
        if (!nextItem) break;

        // Mark sending (serial: strictly 1 batch at a time)
        await persistIndex(
          itemsState.map((it) =>
            it.id === nextItem.id
              ? { ...it, status: "sending" as const, attempts: it.attempts + 1, lastError: null }
              : it
          )
        );

        const payload = await storage.get<RelayUploadPayload>(payloadKeyFor(nextItem.id), idbOpts);
        if (!payload || !payload.mainBase64) {
          failed++;
          await persistIndex(
            itemsState.map((it) =>
              it.id === nextItem.id
                ? {
                    ...it,
                    status: "failed" as const,
                    lastError: "נתוני התמונה לא נמצאו באחסון המקומי — מחק וצלם מחדש.",
                  }
                : it
            )
          );
          continue;
        }

        try {
          const sentRelayId = await client.sendRelayPhotos({
            clientRelayId: nextItem.id,
            mainBase64: payload.mainBase64,
            extraBase64s: Array.isArray(payload.extraBase64s) ? payload.extraBase64s : [],
            cabinetSyncId: nextItem.cabinetSyncId,
            cabinetCode: nextItem.cabinetCode,
            shelfNumber: nextItem.shelfNumber,
            setBatchId: nextItem.setBatchId,
            isShelfSet: nextItem.isShelfSet,
            presetSetName: nextItem.presetSetName,
            titleImagesCount: nextItem.titleImagesCount,
            copiesCount: nextItem.copiesCount,
            shelfMeasuredAt: nextItem.shelfMeasuredAt,
            legacyItemId: nextItem.legacyItemId,
            legacySetItemIds: nextItem.legacySetItemIds,
            sourceBookBarcode: nextItem.sourceBookBarcode,
            onPickedUp: client.onPickedUp,
          });

          // ONLY remove image payload from IDB after confirmed upload success!
          await storage.remove(payloadKeyFor(nextItem.id), idbOpts);

          const sentMeta: RelayUploadQueueItemMeta = {
            ...nextItem,
            attempts: nextItem.attempts + 1,
            status: "sent",
            lastError: null,
            sentRelayId,
            sentAt: new Date(nowFn()).toISOString(),
          };
          await persistIndex(itemsState.map((it) => (it.id === nextItem.id ? sentMeta : it)));
          try {
            client.onItemSent?.(sentMeta, sentRelayId);
          } catch {}
          sent++;
        } catch (err) {
          failed++;
          const msg = normalizeQueueErrorMessage(err);
          // Keep payload safely in IDB for manual or automatic retry with the exact same clientRelayId
          await persistIndex(
            itemsState.map((it) =>
              it.id === nextItem.id ? { ...it, status: "failed" as const, lastError: msg } : it
            )
          );
          // Stop loop on send failure to avoid hammering flaky connection
          break;
        }
      }

      const remaining = itemsState.filter(
        (it) => it.status === "pending" || it.status === "sending"
      ).length;
      return { sent, failed, remaining };
    })();

    try {
      return await flushInFlight;
    } finally {
      flushInFlight = null;
    }
  };

  return {
    getSnapshot: () => itemsState,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    canEnqueue,
    enqueue,
    retryItem,
    removeItem,
    flush,
  };
}

const defaultManager = createRelayUploadQueueManager({
  get: idbGet,
  set: idbSet,
  remove: idbRemove,
});

export const hydrateRelayUploadQueue = defaultManager.hydrate;
export const canEnqueueRelayBatch = defaultManager.canEnqueue;
export const enqueueRelayUploadBatch = defaultManager.enqueue;
export const retryRelayUploadItem = defaultManager.retryItem;
export const removeRelayUploadItem = defaultManager.removeItem;
export const flushRelayUploadQueue = defaultManager.flush;
export const getRelayUploadQueueSnapshot = defaultManager.getSnapshot;
export const subscribeRelayUploadQueue = defaultManager.subscribe;

export function useRelayUploadQueue(): RelayUploadQueueItemMeta[] {
  return useSyncExternalStore(
    subscribeRelayUploadQueue,
    getRelayUploadQueueSnapshot,
    getRelayUploadQueueSnapshot
  );
}
