import { useSyncExternalStore } from "react";
import type { RelaySentItem } from "../types.ts";

const RELAY_HISTORY_KEY = "otzar_mobile_relay_history_v1";
const MAX_HISTORY_ITEMS = 20;
const PICKED_UP_MEMORY_TTL_MS = 5 * 60 * 1000;

export function loadRelayHistoryFromStorage(): RelaySentItem[] {
  try {
    const raw = localStorage.getItem(RELAY_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRelayHistoryToStorage(items: RelaySentItem[]): void {
  try {
    localStorage.setItem(RELAY_HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore storage quota failures
  }
}

let historyState: RelaySentItem[] = loadRelayHistoryFromStorage();
const listeners = new Set<() => void>();
const earlyPickedUpIds = new Map<string, number>();

function pruneEarlyPickedUp(now = Date.now()): void {
  for (const [id, ts] of earlyPickedUpIds.entries()) {
    if (now - ts > PICKED_UP_MEMORY_TTL_MS) {
      earlyPickedUpIds.delete(id);
    }
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getRelayHistorySnapshot(): RelaySentItem[] {
  return historyState;
}

export function subscribeRelayHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRelayHistory(): RelaySentItem[] {
  return useSyncExternalStore(subscribeRelayHistory, getRelayHistorySnapshot, getRelayHistorySnapshot);
}

export function prependRelayHistoryItems(entries: RelaySentItem[]): void {
  if (entries.length === 0) return;
  const now = Date.now();
  pruneEarlyPickedUp(now);
  const normalized = entries.map((item) =>
    earlyPickedUpIds.has(item.relayId) ? { ...item, status: "picked_up" as const } : item
  );
  const seen = new Set(normalized.map((e) => e.relayId));
  const merged = [...normalized, ...historyState.filter((h) => !seen.has(h.relayId))].slice(0, MAX_HISTORY_ITEMS);
  historyState = merged;
  saveRelayHistoryToStorage(merged);
  emit();
}

export function markRelayHistoryPickedUp(relayId: string): void {
  if (!relayId) return;
  earlyPickedUpIds.set(relayId, Date.now());
  let changed = false;
  const updated = historyState.map((item) => {
    if (item.relayId === relayId && item.status !== "picked_up") {
      changed = true;
      return { ...item, status: "picked_up" as const };
    }
    return item;
  });
  if (changed) {
    historyState = updated;
    saveRelayHistoryToStorage(updated);
    emit();
  }
}

export function clearRelayHistoryItems(): void {
  historyState = [];
  saveRelayHistoryToStorage([]);
  emit();
}
