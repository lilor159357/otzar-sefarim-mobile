import { idbGet, idbRemove, idbSet } from "./indexedDbStorage.ts";
import { sanitizeCategoryTaxonomy } from "../../shared/torah/categoryTaxonomy.ts";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import type { StringOverrideRecord } from "../../shared/strings/engine.ts";
import { sendRelayPhotosWithReliability } from "./relaySendReliable.ts";
import {
  enqueuePendingExpectedCount,
  flushPendingExpectedCounts,
  hasPendingExpectedCount,
  removePendingExpectedCount,
} from "./expectedShelfCountQueue.ts";
import {
  loadLegacyItemsCache,
  saveLegacyItemsCache,
  type LegacyImportItemDoc,
  type LegacyQueuedVerifyRequest,
} from "./legacyVerifyStore.ts";
import {
  loadRelayHistoryFromStorage,
  markRelayHistoryPickedUp,
  saveRelayHistoryToStorage,
} from "./relayHistoryStore.ts";
import { sanitizeBookDisplayLayoutConfig } from "../../shared/torah/bookDisplayLayout.ts";
import { getEffectiveShelfWidthCm, parseSideWallMode } from "../../shared/torah/cabinetCapacity.ts";
import { parseOverflowSide } from "../../shared/torah/overflowShelfGeometry.ts";
import {
  buildCabinetShelfSyncId,
  buildMarkShelfFullMeasureParams,
  buildResetShelfPayload,
  buildUnifiedShelfWritePayload,
  normalizeShelfNumber,
  parseShelfType,
  type ShelfType,
} from "../../shared/torah/shelfModel.ts";
import {
  createSingleFlightHydrator,
  resolveEntitySyncPlan,
  resolveListenerCursor,
  type MobileSyncEntity,
} from "../../shared/torah/mobileSyncStrategy.ts";
import type {
  BookDoc,
  BorrowerDoc,
  CabinetDoc,
  LibraryMetaDoc,
  UnifiedShelfDoc,
  LoanDoc,
  MobileConnectionConfig,
  RelaySentItem,
  SyncSnapshot,
} from "../types.ts";

const CONFIG_STORAGE_KEY = "otzar_mobile_conn_v1";
const CACHE_STORAGE_KEY = "otzar_mobile_cache_v1";
const DEVICE_ID_KEY = "otzar_mobile_device_id";
const RELAY_HISTORY_KEY = "otzar_mobile_relay_history_v1";

export interface MobileLibraryCache {
  cabinets: Record<string, CabinetDoc>;
  cabinet_shelves: Record<string, UnifiedShelfDoc>;
  books: Record<string, BookDoc>;
  borrowers: Record<string, BorrowerDoc>;
  loans: Record<string, LoanDoc>;
  meta: LibraryMetaDoc;
  cursors: {
    cabinet: string;
    cabinet_shelf: string;
    borrower: string;
    book: string;
    loan: string;
  };
  lastSyncAt: string | null;
  lastFullReconcileAt?: string | null;
  reconcileVersion?: number;
}

function defaultCache(): MobileLibraryCache {
  return {
    cabinets: {},
    cabinet_shelves: {},
    books: {},
    borrowers: {},
    loans: {},
    meta: { library_name: "אוצר ספרים", default_loan_days: 14 },
    cursors: { cabinet: "", cabinet_shelf: "", borrower: "", book: "", loan: "" },
    lastSyncAt: null,
    lastFullReconcileAt: null,
    reconcileVersion: 0,
  };
}

export function getOrCreateMobileDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = `android-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `android-${Date.now().toString(36)}`;
  }
}

export function loadSavedConnectionConfig(): MobileConnectionConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MobileConnectionConfig;
    if (!parsed?.firebaseConfig?.projectId || !parsed?.email || !parsed?.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveConnectionConfig(cfg: MobileConnectionConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
}

export function clearSavedConnectionConfig(): void {
  localStorage.removeItem(CONFIG_STORAGE_KEY);
}

export function loadMobileCache(): MobileLibraryCache {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return defaultCache();
    const parsed = JSON.parse(raw) as Partial<MobileLibraryCache>;
    return {
      cabinets: parsed.cabinets || {},
      cabinet_shelves: parsed.cabinet_shelves || {},
      books: parsed.books || {},
      borrowers: parsed.borrowers || {},
      loans: parsed.loans || {},
      meta: parsed.meta || { library_name: "אוצר ספרים", default_loan_days: 14 },
      cursors: {
        cabinet: parsed.cursors?.cabinet || "",
        cabinet_shelf: parsed.cursors?.cabinet_shelf || "",
        borrower: parsed.cursors?.borrower || "",
        book: parsed.cursors?.book || "",
        loan: parsed.cursors?.loan || "",
      },
      lastSyncAt: parsed.lastSyncAt || null,
      lastFullReconcileAt: parsed.lastFullReconcileAt || null,
      reconcileVersion: typeof parsed.reconcileVersion === "number" ? parsed.reconcileVersion : 0,
    };
  } catch {
    return defaultCache();
  }
}

const CACHE_SAVE_DEBOUNCE_MS = 600;
let pendingCacheToSave: MobileLibraryCache | null = null;
let cacheSaveTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleFlushHooksInstalled = false;

export function cancelPendingMobileCacheSave(): void {
  pendingCacheToSave = null;
  if (cacheSaveTimer !== null) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
  }
}

export function flushMobileCacheSave(): void {
  if (cacheSaveTimer !== null) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
  }
  const toSave = pendingCacheToSave;
  pendingCacheToSave = null;
  if (!toSave) return;
  void idbSet(CACHE_STORAGE_KEY, toSave);
  try {
    if (localStorage.getItem(CACHE_STORAGE_KEY)) {
      localStorage.removeItem(CACHE_STORAGE_KEY);
    }
  } catch {}
}

function ensureLifecycleFlushHooks(): void {
  if (lifecycleFlushHooksInstalled) return;
  lifecycleFlushHooksInstalled = true;
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
      flushMobileCacheSave();
    });
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushMobileCacheSave();
      }
    });
  }
}

export function saveMobileCache(cache: MobileLibraryCache): void {
  ensureLifecycleFlushHooks();
  pendingCacheToSave = cache;
  if (cacheSaveTimer !== null) {
    clearTimeout(cacheSaveTimer);
  }
  cacheSaveTimer = setTimeout(() => {
    flushMobileCacheSave();
  }, CACHE_SAVE_DEBOUNCE_MS);
}

export async function loadMobileCacheAsync(): Promise<MobileLibraryCache | null> {
  const fromIdb = await idbGet<Partial<MobileLibraryCache>>(CACHE_STORAGE_KEY);
  if (fromIdb && (fromIdb.books || fromIdb.cabinets || fromIdb.cabinet_shelves)) {
    return {
      cabinets: fromIdb.cabinets || {},
      cabinet_shelves: fromIdb.cabinet_shelves || {},
      books: fromIdb.books || {},
      borrowers: fromIdb.borrowers || {},
      loans: fromIdb.loans || {},
      meta: fromIdb.meta || { library_name: "אוצר ספרים", default_loan_days: 14 },
      cursors: {
        cabinet: fromIdb.cursors?.cabinet || "",
        cabinet_shelf: fromIdb.cursors?.cabinet_shelf || "",
        borrower: fromIdb.cursors?.borrower || "",
        book: fromIdb.cursors?.book || "",
        loan: fromIdb.cursors?.loan || "",
      },
      lastSyncAt: fromIdb.lastSyncAt || null,
      lastFullReconcileAt: fromIdb.lastFullReconcileAt || null,
      reconcileVersion: typeof fromIdb.reconcileVersion === "number" ? fromIdb.reconcileVersion : 0,
    };
  }
  // Migrate from legacy localStorage if exists
  const legacy = loadMobileCache();
  if (Object.keys(legacy.books).length > 0 || Object.keys(legacy.cabinets).length > 0) {
    await idbSet(CACHE_STORAGE_KEY, legacy);
    try { localStorage.removeItem(CACHE_STORAGE_KEY); } catch {}
    return legacy;
  }
  return null;
}

export function loadRelayHistory(): RelaySentItem[] {
  return loadRelayHistoryFromStorage();
}

export function saveRelayHistory(items: RelaySentItem[]): void {
  saveRelayHistoryToStorage(items);
}

export function formatFirebaseErrorHe(err: unknown): string {
  const code = String((err as { code?: string })?.code || "");
  const msg = String((err as { message?: string })?.message || err || "");
  if (code.includes("wrong-password") || code.includes("invalid-credential")) {
    return "אימייל או סיסמת הניהול ב-Firebase שגויים";
  }
  if (code.includes("user-not-found")) {
    return "משתמש הניהול לא נמצא ב-Firebase Auth";
  }
  if (code.includes("permission-denied")) {
    return "שגיאת הרשאות Firestore — בדוק את חוקי האבטחה והאימות";
  }
  if (code.includes("unavailable") || msg.toLowerCase().includes("network") || msg.toLowerCase().includes("offline")) {
    return "אין חיבור רשת זמין — המערכת פועלת על המטמון המקומי";
  }
  if (msg.includes("cannot be written because its size") || msg.includes("exceeds the maximum allowed size")) {
    return "משקל התמונות הכולל חרג ממגבלת הענן (1MB) — המערכת כעת דוחסת אותן אוטומטית לפני השידור.";
  }
  return msg || "שגיאת תקשורת מול הענן";
}

export class MobileOtzarClient {
  private app: FirebaseApp | null = null;
  private firestore: Firestore | null = null;
  private appSeq = 0;
  private unsubscribers: Unsubscribe[] = [];
  private deviceId = getOrCreateMobileDeviceId();
  private authEmail = "";
  private cache: MobileLibraryCache = loadMobileCache();
  private snapshot: SyncSnapshot = {
    connected: false,
    connecting: false,
    offline: false,
    lastSyncAt: this.cache.lastSyncAt,
    error: null,
    deviceId: this.deviceId,
    projectId: null,
  };
  private onChange: () => void;
  private onStringsChange?: (records: Record<string, StringOverrideRecord>) => void;

  private entityVersions: Record<MobileSyncEntity, number> = {
    cabinet: 0,
    cabinet_shelf: 0,
    book: 0,
    borrower: 0,
    loan: 0,
  };
  private sortedDataMemo: {
    cabinet: { version: number; items: CabinetDoc[] };
    cabinet_shelf: { version: number; items: UnifiedShelfDoc[] };
    book: { version: number; items: BookDoc[] };
    borrower: { version: number; items: BorrowerDoc[] };
    loan: { version: number; items: LoanDoc[] };
  } = {
    cabinet: { version: -1, items: [] },
    cabinet_shelf: { version: -1, items: [] },
    book: { version: -1, items: [] },
    borrower: { version: -1, items: [] },
    loan: { version: -1, items: [] },
  };

  private bumpEntityVersion(entity?: MobileSyncEntity): void {
    if (entity) {
      this.entityVersions[entity] += 1;
      return;
    }
    this.entityVersions.cabinet += 1;
    this.entityVersions.cabinet_shelf += 1;
    this.entityVersions.book += 1;
    this.entityVersions.borrower += 1;
    this.entityVersions.loan += 1;
  }

  private hydrator = createSingleFlightHydrator<MobileLibraryCache>(
    () => loadMobileCacheAsync(),
    (stored) => {
      this.cache = stored;
      this.bumpEntityVersion();
      this.snapshot.lastSyncAt = stored.lastSyncAt;
      this.onChange();
    }
  );

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  public setOnStringsChange(cb?: (records: Record<string, StringOverrideRecord>) => void): void {
    this.onStringsChange = cb;
  }

  public getSnapshot(): SyncSnapshot {
    return { ...this.snapshot };
  }

  public getData() {
    if (this.sortedDataMemo.cabinet.version !== this.entityVersions.cabinet) {
      this.sortedDataMemo.cabinet = {
        version: this.entityVersions.cabinet,
        items: Object.values(this.cache.cabinets)
          .filter((c) => !c.deleted_at)
          .sort((a, b) => a.code.localeCompare(b.code, "he")),
      };
    }
    if (this.sortedDataMemo.cabinet_shelf.version !== this.entityVersions.cabinet_shelf) {
      this.sortedDataMemo.cabinet_shelf = {
        version: this.entityVersions.cabinet_shelf,
        items: Object.values(this.cache.cabinet_shelves || {})
          .filter((s) => !s.deleted_at)
          .sort((a, b) => a.shelf_number - b.shelf_number),
      };
    }
    if (this.sortedDataMemo.book.version !== this.entityVersions.book) {
      this.sortedDataMemo.book = {
        version: this.entityVersions.book,
        items: Object.values(this.cache.books)
          .filter((b) => !b.deleted_at)
          .sort((a, b) => a.title.localeCompare(b.title, "he")),
      };
    }
    if (this.sortedDataMemo.borrower.version !== this.entityVersions.borrower) {
      this.sortedDataMemo.borrower = {
        version: this.entityVersions.borrower,
        items: Object.values(this.cache.borrowers)
          .filter((br) => !br.deleted_at)
          .sort((a, b) => a.full_name.localeCompare(b.full_name, "he")),
      };
    }
    if (this.sortedDataMemo.loan.version !== this.entityVersions.loan) {
      this.sortedDataMemo.loan = {
        version: this.entityVersions.loan,
        items: Object.values(this.cache.loans)
          .filter((l) => !l.deleted_at)
          .sort((a, b) => (b.loan_date || "").localeCompare(a.loan_date || "")),
      };
    }
    return {
      cabinets: this.sortedDataMemo.cabinet.items,
      cabinetShelves: this.sortedDataMemo.cabinet_shelf.items,
      books: this.sortedDataMemo.book.items,
      borrowers: this.sortedDataMemo.borrower.items,
      loans: this.sortedDataMemo.loan.items,
      meta: this.cache.meta,
    };
  }

  public async disconnect(): Promise<void> {
    flushMobileCacheSave();
    for (const u of this.unsubscribers) {
      try {
        u();
      } catch {}
    }
    this.unsubscribers = [];
    this.firestore = null;
    if (this.app) {
      try {
        await deleteApp(this.app);
      } catch {}
      this.app = null;
    }
    this.snapshot.connected = false;
    this.snapshot.connecting = false;
    this.onChange();
  }

  public ensureCacheHydrated(): Promise<void> {
    return this.hydrator.ensureHydrated();
  }

  public hydrateCache(): Promise<void> {
    return this.ensureCacheHydrated();
  }

  public clearCache(): void {
    cancelPendingMobileCacheSave();
    this.hydrator.markSuperseded();
    this.cache = defaultCache();
    this.bumpEntityVersion();
    void idbRemove(CACHE_STORAGE_KEY);
    try { localStorage.removeItem(CACHE_STORAGE_KEY); } catch {}
    this.snapshot.lastSyncAt = null;
    this.onChange();
  }

  public async connect(cfg: MobileConnectionConfig): Promise<void> {
    await this.disconnect();
    await this.ensureCacheHydrated();
    const connectSeq = ++this.appSeq;
    this.snapshot.connecting = true;
    this.snapshot.error = null;
    this.snapshot.projectId = cfg.firebaseConfig.projectId;
    this.onChange();

    try {
      const app = initializeApp(cfg.firebaseConfig, `otzar-mobile-${connectSeq}`);
      const auth = getAuth(app);
      const fsClient = initializeFirestore(app, { experimentalForceLongPolling: cfg.forceLongPolling !== false });
      await signInWithEmailAndPassword(auth, cfg.email.trim(), cfg.password);
      if (this.appSeq !== connectSeq) {
        try { await deleteApp(app); } catch {}
        return;
      }
      this.authEmail = cfg.email.trim();

      this.app = app;
      this.firestore = fsClient;
      this.snapshot.connected = true;
      this.snapshot.connecting = false;
      this.snapshot.offline = false;
      this.onChange();
      void this.pullUiStrings().catch(() => {});

      await this.pullAllDeltas();
      if (this.appSeq !== connectSeq) return;
      await this.startListeners(connectSeq);
    } catch (err) {
      if (this.appSeq !== connectSeq) return;
      this.snapshot.connected = false;
      this.snapshot.connecting = false;
      this.snapshot.offline = !navigator.onLine;
      this.snapshot.error = formatFirebaseErrorHe(err);
      this.onChange();
      throw new Error(this.snapshot.error);
    }
  }

  public async syncNow(): Promise<void> {
    await this.ensureCacheHydrated();
    if (!this.firestore) return;
    await this.pullAllDeltas({ fullReconcile: false });
  }

  private applyDoc(entity: MobileSyncEntity, id: string, raw: Record<string, unknown>) {
    const syncId = String(raw.sync_id || id);
    const updatedAt = String(raw.updated_at || "");
    const deletedAt = raw.deleted_at ? String(raw.deleted_at) : null;

    if (entity === "cabinet") {
      this.bumpEntityVersion("cabinet");
      this.cache.cabinets[syncId] = {
        sync_id: syncId,
        code: String(raw.code || ""),
        main_subject: String(raw.main_subject || ""),
        shelves_count: Number(raw.shelves_count) || 5,
        x: Number(raw.x) || 40,
        y: Number(raw.y) || 40,
        width: Number(raw.width) || 150,
        height: Number(raw.height) || 64,
        width_cm: raw.width_cm != null ? Number(raw.width_cm) : null,
        depth_cm: raw.depth_cm != null ? Number(raw.depth_cm) : null,
        height_cm: raw.height_cm != null ? Number(raw.height_cm) : null,
        wall_thickness_cm: raw.wall_thickness_cm != null ? Number(raw.wall_thickness_cm) : null,
        shelf_thickness_cm: raw.shelf_thickness_cm != null ? Number(raw.shelf_thickness_cm) : null,
        internal_dividers: raw.internal_dividers != null ? Number(raw.internal_dividers) : 0,
        left_wall_mode: parseSideWallMode(raw.left_wall_mode),
        right_wall_mode: parseSideWallMode(raw.right_wall_mode),
        shelf_widths_json: raw.shelf_widths_json ? String(raw.shelf_widths_json) : "{}",
        rotation: Number(raw.rotation) || 0,
        lock_position: raw.lock_position === true || raw.lock_position === "true" || Number(raw.lock_position) === 1 ? 1 : 0,
        lock_dimensions: raw.lock_dimensions === true || raw.lock_dimensions === "true" || Number(raw.lock_dimensions) === 1 ? 1 : 0,
        updated_at: updatedAt,
        deleted_at: deletedAt,
      };
    } else if (entity === "cabinet_shelf") {
      if (!this.cache.cabinet_shelves) this.cache.cabinet_shelves = {};
      const existing = this.cache.cabinet_shelves[syncId];
      if (existing && String(existing.updated_at || "") > updatedAt) return;
      const keepLocalPendingCount = hasPendingExpectedCount(syncId);
      const hasRemoteExpected = Object.prototype.hasOwnProperty.call(raw, "expected_book_count");
      const nextExpectedCount = keepLocalPendingCount
        ? existing?.expected_book_count ?? null
        : hasRemoteExpected
        ? raw.expected_book_count == null || raw.expected_book_count === ""
          ? null
          : Number.isFinite(Number(raw.expected_book_count))
          ? Math.max(0, Math.min(500, Math.round(Number(raw.expected_book_count))))
          : null
        : existing?.expected_book_count ?? null;
      const hasRemoteCountedAt = Object.prototype.hasOwnProperty.call(raw, "expected_book_counted_at");
      const nextExpectedCountedAt = keepLocalPendingCount
        ? existing?.expected_book_counted_at ?? null
        : hasRemoteCountedAt
        ? raw.expected_book_counted_at
          ? String(raw.expected_book_counted_at)
          : null
        : hasRemoteExpected && nextExpectedCount == null
        ? null
        : existing?.expected_book_counted_at ?? null;
      const hasOvCab = Object.prototype.hasOwnProperty.call(raw, "overflow_cabinet_sync_id");
      const nextOvCab = hasOvCab
        ? raw.overflow_cabinet_sync_id ? String(raw.overflow_cabinet_sync_id).trim() || null : null
        : existing?.overflow_cabinet_sync_id ?? null;
      const hasOvSide = Object.prototype.hasOwnProperty.call(raw, "overflow_side");
      const nextOvSide = hasOvSide
        ? parseOverflowSide(raw.overflow_side)
        : hasOvCab && !nextOvCab ? null : existing?.overflow_side ?? null;
      const hasOvW = Object.prototype.hasOwnProperty.call(raw, "overflow_width_cm");
      const nextOvW = hasOvW
        ? raw.overflow_width_cm != null && raw.overflow_width_cm !== "" && Number.isFinite(Number(raw.overflow_width_cm))
          ? Number(raw.overflow_width_cm) : null
        : hasOvCab && !nextOvCab ? null : existing?.overflow_width_cm ?? null;
      const hasOvOff = Object.prototype.hasOwnProperty.call(raw, "overflow_offset_cm");
      const nextOvOff = hasOvOff
        ? raw.overflow_offset_cm != null && raw.overflow_offset_cm !== "" && Number.isFinite(Number(raw.overflow_offset_cm))
          ? Number(raw.overflow_offset_cm) : null
        : hasOvCab && !nextOvCab ? null : existing?.overflow_offset_cm ?? null;
      const hasOvLabel = Object.prototype.hasOwnProperty.call(raw, "shelf_display_label");
      const nextOvLabel = hasOvLabel
        ? raw.shelf_display_label != null ? String(raw.shelf_display_label).trim() || null : null
        : hasOvCab && !nextOvCab ? null : existing?.shelf_display_label ?? null;
      this.bumpEntityVersion("cabinet_shelf");
      this.cache.cabinet_shelves[syncId] = {
        sync_id: syncId,
        cabinet_sync_id: String(raw.cabinet_sync_id || existing?.cabinet_sync_id || ""),
        cabinet_code: raw.cabinet_code ? String(raw.cabinet_code) : existing?.cabinet_code,
        shelf_number: normalizeShelfNumber(raw.shelf_number ?? existing?.shelf_number ?? 1),
        shelf_type: parseShelfType(raw.shelf_type ?? existing?.shelf_type),
        width_cm: Math.max(1, Number(raw.width_cm ?? existing?.width_cm ?? 80) || 80),
        standing_cm: Math.max(0, Number(raw.standing_cm ?? existing?.standing_cm ?? 0) || 0),
        lying_cm: Math.max(0, Number(raw.lying_cm ?? existing?.lying_cm ?? 0) || 0),
        measured_at: raw.measured_at ? String(raw.measured_at) : null,
        expected_book_count: nextExpectedCount,
        expected_book_counted_at: nextExpectedCountedAt,
        overflow_cabinet_sync_id: nextOvCab,
        overflow_side: nextOvSide,
        overflow_width_cm: nextOvW,
        overflow_offset_cm: nextOvOff,
        shelf_display_label: nextOvLabel,
        updated_at: updatedAt,
        deleted_at: deletedAt,
      };
    } else if (entity === "borrower") {
      this.bumpEntityVersion("borrower");
      this.cache.borrowers[syncId] = {
        sync_id: syncId,
        full_name: String(raw.full_name || ""),
        shiur_group: String(raw.shiur_group || ""),
        phone: String(raw.phone || ""),
        notes: String(raw.notes || ""),
        updated_at: updatedAt,
        deleted_at: deletedAt,
      };
    } else if (entity === "book") {
      const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [];
      this.bumpEntityVersion("book");
      this.cache.books[syncId] = {
        sync_id: syncId,
        barcode: String(raw.barcode || ""),
        barcode_status: String(raw.barcode_status || "assigned"),
        title: String(raw.title || ""),
        titles_json: raw.titles_json ? String(raw.titles_json) : Array.isArray(raw.titles) ? JSON.stringify(raw.titles) : undefined,
        set_name: raw.set_name ? String(raw.set_name) : undefined,
        sub_series: raw.sub_series ? String(raw.sub_series) : undefined,
        set_global_number: raw.set_global_number != null ? Number(raw.set_global_number) : null,
        set_global_end: raw.set_global_end != null ? Number(raw.set_global_end) : null,
        coverage_range: raw.coverage_range ? String(raw.coverage_range) : undefined,
        author: String(raw.author || ""),
        authors_json: raw.authors_json ? String(raw.authors_json) : Array.isArray(raw.authors) ? JSON.stringify(raw.authors) : undefined,
        volume: String(raw.volume || ""),
        publisher: String(raw.publisher || ""),
        pub_year: String(raw.pub_year || ""),
        edition: String(raw.edition || ""),
        category: String(raw.category || ""),
        categories_json: raw.categories_json ? String(raw.categories_json) : Array.isArray(raw.categories) ? JSON.stringify(raw.categories) : undefined,
        format_size: raw.format_size ? String(raw.format_size) : undefined,
        thickness_mm: raw.thickness_mm != null ? Number(raw.thickness_mm) : null,
        thickness_source: raw.thickness_source ? String(raw.thickness_source) : "",
        placement_orientation: raw.placement_orientation === "lying_top" ? "lying_top" : "standing",
        tags,
        cabinet_sync_id: raw.cabinet_sync_id ? String(raw.cabinet_sync_id) : null,
        cabinet_code: raw.cabinet_code ? String(raw.cabinet_code) : null,
        shelf_number: raw.shelf_number != null ? Number(raw.shelf_number) : null,
        notes: String(raw.notes || ""),
        status: String(raw.status || "available"),
        location_updated_at: raw.location_updated_at
          ? String(raw.location_updated_at)
          : raw.created_at
          ? String(raw.created_at)
          : updatedAt,
        updated_at: updatedAt,
        deleted_at: deletedAt,
        normalized_search: raw.normalized_search ? String(raw.normalized_search) : undefined,
      };
    } else if (entity === "loan") {
      this.bumpEntityVersion("loan");
      this.cache.loans[syncId] = {
        sync_id: syncId,
        book_sync_id: raw.book_sync_id ? String(raw.book_sync_id) : null,
        book_barcode: String(raw.book_barcode || ""),
        borrower_sync_id: raw.borrower_sync_id ? String(raw.borrower_sync_id) : null,
        loan_date: String(raw.loan_date || ""),
        due_date: String(raw.due_date || ""),
        return_date: raw.return_date ? String(raw.return_date) : null,
        updated_at: updatedAt,
        deleted_at: deletedAt,
      };
    }
  }

  private getSyncCursorState() {
    return {
      cursors: this.cache.cursors,
      lastSyncAt: this.cache.lastSyncAt,
      lastSmallReconcileAt: this.cache.lastFullReconcileAt,
      hasCachedCabinets: Object.keys(this.cache.cabinets).length > 0,
      hasCachedCabinetShelves: Object.keys(this.cache.cabinet_shelves || {}).length > 0,
      hasCachedBooks: Object.keys(this.cache.books).length > 0,
      hasCachedBorrowers: Object.keys(this.cache.borrowers).length > 0,
      hasCachedLoans: Object.keys(this.cache.loans).length > 0,
    };
  }

  private async flushQueuedExpectedCounts(): Promise<void> {
    if (!this.firestore) return;
    const fsClient = this.firestore;
    await flushPendingExpectedCounts(async (item) => {
      await setDoc(
        doc(fsClient, "cabinet_shelves", item.sync_id),
        {
          sync_id: item.sync_id,
          cabinet_sync_id: item.cabinet_sync_id,
          cabinet_code: item.cabinet_code,
          shelf_number: item.shelf_number,
          expected_book_count: item.expected_book_count,
          expected_book_counted_at: item.expected_book_counted_at,
          updated_at: item.updated_at,
          source_device: this.deviceId,
        },
        { merge: true }
      );
    });
  }

  private async pullAllDeltas(options?: { fullReconcile?: boolean }): Promise<void> {
    await this.ensureCacheHydrated();
    if (!this.firestore) return;
    const fsClient = this.firestore;
    await this.flushQueuedExpectedCounts().catch(() => {});

    let metaChanged = false;
    try {
      const metaSnap = await getDoc(doc(fsClient, "library_meta", "settings"));
      if (metaSnap.exists()) {
        const m = metaSnap.data();
        const remoteMetaUpdated = String(m.updated_at || "");
        if (!remoteMetaUpdated || remoteMetaUpdated !== String(this.cache.meta.updated_at || "")) {
          metaChanged = true;
        }
        this.cache.meta = {
          library_name: String(m.library_name || this.cache.meta.library_name || "אוצר ספרים"),
          default_loan_days: Number(m.default_loan_days) || 14,
          map_entrance: m.map_entrance || this.cache.meta.map_entrance,
          room_dimensions: m.room_dimensions || this.cache.meta.room_dimensions,
          default_wall_thickness_cm: m.default_wall_thickness_cm != null ? Number(m.default_wall_thickness_cm) : this.cache.meta.default_wall_thickness_cm,
          default_shelf_thickness_cm: m.default_shelf_thickness_cm != null ? Number(m.default_shelf_thickness_cm) : this.cache.meta.default_shelf_thickness_cm,
          default_cabinet_height_cm: m.default_cabinet_height_cm != null ? Number(m.default_cabinet_height_cm) : this.cache.meta.default_cabinet_height_cm,
          volume_notation_rules: Array.isArray(m.volume_notation_rules)
            ? m.volume_notation_rules
            : this.cache.meta.volume_notation_rules,
          book_display_layout: m.book_display_layout
            ? sanitizeBookDisplayLayoutConfig(m.book_display_layout)
            : this.cache.meta.book_display_layout,
          category_taxonomy: m.category_taxonomy
            ? sanitizeCategoryTaxonomy(m.category_taxonomy)
            : this.cache.meta.category_taxonomy,
          updated_at: remoteMetaUpdated,
        };
      }
    } catch {}

    const explicitFullReconcile = Boolean(options?.fullReconcile);
    const syncState = this.getSyncCursorState();

    const mapCols: Array<{ col: string; entity: MobileSyncEntity }> = [
      { col: "cabinets", entity: "cabinet" },
      { col: "cabinet_shelves", entity: "cabinet_shelf" },
      { col: "borrowers", entity: "borrower" },
      { col: "books", entity: "book" },
      { col: "loans", entity: "loan" },
    ];

    let anyDataChanged = false;
    let cursorAdvanced = false;
    let didSmallReconcile = false;

    for (const { col, entity } of mapCols) {
      const plan = resolveEntitySyncPlan(entity, syncState, { fullReconcile: explicitFullReconcile });
      const initialCursor = plan.fullScan ? "" : plan.cursor;
      const prevCursor = String(this.cache.cursors[entity] || "");
      let maxCursor = prevCursor || initialCursor;
      let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
      const seenIds = plan.fullScan ? new Set<string>() : null;
      let hitPageCap = false;
      for (let page = 0; page < 100; page++) {
        const constraints: QueryConstraint[] = [];
        if (initialCursor) {
          constraints.push(where("updated_at", ">", initialCursor));
        }
        constraints.push(orderBy("updated_at", "asc"));
        if (lastDoc) {
          constraints.push(startAfter(lastDoc));
        }
        constraints.push(limit(200));
        const q = query(collection(fsClient, col), ...constraints);
        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        if (snap.empty) break;
        anyDataChanged = true;
        for (const d of snap.docs) {
          const data = d.data();
          const u = String(data.updated_at || "");
          if (u && u > maxCursor) maxCursor = u;
          if (seenIds) seenIds.add(String(data.sync_id || d.id));
          this.applyDoc(entity, d.id, data);
        }
        lastDoc = snap.docs[snap.docs.length - 1] ?? null;
        if (snap.size < 200) break;
        if (page === 99) hitPageCap = true;
      }
      if (seenIds && !hitPageCap && seenIds.size > 0) {
        const map =
          entity === "cabinet"
            ? this.cache.cabinets
            : entity === "cabinet_shelf"
            ? (this.cache.cabinet_shelves ||= {})
            : entity === "borrower"
            ? this.cache.borrowers
            : entity === "book"
            ? this.cache.books
            : this.cache.loans;
        for (const cachedKey of Object.keys(map)) {
          if (!seenIds.has(cachedKey)) {
            delete map[cachedKey];
            this.bumpEntityVersion(entity);
            anyDataChanged = true;
          }
        }
      }
      if (maxCursor && maxCursor !== prevCursor) {
        this.cache.cursors[entity] = maxCursor;
        cursorAdvanced = true;
      }
      if (plan.fullScan && entity === "cabinet") {
        didSmallReconcile = true;
      }
    }

    const nowIso = new Date().toISOString();
    const shouldPersist =
      anyDataChanged ||
      cursorAdvanced ||
      metaChanged ||
      explicitFullReconcile ||
      didSmallReconcile ||
      !this.cache.lastSyncAt;

    if (shouldPersist) {
      this.cache.lastSyncAt = nowIso;
      if (explicitFullReconcile || didSmallReconcile) {
        this.cache.reconcileVersion = 1;
        this.cache.lastFullReconcileAt = nowIso;
      }
      saveMobileCache(this.cache);
    }
    this.snapshot.lastSyncAt = this.cache.lastSyncAt || nowIso;
    this.snapshot.error = null;
    this.onChange();
  }

  private async startListeners(expectedSeq?: number): Promise<void> {
    await this.ensureCacheHydrated();
    if (!this.firestore || (expectedSeq !== undefined && this.appSeq !== expectedSeq)) return;
    const fsClient = this.firestore;

    const entities: Array<{ col: string; entity: MobileSyncEntity }> = [
      { col: "cabinets", entity: "cabinet" },
      { col: "cabinet_shelves", entity: "cabinet_shelf" },
      { col: "borrowers", entity: "borrower" },
      { col: "books", entity: "book" },
      { col: "loans", entity: "loan" },
    ];
    const listenerSyncState = this.getSyncCursorState();

    for (const { col, entity } of entities) {
      const cursor = resolveListenerCursor(entity, listenerSyncState);
      const q = cursor
        ? query(collection(fsClient, col), where("updated_at", ">", cursor), orderBy("updated_at", "asc"), limit(100))
        : query(collection(fsClient, col), orderBy("updated_at", "asc"), limit(100));
      let first = true;
      const unsub = onSnapshot(q, (snap) => {
        if (first) {
          first = false;
          return;
        }
        const changes = snap.docChanges().filter((c) => c.type === "added" || c.type === "modified");
        if (changes.length === 0) return;
        const windowSaturated = snap.docs.length >= 100;
        let maxU = this.cache.cursors[entity] || "";
        for (const ch of changes) {
          const data = ch.doc.data();
          const u = String(data.updated_at || "");
          if (u && u > maxU) maxU = u;
          this.applyDoc(entity, ch.doc.id, data);
        }
        if (!windowSaturated) {
          this.cache.cursors[entity] = maxU;
        }
        const nowIso = new Date().toISOString();
        this.cache.lastSyncAt = nowIso;
        this.snapshot.lastSyncAt = nowIso;
        saveMobileCache(this.cache);
        this.onChange();
        if (windowSaturated) {
          void this.pullAllDeltas().catch(() => {});
        }
      });
      this.unsubscribers.push(unsub);
    }

    // Non-blocking listener for live library_meta/settings updates (including book_display_layout)
    let firstMeta = true;
    const unsubMeta = onSnapshot(
      doc(fsClient, "library_meta", "settings"),
      (snap) => {
        if (firstMeta) {
          firstMeta = false;
          return;
        }
        if (!snap.exists()) return;
        const m = snap.data();
        this.cache.meta = {
          library_name: String(m.library_name || this.cache.meta.library_name || "אוצר ספרים"),
          default_loan_days: Number(m.default_loan_days) || 14,
          map_entrance: m.map_entrance || this.cache.meta.map_entrance,
          room_dimensions: m.room_dimensions || this.cache.meta.room_dimensions,
          default_wall_thickness_cm: m.default_wall_thickness_cm != null ? Number(m.default_wall_thickness_cm) : this.cache.meta.default_wall_thickness_cm,
          default_shelf_thickness_cm: m.default_shelf_thickness_cm != null ? Number(m.default_shelf_thickness_cm) : this.cache.meta.default_shelf_thickness_cm,
          default_cabinet_height_cm: m.default_cabinet_height_cm != null ? Number(m.default_cabinet_height_cm) : this.cache.meta.default_cabinet_height_cm,
          volume_notation_rules: Array.isArray(m.volume_notation_rules)
            ? m.volume_notation_rules
            : this.cache.meta.volume_notation_rules,
          book_display_layout: m.book_display_layout
            ? sanitizeBookDisplayLayoutConfig(m.book_display_layout)
            : this.cache.meta.book_display_layout,
          category_taxonomy: m.category_taxonomy
            ? sanitizeCategoryTaxonomy(m.category_taxonomy)
            : this.cache.meta.category_taxonomy,
          updated_at: String(m.updated_at || ""),
        };
        saveMobileCache(this.cache);
        this.onChange();
      },
      () => {
        // Non-fatal: cached meta remains active offline
      }
    );
    this.unsubscribers.push(unsubMeta);

    // Non-blocking listener for live UI string overrides
    let firstStrings = true;
    const unsubStrings = onSnapshot(
      query(collection(fsClient, "ui_strings"), limit(500)),
      (snap) => {
        if (firstStrings) {
          firstStrings = false;
          return;
        }
        const map: Record<string, StringOverrideRecord> = {};
        for (const d of snap.docs) {
          const data = d.data();
          if (typeof data.value === "string") {
            map[d.id] = {
              value: data.value,
              defaultValueSnapshot: typeof data.defaultValueSnapshot === "string" ? data.defaultValueSnapshot : undefined,
              updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
              promoted_desktop: Boolean(data.promoted_desktop),
              promoted_mobile: Boolean(data.promoted_mobile),
            };
          }
        }
        this.onStringsChange?.(map);
      },
      () => {
        // Non-fatal: cached strings remain active offline
      }
    );
    this.unsubscribers.push(unsubStrings);
  }

  public async pullUiStrings(): Promise<void> {
    if (!this.firestore) return;
    const snap = await getDocs(query(collection(this.firestore, "ui_strings"), limit(500)));
    const map: Record<string, StringOverrideRecord> = {};
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.value === "string") {
        map[d.id] = {
          value: data.value,
          defaultValueSnapshot: typeof data.defaultValueSnapshot === "string" ? data.defaultValueSnapshot : undefined,
          updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
          promoted_desktop: Boolean(data.promoted_desktop),
          promoted_mobile: Boolean(data.promoted_mobile),
        };
      }
    }
    this.onStringsChange?.(map);
  }

  public async sendRelayPhotos(params: {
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
  }): Promise<string> {
    if (!this.firestore) {
      throw new Error("לא מחובר לענן Firebase כרגע. בדוק חיבור לאינטרנט והגדרות.");
    }
    return sendRelayPhotosWithReliability({
      fsClient: this.firestore,
      deviceId: this.deviceId,
      clientRelayId: params.clientRelayId,
      mainBase64: params.mainBase64,
      extraBase64s: params.extraBase64s,
      cabinetSyncId: params.cabinetSyncId,
      cabinetCode: params.cabinetCode,
      shelfNumber: params.shelfNumber,
      setBatchId: params.setBatchId,
      isShelfSet: params.isShelfSet,
      presetSetName: params.presetSetName,
      titleImagesCount: params.titleImagesCount,
      copiesCount: params.copiesCount,
      shelfMeasuredAt: params.shelfMeasuredAt,
      legacyItemId: params.legacyItemId,
      legacySetItemIds: params.legacySetItemIds,
      sourceBookBarcode: params.sourceBookBarcode,
      onPickedUp: params.onPickedUp,
      registerCleanup: (fn) => {
        this.unsubscribers.push(fn);
      },
      unregisterCleanup: (fn) => {
        this.unsubscribers = this.unsubscribers.filter((u) => u !== fn);
      },
    });
  }

  public async sendShelfAuditRelay(params: {
    imageBase64: string;
    cabinetSyncId: string | null;
    cabinetCode: string;
    shelfNumber: number;
    reportedWidthCm: number;
    imageRotation: number;
    items: Array<{
      book_sync_id: string | null;
      barcode: string;
      temp_id?: string;
      title: string;
      volume?: string;
      publisher?: string;
      status_choice: "standing" | "lying_top" | "missing";
      seen_order?: number | null;
      added_from_mobile?: boolean;
      pending_catalog_creation?: boolean;
    }>;
    caliperAnchors: Array<{
      book_sync_id: string | null;
      barcode: string;
      title: string;
      thickness_mm: number;
    }>;
  }): Promise<string> {
    if (!this.firestore) {
      throw new Error("לא מחובר לענן Firebase כרגע. בדוק חיבור לאינטרנט והגדרות.");
    }
    const cleanB64 = String(params.imageBase64 || "").trim();
    if (!cleanB64) {
      throw new Error("נדרשת תמונה חזיתית של המדף לשליחה.");
    }
    if (cleanB64.length > 880000) {
      throw new Error("התמונה גדולה ממגבלת השליחה בענן; נסה לצלם שוב.");
    }
    const nowIso = new Date().toISOString();
    const relayId = `mobaudit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const auditPayload = {
      cabinet_sync_id: params.cabinetSyncId,
      cabinet_code: params.cabinetCode,
      shelf_number: Math.max(1, Math.round(params.shelfNumber || 1)),
      reported_width_cm: Math.round((Number(params.reportedWidthCm) || 0) * 10) / 10,
      image_rotation: ((Math.round((params.imageRotation || 0) / 90) * 90) % 360 + 360) % 360,
      items: params.items || [],
      caliper_anchors: params.caliperAnchors || [],
    };
    await setDoc(doc(this.firestore, "ai_relay_queue", relayId), {
      relay_id: relayId,
      relay_type: "shelf_audit",
      image_base64: cleanB64,
      mime_type: "image/jpeg",
      default_cabinet_sync_id: params.cabinetSyncId,
      default_cabinet_code: params.cabinetCode,
      default_shelf_number: Math.max(1, Math.round(params.shelfNumber || 1)),
      shelf_audit_json: JSON.stringify(auditPayload),
      created_at: nowIso,
      device_id: this.deviceId,
    });
    return relayId;
  }

  public isConnected(): boolean {
    return Boolean(this.firestore && this.snapshot.connected);
  }

  /**
   * Economical Delta Sync for isolated legacy_import_items (IndexedDB cached + updated_at cursor).
   */
  public async syncLegacyImportItemsDelta(): Promise<{ pulled: number; total: number }> {
    if (!this.firestore) {
      throw new Error("לא מחובר לענן Firebase כרגע.");
    }
    const cache = await loadLegacyItemsCache();
    const fsClient = this.firestore;
    const initialCursor = cache.cursor || "";
    let maxUpdated = initialCursor;
    let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
    let pulled = 0;
    const pageSize = 250;

    while (true) {
      const constraints: QueryConstraint[] = [];
      if (initialCursor) constraints.push(where("updated_at", ">", initialCursor));
      constraints.push(orderBy("updated_at", "asc"));
      if (lastDoc) constraints.push(startAfter(lastDoc));
      constraints.push(limit(pageSize));
      const snap = await getDocs(query(collection(fsClient, "legacy_import_items"), ...constraints));
      if (snap.empty) break;
      for (const d of snap.docs) {
        const data = d.data() as LegacyImportItemDoc;
        const id = String(data.id || d.id);
        if (!id) continue;
        cache.items[id] = { ...data, id };
        pulled++;
        const u = String(data.updated_at || "");
        if (u && u > maxUpdated) maxUpdated = u;
      }
      lastDoc = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < pageSize) break;
    }
    const cursor = maxUpdated;

    if (pulled > 0) {
      cache.cursor = cursor;
      cache.lastSyncAt = new Date().toISOString();
      await saveLegacyItemsCache(cache);
    }
    return { pulled, total: Object.keys(cache.items).length };
  }

  public async submitLegacyVerifyRequest(req: LegacyQueuedVerifyRequest): Promise<void> {
    if (!this.firestore) {
      throw new Error("לא מחובר לענן Firebase כרגע.");
    }
    await setDoc(doc(this.firestore, "legacy_verify_requests", req.request_id), {
      request_id: req.request_id,
      item_id: req.item_id,
      action: req.action,
      ...(req.copies != null ? { copies: req.copies } : {}),
      ...(req.cabinet_sync_id ? { cabinet_sync_id: req.cabinet_sync_id } : {}),
      ...(req.cabinet_code ? { cabinet_code: req.cabinet_code } : {}),
      ...(req.shelf_number != null ? { shelf_number: req.shelf_number } : {}),
      ...(typeof req.author === "string" ? { author: req.author } : {}),
      ...(typeof req.publisher === "string" ? { publisher: req.publisher } : {}),
      ...(typeof req.pub_year === "string" ? { pub_year: req.pub_year } : {}),
      ...(typeof req.title === "string" ? { title: req.title } : {}),
      ...(typeof req.notes_append === "string" ? { notes_append: req.notes_append } : {}),
      ...(req.apply_to_set ? { apply_to_set: true } : {}),
      created_at: req.created_at,
      device_id: this.deviceId,
    });
  }

  public async submitBugReport(params: {
    reportId?: string;
    reportType?: "bug" | "idea";
    title: string;
    description: string;
    category: string;
    diagnostics: string;
    contextText?: string;
    screenshotBase64?: string | null;
  }): Promise<{ ok: boolean; reportId: string }> {
    if (!this.firestore) {
      throw new Error("המכשיר לא מחובר לענן Firebase כרגע.");
    }
    const randBytes = new Uint8Array(4);
    globalThis.crypto.getRandomValues(randBytes);
    const randHex = Array.from(randBytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const reportId = params.reportId?.trim() || `mobrep_${Date.now()}_${randHex}`;
    const rawVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "unknown";
    const safeShot = params.screenshotBase64 && params.screenshotBase64.length <= 420_000
      ? params.screenshotBase64
      : null;
    await setDoc(doc(this.firestore, "bug_reports", reportId), {
      report_id: reportId,
      report_type: params.reportType === "idea" ? "idea" : "bug",
      title: params.title,
      description: params.description,
      category: params.category || "סנכרון ומובייל",
      platform: "Mobile",
      app_version: rawVer.startsWith("v") ? rawVer : `v${rawVer}`,
      diagnostics: params.diagnostics || "{}",
      context_text: params.contextText || "",
      screenshot_base64: safeShot,
      user_email: this.authEmail || "mobile-user",
      status: "open",
      created_at: new Date().toISOString(),
    });
    return { ok: true, reportId };
  }

  public async listRecentBugReports(maxItems = 40): Promise<Array<{
    reportId: string;
    reportType: "bug" | "idea";
    title: string;
    category: string;
    description: string;
    contextText: string;
    platform: string;
    appVersion: string;
    screenshotBase64: string | null;
    status: string;
    githubIssueUrl: string | null;
    createdAt: string;
  }>> {
    if (!this.firestore) return [];
    try {
      const q = query(collection(this.firestore, "bug_reports"), orderBy("created_at", "desc"), limit(maxItems));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data() || {};
        return {
          reportId: String(data.report_id || d.id),
          reportType: String(data.report_type || "") === "idea" ? "idea" : "bug",
          title: String(data.title || ""),
          category: String(data.category || "כללי"),
          description: String(data.description || ""),
          contextText: String(data.context_text || ""),
          platform: String(data.platform || "Mobile"),
          appVersion: String(data.app_version || ""),
          screenshotBase64: typeof data.screenshot_base64 === "string" ? data.screenshot_base64 : null,
          status: String(data.status || "open"),
          githubIssueUrl: typeof data.github_issue_url === "string" ? data.github_issue_url : null,
          createdAt: String(data.created_at || ""),
        };
      });
    } catch {
      return [];
    }
  }

  public async checkoutBooks(params: {
    books: BookDoc[];
    borrower: BorrowerDoc;
    loanDays?: number;
  }): Promise<void> {
    if (!this.firestore) {
      throw new Error("אין חיבור פעיל ל-Firebase לביצוע השאלה");
    }
    const days = params.loanDays || this.cache.meta.default_loan_days || 14;
    const now = new Date();
    const due = new Date(now.getTime() + days * 86400000);
    const nowIso = now.toISOString();
    const dueIso = due.toISOString();

    const batch = writeBatch(this.firestore);
    for (const bk of params.books) {
      const loanSyncId = `mobloan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const loanPayload: LoanDoc = {
        sync_id: loanSyncId,
        book_sync_id: bk.sync_id,
        book_barcode: bk.barcode,
        borrower_sync_id: params.borrower.sync_id,
        loan_date: nowIso,
        due_date: dueIso,
        return_date: null,
        updated_at: nowIso,
        deleted_at: null,
      };
      batch.set(doc(this.firestore, "loans", loanSyncId), {
        ...loanPayload,
        source_device: this.deviceId,
      });
      batch.set(
        doc(this.firestore, "books", bk.sync_id),
        {
          sync_id: bk.sync_id,
          status: "loaned",
          updated_at: nowIso,
          source_device: this.deviceId,
        },
        { merge: true }
      );
      this.cache.loans[loanSyncId] = loanPayload;
      if (this.cache.books[bk.sync_id]) {
        this.cache.books[bk.sync_id] = {
          ...this.cache.books[bk.sync_id],
          status: "loaned",
          updated_at: nowIso,
        };
      }
    }
    this.bumpEntityVersion("loan");
    this.bumpEntityVersion("book");
    await batch.commit();
    saveMobileCache(this.cache);
    this.onChange();
  }

  public async returnLoan(loan: LoanDoc): Promise<void> {
    if (!this.firestore) {
      throw new Error("אין חיבור פעיל ל-Firebase לביצוע החזרה");
    }
    const nowIso = new Date().toISOString();
    const batch = writeBatch(this.firestore);
    batch.set(
      doc(this.firestore, "loans", loan.sync_id),
      {
        sync_id: loan.sync_id,
        return_date: nowIso,
        updated_at: nowIso,
        source_device: this.deviceId,
      },
      { merge: true }
    );
    const book =
      (loan.book_sync_id && this.cache.books[loan.book_sync_id]) ||
      Object.values(this.cache.books).find((b) => b.barcode === loan.book_barcode && !b.deleted_at);
    if (book) {
      batch.set(
        doc(this.firestore, "books", book.sync_id),
        {
          sync_id: book.sync_id,
          status: "available",
          updated_at: nowIso,
          source_device: this.deviceId,
        },
        { merge: true }
      );
      this.cache.books[book.sync_id] = {
        ...this.cache.books[book.sync_id],
        status: "available",
        updated_at: nowIso,
      };
    }
    if (this.cache.loans[loan.sync_id]) {
      this.cache.loans[loan.sync_id] = {
        ...this.cache.loans[loan.sync_id],
        return_date: nowIso,
        updated_at: nowIso,
      };
    }
    this.bumpEntityVersion("loan");
    this.bumpEntityVersion("book");
    await batch.commit();
    saveMobileCache(this.cache);
    this.onChange();
  }

  public async saveCabinetShelfMeasure(params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    shelfType: ShelfType;
    widthCm: number;
    freeCm?: number | null;
    directStandingCm?: number | null;
    lyingCm: number;
  }): Promise<UnifiedShelfDoc> {
    await this.ensureCacheHydrated();
    if (!this.firestore) throw new Error("Firebase אינו מחובר");
    if (!this.cache.cabinet_shelves) this.cache.cabinet_shelves = {};

    const shelfNum = normalizeShelfNumber(params.shelfNumber);
    const existing = Object.values(this.cache.cabinet_shelves).find(
      (s) => !s.deleted_at && s.cabinet_sync_id === params.cabinetSyncId && s.shelf_number === shelfNum
    );

    const payload = buildUnifiedShelfWritePayload({
      cabinetSyncId: params.cabinetSyncId,
      cabinetCode: params.cabinetCode,
      shelfNumber: shelfNum,
      shelfType: params.shelfType,
      widthCm: params.widthCm,
      freeCm: params.freeCm,
      directStandingCm: params.directStandingCm,
      lyingCm: params.lyingCm,
    });
    payload.sync_id = existing?.sync_id || buildCabinetShelfSyncId(params.cabinetSyncId, shelfNum);
    if (existing && existing.expected_book_count !== undefined) {
      payload.expected_book_count = existing.expected_book_count;
      payload.expected_book_counted_at = existing.expected_book_counted_at ?? null;
    }
    if (existing && existing.overflow_cabinet_sync_id) {
      payload.overflow_cabinet_sync_id = existing.overflow_cabinet_sync_id;
      payload.overflow_side = existing.overflow_side ?? null;
      payload.overflow_width_cm = existing.overflow_width_cm ?? null;
      payload.overflow_offset_cm = existing.overflow_offset_cm ?? null;
      payload.shelf_display_label = existing.shelf_display_label ?? null;
    }

    await setDoc(
      doc(this.firestore, "cabinet_shelves", payload.sync_id),
      {
        ...payload,
        source_device: this.deviceId,
      },
      { merge: true }
    );

    this.bumpEntityVersion("cabinet_shelf");
    this.cache.cabinet_shelves[payload.sync_id] = payload;
    this.cache.lastSyncAt = payload.updated_at;
    saveMobileCache(this.cache);
    this.onChange();
    return payload;
  }

  public async markCabinetShelfFull(params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    widthCm?: number | null;
  }): Promise<UnifiedShelfDoc> {
    await this.ensureCacheHydrated();
    if (!this.firestore) throw new Error("Firebase אינו מחובר");
    if (!this.cache.cabinet_shelves) this.cache.cabinet_shelves = {};

    const shelfNum = normalizeShelfNumber(params.shelfNumber);
    const existing = Object.values(this.cache.cabinet_shelves).find(
      (s) => !s.deleted_at && s.cabinet_sync_id === params.cabinetSyncId && s.shelf_number === shelfNum
    );
    const cab = this.cache.cabinets[params.cabinetSyncId];
    const fallbackWidth =
      existing && Number(existing.width_cm) > 0
        ? Number(existing.width_cm)
        : cab
        ? getEffectiveShelfWidthCm(
            {
              width_cm: cab.width_cm,
              height_cm: cab.height_cm,
              shelves_count: cab.shelves_count,
              wall_thickness_cm: cab.wall_thickness_cm,
              shelf_thickness_cm: cab.shelf_thickness_cm,
              internal_dividers: cab.internal_dividers,
              left_wall_mode: parseSideWallMode(cab.left_wall_mode),
              right_wall_mode: parseSideWallMode(cab.right_wall_mode),
              shelf_widths_json: cab.shelf_widths_json,
            },
            shelfNum,
            {
              default_wall_thickness_cm: this.cache.meta.default_wall_thickness_cm ?? 2,
              default_shelf_thickness_cm: this.cache.meta.default_shelf_thickness_cm ?? 2,
              default_cabinet_height_cm: this.cache.meta.default_cabinet_height_cm ?? null,
            }
          ).widthCm
        : 116;
    const chosenWidth =
      params.widthCm != null && Number.isFinite(Number(params.widthCm)) && Number(params.widthCm) > 0
        ? Number(params.widthCm)
        : fallbackWidth;

    const fullParams = buildMarkShelfFullMeasureParams({
      cabinetSyncId: params.cabinetSyncId,
      cabinetCode: params.cabinetCode || cab?.code,
      shelfNumber: shelfNum,
      widthCm: chosenWidth,
      lyingCm: existing ? Number(existing.lying_cm) || 0 : 0,
    });

    return this.saveCabinetShelfMeasure({
      cabinetSyncId: fullParams.cabinetSyncId,
      cabinetCode: fullParams.cabinetCode,
      shelfNumber: fullParams.shelfNumber,
      shelfType: "standard",
      widthCm: fullParams.widthCm,
      freeCm: 0,
      lyingCm: fullParams.lyingCm ?? 0,
    });
  }

  public async resetCabinetShelfMeasure(params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    widthCm: number;
    shelfType?: ShelfType;
  }): Promise<UnifiedShelfDoc> {
    await this.ensureCacheHydrated();
    if (!this.firestore) throw new Error("Firebase אינו מחובר");
    if (!this.cache.cabinet_shelves) this.cache.cabinet_shelves = {};

    const shelfNum = normalizeShelfNumber(params.shelfNumber);
    const existing = Object.values(this.cache.cabinet_shelves).find(
      (s) => !s.deleted_at && s.cabinet_sync_id === params.cabinetSyncId && s.shelf_number === shelfNum
    );

    const payload = buildResetShelfPayload({
      cabinetSyncId: params.cabinetSyncId,
      cabinetCode: params.cabinetCode,
      shelfNumber: shelfNum,
      widthCm: params.widthCm,
      shelfType: params.shelfType ?? existing?.shelf_type,
    });
    payload.sync_id = existing?.sync_id || buildCabinetShelfSyncId(params.cabinetSyncId, shelfNum);
    if (existing && existing.expected_book_count !== undefined) {
      payload.expected_book_count = existing.expected_book_count;
      payload.expected_book_counted_at = existing.expected_book_counted_at ?? null;
    }
    if (existing && existing.overflow_cabinet_sync_id) {
      payload.overflow_cabinet_sync_id = existing.overflow_cabinet_sync_id;
      payload.overflow_side = existing.overflow_side ?? null;
      payload.overflow_width_cm = existing.overflow_width_cm ?? null;
      payload.overflow_offset_cm = existing.overflow_offset_cm ?? null;
      payload.shelf_display_label = existing.shelf_display_label ?? null;
    }

    await setDoc(
      doc(this.firestore, "cabinet_shelves", payload.sync_id),
      {
        ...payload,
        source_device: this.deviceId,
      },
      { merge: true }
    );

    this.bumpEntityVersion("cabinet_shelf");
    this.cache.cabinet_shelves[payload.sync_id] = payload;
    this.cache.lastSyncAt = payload.updated_at;
    saveMobileCache(this.cache);
    this.onChange();
    return payload;
  }

  public async saveCabinetShelfExpectedCount(params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    expectedBookCount: number | null;
  }): Promise<{ shelf: UnifiedShelfDoc; savedOffline: boolean }> {
    await this.ensureCacheHydrated();
    if (!this.cache.cabinet_shelves) this.cache.cabinet_shelves = {};

    const shelfNum = normalizeShelfNumber(params.shelfNumber);
    const existing = Object.values(this.cache.cabinet_shelves).find(
      (s) => !s.deleted_at && s.cabinet_sync_id === params.cabinetSyncId && s.shelf_number === shelfNum
    );
    const cab = this.cache.cabinets[params.cabinetSyncId];
    const syncId = existing?.sync_id || buildCabinetShelfSyncId(params.cabinetSyncId, shelfNum);
    const nowIso = new Date().toISOString();
    const normalizedCount =
      params.expectedBookCount == null
        ? null
        : Math.max(0, Math.min(500, Math.round(Number(params.expectedBookCount))));
    const countedAt = normalizedCount == null ? null : nowIso;
    const fallbackWidth = existing && Number(existing.width_cm) > 0 ? Number(existing.width_cm) : 116;
    const shelfType: ShelfType =
      existing?.shelf_type ?? (shelfNum > (Number(cab?.shelves_count) || 5) ? "overflow" : "standard");

    const updated: UnifiedShelfDoc = {
      sync_id: syncId,
      cabinet_sync_id: params.cabinetSyncId,
      cabinet_code: params.cabinetCode || existing?.cabinet_code || cab?.code,
      shelf_number: shelfNum,
      shelf_type: shelfType,
      width_cm: fallbackWidth,
      standing_cm: existing ? Math.max(0, Number(existing.standing_cm) || 0) : 0,
      lying_cm: existing ? Math.max(0, Number(existing.lying_cm) || 0) : 0,
      measured_at: existing?.measured_at ?? null,
      expected_book_count: normalizedCount,
      expected_book_counted_at: countedAt,
      overflow_cabinet_sync_id: existing?.overflow_cabinet_sync_id ?? null,
      overflow_side: existing?.overflow_side ?? null,
      overflow_width_cm: existing?.overflow_width_cm ?? null,
      overflow_offset_cm: existing?.overflow_offset_cm ?? null,
      shelf_display_label: existing?.shelf_display_label ?? null,
      updated_at: nowIso,
      deleted_at: null,
    };

    // Save locally immediately so it works smoothly even without reception near the cabinet
    this.bumpEntityVersion("cabinet_shelf");
    this.cache.cabinet_shelves[syncId] = updated;
    saveMobileCache(this.cache);
    this.onChange();

    const queueItem = {
      sync_id: syncId,
      cabinet_sync_id: params.cabinetSyncId,
      cabinet_code: String(updated.cabinet_code || ""),
      shelf_number: shelfNum,
      expected_book_count: normalizedCount,
      expected_book_counted_at: countedAt,
      updated_at: nowIso,
    };

    if (!this.firestore || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      enqueuePendingExpectedCount(queueItem);
      return { shelf: updated, savedOffline: true };
    }

    try {
      await setDoc(
        doc(this.firestore, "cabinet_shelves", syncId),
        {
          ...updated,
          source_device: this.deviceId,
        },
        { merge: true }
      );
      removePendingExpectedCount(syncId);
      this.cache.lastSyncAt = nowIso;
      saveMobileCache(this.cache);
      return { shelf: updated, savedOffline: false };
    } catch {
      enqueuePendingExpectedCount(queueItem);
      return { shelf: updated, savedOffline: true };
    }
  }
}
