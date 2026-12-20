import {
  MAX_ERROR_BUFFER_SIZE,
  sanitizeErrorEntry,
} from "../../shared/torah/bugReportUtils.ts";

const state = {
  activeTab: "search",
  openBookBarcode: null as string | null,
  lastSearchQuery: null as string | null,
  errors: [] as string[],
};

let installed = false;

export function pushBugContextError(raw: unknown): void {
  const cleaned = sanitizeErrorEntry(raw);
  if (!cleaned) return;
  const ts = new Date().toISOString().slice(11, 19);
  state.errors.push(`[${ts}] ${cleaned}`);
  if (state.errors.length > MAX_ERROR_BUFFER_SIZE) {
    state.errors.splice(0, state.errors.length - MAX_ERROR_BUFFER_SIZE);
  }
}

export function setBugContextTab(tab: string): void {
  state.activeTab = tab || "";
}

export function setBugContextBarcode(barcode: string | null | undefined): void {
  state.openBookBarcode = barcode ? String(barcode).trim() : null;
}

export function setBugContextSearch(query: string | null | undefined): void {
  const trimmed = query ? String(query).trim() : "";
  state.lastSearchQuery = trimmed ? trimmed.slice(0, 80) : null;
}

export function getBugContextSnapshot() {
  return {
    activeTab: state.activeTab,
    openBookBarcode: state.openBookBarcode,
    lastSearchQuery: state.lastSearchQuery,
    errors: [...state.errors],
  };
}

export function installBugReportContextCapture(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args
        .map((a) => (a instanceof Error ? a.message || a.name : typeof a === "string" ? a : String(a)))
        .join(" ");
      pushBugContextError(`console.error: ${joined}`);
    } catch {}
    origError(...args);
  };

  window.addEventListener("error", (ev) => {
    try {
      const msg = ev.error instanceof Error ? ev.error.message : ev.message;
      pushBugContextError(`window.onerror: ${msg}`);
    } catch {}
  });

  window.addEventListener("unhandledrejection", (ev) => {
    try {
      const reason = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || "rejection");
      pushBugContextError(`unhandledrejection: ${reason}`);
    } catch {}
  });
}
