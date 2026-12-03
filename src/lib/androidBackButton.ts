import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";

export const BACK_PRIORITY = {
  SCANNER_MODAL: 100,
  DIALOG_OR_MODAL: 90,
  WIZARD_PROMPT: 75,
  WIZARD_DRAWER: 70,
  WIZARD: 60,
  SECONDARY_TAB: 20,
} as const;

interface BackLayerEntry {
  id: number;
  priority: number;
  handler: () => boolean | void;
}

const activeLayers = new Map<number, BackLayerEntry>();
let nextLayerId = 1;

function dispatchTopLayer(): boolean {
  if (activeLayers.size === 0) return false;
  const sorted = Array.from(activeLayers.values()).sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.id - a.id;
  });
  for (const entry of sorted) {
    const handled = entry.handler();
    if (handled !== false) {
      return true;
    }
  }
  return false;
}

/**
 * Registers an active back-button interceptor layer while active is true.
 * Higher priority (and more recently mounted) layers win first.
 */
export function useAndroidBackLayer(
  active: boolean,
  priority: number,
  onBack: () => boolean | void
): void {
  const callbackRef = useRef(onBack);
  callbackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    const id = nextLayerId++;
    activeLayers.set(id, {
      id,
      priority,
      handler: () => callbackRef.current(),
    });
    return () => {
      activeLayers.delete(id);
    };
  }, [active, priority]);
}

/**
 * Mounts the single root Capacitor App hardware back-button listener on Android.
 * Priority hierarchy:
 * 1) Highest active layer (modals / scanners / drawers / ShelfAuditWizard 3->2->1->close / secondary tab -> search)
 * 2) On main search tab: first press triggers exit toast, second press within 2s exits.
 */
export function useAndroidHardwareBackHost(options: {
  onShowExitHint: () => void;
  doublePressWindowMs?: number;
}): void {
  const showHintRef = useRef(options.onShowExitHint);
  showHintRef.current = options.onShowExitHint;
  const windowMs = options.doublePressWindowMs ?? 2000;
  const lastExitAttemptRef = useRef<number>(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapacitorApp.addListener("backButton", () => {
      if (dispatchTopLayer()) {
        lastExitAttemptRef.current = 0;
        return;
      }

      const now = Date.now();
      if (lastExitAttemptRef.current > 0 && now - lastExitAttemptRef.current <= windowMs) {
        lastExitAttemptRef.current = 0;
        void CapacitorApp.minimizeApp().catch(() => {
          void CapacitorApp.exitApp();
        });
        return;
      }

      lastExitAttemptRef.current = now;
      showHintRef.current();
    });

    return () => {
      void listenerPromise.then((handle) => handle.remove()).catch(() => {});
    };
  }, [windowMs]);
}
