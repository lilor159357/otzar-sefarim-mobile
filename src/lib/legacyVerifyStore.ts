import { idbGet, idbSet } from "./indexedDbStorage.ts";

export type LegacyVerifyStatus = "pending" | "verified_to_books" | "missing_on_shelf" | "skipped";
export type LegacyVerifyAction = "verify" | "missing" | "skip" | "pending" | "update_fields";

export interface LegacyCandidates {
  author?: string[];
  publisher?: string[];
}

export interface LegacyImportItemDoc {
  id: string;
  sheet_id?: string;
  sheet_label?: string;
  source_ref?: string;
  legacy_shelf: string;
  raw_text?: string;
  title: string;
  set_name?: string;
  sub_series?: string;
  volume?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  coverage_range?: string;
  author?: string;
  publisher?: string;
  pub_year?: string;
  category?: string;
  notes?: string;
  correction_note?: string;
  copies: number;
  enrich_status?: string;
  enrich_note?: string;
  enrich_source?: string;
  enrich_url?: string;
  tags?: string[];
  candidates?: LegacyCandidates | null;
  verify_status: LegacyVerifyStatus;
  verified_copies?: number;
  verified_barcodes?: string[];
  verified_at?: string | null;
  cabinet_id?: number | null;
  cabinet_code?: string;
  shelf_number?: number | null;
  human_override?: Record<string, string>;
  updated_at: string;
}

export interface LegacyQueuedVerifyRequest {
  request_id: string;
  item_id: string;
  action: LegacyVerifyAction;
  copies?: number;
  cabinet_sync_id?: string | null;
  cabinet_code?: string | null;
  shelf_number?: number | null;
  author?: string;
  publisher?: string;
  pub_year?: string;
  title?: string;
  notes_append?: string;
  apply_to_set?: boolean;
  created_at: string;
  attempts: number;
  lastError: string | null;
}

export interface LegacyItemsCache {
  items: Record<string, LegacyImportItemDoc>;
  cursor: string;
  lastSyncAt: string | null;
}

const ITEMS_CACHE_KEY = "otzar_mobile_legacy_items_v1";
const VERIFY_QUEUE_KEY = "otzar_mobile_legacy_verify_queue_v1";
const MAX_ATTEMPTS = 12;

export function createVerifyRequestId(): string {
  const randBytes = new Uint8Array(4);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(randBytes);
  }
  const hex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `mobver_${Date.now()}_${hex}`;
}

export async function loadLegacyItemsCache(): Promise<LegacyItemsCache> {
  const stored = await idbGet<LegacyItemsCache>(ITEMS_CACHE_KEY);
  if (stored && typeof stored === "object" && stored.items && typeof stored.items === "object") {
    return {
      items: stored.items,
      cursor: typeof stored.cursor === "string" ? stored.cursor : "",
      lastSyncAt: typeof stored.lastSyncAt === "string" ? stored.lastSyncAt : null,
    };
  }
  return { items: {}, cursor: "", lastSyncAt: null };
}

export async function saveLegacyItemsCache(cache: LegacyItemsCache): Promise<void> {
  await idbSet(ITEMS_CACHE_KEY, cache);
}

export async function loadLegacyVerifyQueue(): Promise<LegacyQueuedVerifyRequest[]> {
  const stored = await idbGet<LegacyQueuedVerifyRequest[]>(VERIFY_QUEUE_KEY);
  return Array.isArray(stored) ? stored : [];
}

async function saveLegacyVerifyQueue(queue: LegacyQueuedVerifyRequest[]): Promise<void> {
  await idbSet(VERIFY_QUEUE_KEY, queue);
}

export async function enqueueLegacyVerifyRequest(
  params: Omit<LegacyQueuedVerifyRequest, "request_id" | "created_at" | "attempts" | "lastError">
): Promise<LegacyQueuedVerifyRequest> {
  const item: LegacyQueuedVerifyRequest = {
    ...params,
    request_id: createVerifyRequestId(),
    created_at: new Date().toISOString(),
    attempts: 0,
    lastError: null,
  };
  const existing = await loadLegacyVerifyQueue();
  await saveLegacyVerifyQueue([...existing, item]);
  return item;
}

let flushInFlight: Promise<{ sent: number; remaining: number }> | null = null;

export async function flushLegacyVerifyQueue(client: {
  isConnected: () => boolean;
  submitLegacyVerifyRequest: (req: LegacyQueuedVerifyRequest) => Promise<void>;
}): Promise<{ sent: number; remaining: number }> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    const queue = await loadLegacyVerifyQueue();
    if (!queue.length) return { sent: 0, remaining: 0 };
    if (!client.isConnected()) return { sent: 0, remaining: queue.length };

    const remaining: LegacyQueuedVerifyRequest[] = [];
    let sent = 0;

    for (const req of queue) {
      if (req.attempts >= MAX_ATTEMPTS) {
        remaining.push(req);
        continue;
      }
      try {
        await client.submitLegacyVerifyRequest(req);
        sent++;
      } catch (err: any) {
        remaining.push({
          ...req,
          attempts: req.attempts + 1,
          lastError: String(err?.message || "שגיאת רשת"),
        });
      }
    }

    await saveLegacyVerifyQueue(remaining);
    return { sent, remaining: remaining.length };
  })();

  try {
    return await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}

export function findSetSiblings(
  allItems: LegacyImportItemDoc[],
  target: LegacyImportItemDoc
): LegacyImportItemDoc[] {
  const setKey = String(target.set_name || "").trim();
  const titleKey = String(target.title || "").trim();
  return allItems.filter((x) => {
    if (x.id === target.id || x.verify_status !== "pending") return false;
    if (setKey) return String(x.set_name || "").trim() === setKey;
    return Boolean(titleKey) && !String(x.set_name || "").trim() && String(x.title || "").trim() === titleKey;
  });
}

export function applyQueuedRequestsOptimistically(
  baseItems: Record<string, LegacyImportItemDoc>,
  queue: LegacyQueuedVerifyRequest[]
): { items: LegacyImportItemDoc[]; pendingSyncIds: Set<string> } {
  const map: Record<string, LegacyImportItemDoc> = {};
  for (const [k, v] of Object.entries(baseItems)) {
    map[k] = { ...v };
  }
  const pendingSyncIds = new Set<string>();

  for (const req of queue) {
    const cur = map[req.item_id];
    if (!cur) continue;
    pendingSyncIds.add(req.item_id);

    if (typeof req.author === "string") cur.author = req.author;
    if (typeof req.publisher === "string") cur.publisher = req.publisher;
    if (typeof req.pub_year === "string") cur.pub_year = req.pub_year;
    if (typeof req.title === "string" && req.title.trim()) cur.title = req.title.trim();

    if (req.action === "verify") {
      cur.verify_status = "verified_to_books";
      if (req.copies) cur.verified_copies = req.copies;
      if (req.cabinet_code) cur.cabinet_code = req.cabinet_code;
      if (req.shelf_number) cur.shelf_number = req.shelf_number;
    } else if (req.action === "missing") {
      cur.verify_status = "missing_on_shelf";
    } else if (req.action === "skip") {
      cur.verify_status = "skipped";
    } else if (req.action === "pending") {
      cur.verify_status = "pending";
    }

    if (req.apply_to_set && (typeof req.author === "string" || typeof req.publisher === "string")) {
      const setKey = String(cur.set_name || "").trim();
      const titleKey = String(cur.title || "").trim();
      for (const sib of Object.values(map)) {
        if (sib.id === cur.id || sib.verify_status !== "pending") continue;
        const match = setKey
          ? String(sib.set_name || "").trim() === setKey
          : Boolean(titleKey) && !String(sib.set_name || "").trim() && String(sib.title || "").trim() === titleKey;
        if (!match) continue;
        if (typeof req.author === "string") sib.author = req.author;
        if (typeof req.publisher === "string") sib.publisher = req.publisher;
        pendingSyncIds.add(sib.id);
      }
    }
  }

  const items = Object.values(map).sort((a, b) => a.id.localeCompare(b.id));
  return { items, pendingSyncIds };
}

export interface LegacyShelfGroupCount {
  legacy_shelf: string;
  sheet_label: string;
  total: number;
  pending: number;
  verified: number;
  missing: number;
}

export function buildLegacyShelfGroups(items: LegacyImportItemDoc[]): LegacyShelfGroupCount[] {
  const byShelf = new Map<string, LegacyShelfGroupCount>();
  for (const r of items) {
    const key = r.legacy_shelf || "(ללא מדף)";
    if (!byShelf.has(key)) {
      byShelf.set(key, {
        legacy_shelf: key,
        sheet_label: r.sheet_label || "",
        total: 0,
        pending: 0,
        verified: 0,
        missing: 0,
      });
    }
    const g = byShelf.get(key)!;
    g.total++;
    if (r.verify_status === "verified_to_books") g.verified++;
    else if (r.verify_status === "missing_on_shelf") g.missing++;
    else if (r.verify_status === "pending") g.pending++;
  }
  return Array.from(byShelf.values()).sort((a, b) => a.legacy_shelf.localeCompare(b.legacy_shelf, "he"));
}