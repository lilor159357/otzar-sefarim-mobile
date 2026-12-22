const STORAGE_KEY = "otzar_mobile_pending_expected_counts_v1";

export interface PendingExpectedShelfCountItem {
  sync_id: string;
  cabinet_sync_id: string;
  cabinet_code: string;
  shelf_number: number;
  expected_book_count: number | null;
  expected_book_counted_at: string | null;
  updated_at: string;
}

export function loadPendingExpectedCounts(): Record<string, PendingExpectedShelfCountItem> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePendingExpectedCounts(map: Record<string, PendingExpectedShelfCountItem>): void {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Non-fatal if storage full
  }
}

export function enqueuePendingExpectedCount(item: PendingExpectedShelfCountItem): void {
  const map = loadPendingExpectedCounts();
  map[item.sync_id] = item;
  savePendingExpectedCounts(map);
}

export function removePendingExpectedCount(syncId: string): void {
  const map = loadPendingExpectedCounts();
  if (!(syncId in map)) return;
  delete map[syncId];
  savePendingExpectedCounts(map);
}

export function hasPendingExpectedCount(syncId: string): boolean {
  const map = loadPendingExpectedCounts();
  return Boolean(map[syncId]);
}

export async function flushPendingExpectedCounts(
  sendFn: (item: PendingExpectedShelfCountItem) => Promise<void>
): Promise<{ sent: number; failed: number }> {
  const map = loadPendingExpectedCounts();
  const entries = Object.values(map);
  let sent = 0;
  let failed = 0;
  for (const item of entries) {
    try {
      await sendFn(item);
      removePendingExpectedCount(item.sync_id);
      sent++;
    } catch {
      failed++;
    }
  }
  return { sent, failed };
}