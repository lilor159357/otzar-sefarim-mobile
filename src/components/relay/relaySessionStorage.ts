import type { CabinetDoc } from "../../types.ts";
import { parseIsoTimestampMs } from "../../../shared/torah/measuredShelfStale.ts";

export type RelayWorkflowStep = "select-shelf" | "measure-shelf" | "capture";

export interface PersistedRelaySession {
  workflowStep: RelayWorkflowStep;
  captureMode: "standard" | "shelf-set";
  stickySetEnabled: boolean;
  stickyBatchId: string;
  stickyBatchCount: number;
  presetSetName: string;
  cabinetSyncId: string;
  shelfNumber: number;
  editMeasureFromCapture: boolean;
  sessionMeasuredCabinetSyncId: string;
  sessionMeasuredShelfNumber: number | null;
  sessionMeasuredAt: string | null;
}

interface RawPersistedRelaySession {
  workflowStep?: unknown;
  captureMode?: unknown;
  stickySetEnabled?: unknown;
  stickyBatchId?: unknown;
  stickyBatchCount?: unknown;
  presetSetName?: unknown;
  presetSetNameCodes?: unknown;
  cabinetSyncId?: unknown;
  cabinetSyncIdCodes?: unknown;
  shelfNumber?: unknown;
  editMeasureFromCapture?: unknown;
  sessionMeasuredCabinetSyncId?: unknown;
  sessionMeasuredCabinetSyncIdCodes?: unknown;
  sessionMeasuredShelfNumber?: unknown;
  sessionMeasuredAt?: unknown;
}

export const RELAY_SESSION_STORAGE_KEY = "otzar_mobile_sticky_set_v1";

function encodeTextCodes(str: string): number[] {
  const out: number[] = [];
  for (const ch of str.slice(0, 200)) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && cp >= 0x20 && cp <= 0x10ffff) out.push(cp);
  }
  return out;
}

function decodeTextCodes(codes: unknown): string {
  if (!Array.isArray(codes)) return "";
  const valid: number[] = [];
  for (const item of codes.slice(0, 200)) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0x20 && n <= 0x10ffff) valid.push(n);
  }
  return String.fromCodePoint(...valid);
}

export function loadPersistedRelaySession(): PersistedRelaySession {
  const fallback: PersistedRelaySession = {
    workflowStep: "select-shelf",
    captureMode: "standard",
    stickySetEnabled: false,
    stickyBatchId: `mobbatch_${Date.now()}`,
    stickyBatchCount: 0,
    presetSetName: "",
    cabinetSyncId: "",
    shelfNumber: 1,
    editMeasureFromCapture: false,
    sessionMeasuredCabinetSyncId: "",
    sessionMeasuredShelfNumber: null,
    sessionMeasuredAt: null,
  };
  try {
    const raw = localStorage.getItem(RELAY_SESSION_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const src = parsed as RawPersistedRelaySession;
    const batchNum = Number(src.stickyBatchCount);
    const shelfNum = Number(src.shelfNumber);
    const decodedName = Array.isArray(src.presetSetNameCodes)
      ? decodeTextCodes(src.presetSetNameCodes)
      : typeof src.presetSetName === "string"
      ? src.presetSetName.slice(0, 200)
      : "";
    const decodedCabinetId = Array.isArray(src.cabinetSyncIdCodes)
      ? decodeTextCodes(src.cabinetSyncIdCodes).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
      : typeof src.cabinetSyncId === "string"
      ? src.cabinetSyncId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
      : "";

    const step: RelayWorkflowStep =
      src.workflowStep === "measure-shelf" || src.workflowStep === "capture"
        ? src.workflowStep
        : "select-shelf";

    const safeCab = decodedCabinetId;
    const safeShelf = Number.isFinite(shelfNum) && shelfNum >= 1 ? Math.floor(shelfNum) : 1;
    const decodedMeasuredCab = Array.isArray(src.sessionMeasuredCabinetSyncIdCodes)
      ? decodeTextCodes(src.sessionMeasuredCabinetSyncIdCodes).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
      : typeof src.sessionMeasuredCabinetSyncId === "string"
      ? src.sessionMeasuredCabinetSyncId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
      : "";
    const rawMeasuredShelf = Number(src.sessionMeasuredShelfNumber);
    const parsedMeasuredAtMs = parseIsoTimestampMs(src.sessionMeasuredAt);
    const hasValidMeasuredTarget =
      Boolean(safeCab) &&
      decodedMeasuredCab === safeCab &&
      Number.isFinite(rawMeasuredShelf) &&
      Math.floor(rawMeasuredShelf) === safeShelf &&
      parsedMeasuredAtMs !== null;

    return {
      workflowStep: safeCab ? step : "select-shelf",
      captureMode: src.captureMode === "shelf-set" ? "shelf-set" : "standard",
      stickySetEnabled: Boolean(src.stickySetEnabled),
      stickyBatchId:
        typeof src.stickyBatchId === "string" && src.stickyBatchId.trim()
          ? src.stickyBatchId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
          : fallback.stickyBatchId,
      stickyBatchCount: Number.isFinite(batchNum) ? Math.max(0, Math.floor(batchNum)) : 0,
      presetSetName: decodedName,
      cabinetSyncId: safeCab,
      shelfNumber: safeShelf,
      editMeasureFromCapture: Boolean(src.editMeasureFromCapture) && step === "measure-shelf",
      sessionMeasuredCabinetSyncId: hasValidMeasuredTarget ? decodedMeasuredCab : "",
      sessionMeasuredShelfNumber: hasValidMeasuredTarget ? Math.floor(rawMeasuredShelf) : null,
      sessionMeasuredAt: hasValidMeasuredTarget && parsedMeasuredAtMs !== null ? new Date(parsedMeasuredAtMs).toISOString() : null,
    };
  } catch {
    return fallback;
  }
}

export function savePersistedRelaySession(session: PersistedRelaySession): void {
  try {
    const payload = {
      workflowStep: session.workflowStep,
      captureMode: session.captureMode,
      stickySetEnabled: Boolean(session.stickySetEnabled),
      stickyBatchId: String(session.stickyBatchId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64),
      stickyBatchCount: Number.isFinite(session.stickyBatchCount)
        ? Math.max(0, Math.floor(session.stickyBatchCount))
        : 0,
      presetSetNameCodes: encodeTextCodes(String(session.presetSetName || "")),
      cabinetSyncIdCodes: encodeTextCodes(String(session.cabinetSyncId || "")),
      shelfNumber: Number.isFinite(session.shelfNumber) ? Math.max(1, Math.floor(session.shelfNumber)) : 1,
      useShelf: true,
      editMeasureFromCapture: Boolean(session.editMeasureFromCapture),
      sessionMeasuredCabinetSyncIdCodes: encodeTextCodes(String(session.sessionMeasuredCabinetSyncId || "")),
      sessionMeasuredShelfNumber: session.sessionMeasuredShelfNumber ?? null,
      sessionMeasuredAt: session.sessionMeasuredAt ?? null,
    };
    localStorage.setItem(RELAY_SESSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function formatRelayShelfLabel(shelfNumber: number, shelvesCount?: number | null): string {
  const count = Math.max(1, Number(shelvesCount) || 5);
  return shelfNumber > count ? `גג הארון (${shelfNumber})` : `מדף ${shelfNumber}`;
}

export function computeNextShelfTarget(
  currentShelf: number,
  shelvesCount?: number | null
): { nextShelf: number; reachedCabinetEnd: boolean; isRoof: boolean } {
  const count = Math.max(1, Number(shelvesCount) || 5);
  const roof = count + 1;
  if (currentShelf < count) {
    return { nextShelf: currentShelf + 1, reachedCabinetEnd: false, isRoof: false };
  }
  if (currentShelf === count) {
    return { nextShelf: roof, reachedCabinetEnd: false, isRoof: true };
  }
  return { nextShelf: 1, reachedCabinetEnd: true, isRoof: false };
}

export function sanitizeRelaySessionWithCabinets(
  session: PersistedRelaySession,
  cabinets: Array<Pick<CabinetDoc, "sync_id" | "shelves_count">>
): {
  next: PersistedRelaySession;
  staleResetReason: "cabinet_missing" | "shelf_out_of_range" | null;
} {
  if (cabinets.length === 0 || !session.cabinetSyncId) {
    return { next: session, staleResetReason: null };
  }
  const cab = cabinets.find((c) => c.sync_id === session.cabinetSyncId);
  if (!cab) {
    return {
      next: {
        ...session,
        workflowStep: "select-shelf",
        cabinetSyncId: cabinets[0]?.sync_id || "",
        shelfNumber: 1,
        editMeasureFromCapture: false,
        sessionMeasuredCabinetSyncId: "",
        sessionMeasuredShelfNumber: null,
        sessionMeasuredAt: null,
      },
      staleResetReason: "cabinet_missing",
    };
  }
  const maxValidShelf = Math.max(1, Number(cab.shelves_count) || 5) + 1;
  if (!Number.isFinite(session.shelfNumber) || session.shelfNumber < 1 || session.shelfNumber > maxValidShelf) {
    return {
      next: {
        ...session,
        workflowStep: "select-shelf",
        shelfNumber: 1,
        editMeasureFromCapture: false,
        sessionMeasuredCabinetSyncId: "",
        sessionMeasuredShelfNumber: null,
        sessionMeasuredAt: null,
      },
      staleResetReason: "shelf_out_of_range",
    };
  }
  return { next: session, staleResetReason: null };
}
