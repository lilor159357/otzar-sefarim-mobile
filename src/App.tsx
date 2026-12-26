import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import type { BookDoc, MobileConnectionConfig, TabKey } from "./types.ts";
import {
  clearSavedConnectionConfig,
  loadSavedConnectionConfig,
  MobileOtzarClient,
  saveConnectionConfig,
} from "./lib/mobileFirebase.ts";
import {
  canInstallApkDirectly,
  checkForAppUpdate,
  downloadAndInstallUpdate,
  getInstalledVersion,
  isNativeAndroid,
  loadUpdatePrefs,
  saveApkToDownloads,
  saveUpdatePrefs,
  shareDownloadedApk,
  type DownloadProgressInfo,
  type UpdateCheckResult,
  type UpdatePreferences,
} from "./lib/appUpdater.ts";
import { MobileTopBar } from "./components/MobileTopBar.tsx";
import { BottomNav } from "./components/BottomNav.tsx";
const SearchAndMapTab = lazy(() =>
  import("./components/SearchAndMapTab.tsx").then((m) => ({ default: m.SearchAndMapTab }))
);
const CirculationTab = lazy(() =>
  import("./components/CirculationTab.tsx").then((m) => ({ default: m.CirculationTab }))
);
const AiRelayTab = lazy(() =>
  import("./components/AiRelayTab.tsx").then((m) => ({ default: m.AiRelayTab }))
);
const ConnectionTab = lazy(() =>
  import("./components/ConnectionTab.tsx").then((m) => ({ default: m.ConnectionTab }))
);
const BugReportModal = lazy(() =>
  import("./components/BugReportModal.tsx").then((m) => ({ default: m.BugReportModal }))
);
const ShelfAuditWizard = lazy(() =>
  import("./components/shelfAudit/ShelfAuditWizard.tsx").then((m) => ({ default: m.ShelfAuditWizard }))
);
const QuickShelfMeasureSheet = lazy(() =>
  import("./components/shelfAudit/QuickShelfMeasureSheet.tsx").then((m) => ({
    default: m.QuickShelfMeasureSheet,
  }))
);
import { useStrings } from "./lib/stringsContext.tsx";
import { setBugContextTab } from "./lib/bugReportContext.ts";
import { flushMobileBugOutbox } from "./lib/mobileBugReportQueue.ts";
import { flushLegacyVerifyQueue } from "./lib/legacyVerifyStore.ts";
import {
  computeRelayQueueSummary,
  flushRelayUploadQueue,
  hydrateRelayUploadQueue,
  useRelayUploadQueue,
} from "./lib/relayUploadQueue.ts";
import { markRelayHistoryPickedUp, prependRelayHistoryItems } from "./lib/relayHistoryStore.ts";
import {
  BACK_PRIORITY,
  useAndroidBackLayer,
  useAndroidHardwareBackHost,
} from "./lib/androidBackButton.ts";

const THEME_STORAGE_KEY = "otzar_mobile_theme_v1";

function loadThemePrefs(savedConn: MobileConnectionConfig | null): {
  preset: "default" | "classic-blue" | "forest-green";
  mode: "light" | "dark";
} {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        preset: p.preset === "classic-blue" || p.preset === "forest-green" ? p.preset : "default",
        mode: p.mode === "dark" ? "dark" : "light",
      };
    }
  } catch {}
  return {
    preset: savedConn?.themePreset || "default",
    mode: savedConn?.themeMode || "light",
  };
}

export function App() {
  const initialConn = useMemo(() => loadSavedConnectionConfig(), []);
  const initialTheme = useMemo(() => loadThemePrefs(initialConn), [initialConn]);

  const [connConfig, setConnConfig] = useState<MobileConnectionConfig | null>(initialConn);
  const [activeTab, setActiveTab] = useState<TabKey>(initialConn ? "search" : "settings");
  const relayQueueItems = useRelayUploadQueue();
  const relayQueueSummary = useMemo(
    () => computeRelayQueueSummary(relayQueueItems),
    [relayQueueItems]
  );
  const [themePreset, setThemePreset] = useState<"default" | "classic-blue" | "forest-green">(initialTheme.preset);
  const [themeMode, setThemeMode] = useState<"light" | "dark">(initialTheme.mode);
  const [preselectedCirc, setPreselectedCirc] = useState<{
    book: BookDoc;
    action: "checkout" | "return";
    seq: number;
  } | null>(null);
  const [installedVersion, setInstalledVersion] = useState<string>(() =>
    typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "1.0.1"
  );
  const [updatePrefs, setUpdatePrefs] = useState<UpdatePreferences>(() => loadUpdatePrefs());
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<DownloadProgressInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [bugModalOpen, setBugModalOpen] = useState(false);
  const [bugToast, setBugToast] = useState<string | null>(null);
  const [shelfAuditOpen, setShelfAuditOpen] = useState(false);
  const [quickMeasureOpen, setQuickMeasureOpen] = useState(false);
  const [, setTick] = useState(0);

  const clientRef = useRef<MobileOtzarClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = new MobileOtzarClient(() => setTick((t) => t + 1));
  }
  const client = clientRef.current;
  const { t, applyRemoteOverrides } = useStrings();

  useEffect(() => {
    client.setOnStringsChange(applyRemoteOverrides);
  }, [client, applyRemoteOverrides]);

  const [exitHintVisible, setExitHintVisible] = useState(false);
  const exitHintTimerRef = useRef<number | null>(null);

  const triggerExitToast = useCallback(() => {
    setExitHintVisible(true);
    if (exitHintTimerRef.current !== null) {
      window.clearTimeout(exitHintTimerRef.current);
    }
    exitHintTimerRef.current = window.setTimeout(() => {
      setExitHintVisible(false);
      exitHintTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (exitHintTimerRef.current !== null) {
        window.clearTimeout(exitHintTimerRef.current);
      }
    };
  }, []);

  useAndroidBackLayer(activeTab !== "search", BACK_PRIORITY.SECONDARY_TAB, () => {
    setActiveTab("search");
    return true;
  });

  useAndroidHardwareBackHost({
    onShowExitHint: triggerExitToast,
    doublePressWindowMs: 2000,
  });

  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("dark", themeMode === "dark");
    if (themePreset === "default") {
      html.removeAttribute("data-theme");
    } else {
      html.setAttribute("data-theme", themePreset);
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ preset: themePreset, mode: themeMode }));
    } catch {}
  }, [themePreset, themeMode]);

  useEffect(() => {
    void getInstalledVersion().then(setInstalledVersion);
    let cancelled = false;
    void client.ensureCacheHydrated().then(() => {
      if (cancelled || !initialConn) return;
      return client.connect(initialConn).catch(() => {
        // Offline / error state already recorded in snapshot; cached library remains browsable
      });
    });
    return () => {
      cancelled = true;
      void client.disconnect();
    };
  }, [client, initialConn]);

  const handleUpdatePrefsChange = useCallback((next: UpdatePreferences) => {
    setUpdatePrefs(next);
    saveUpdatePrefs(next);
  }, []);

  const installUpdateUrl = useCallback(async (apkUrl: string, fileName?: string | null) => {
    setUpdateDownloading(true);
    setUpdateProgress({ progress: 0, downloadedBytes: 0, totalBytes: 0 });
    setUpdateError(null);
    setUpdateStatusMsg(null);
    try {
      const outcome = await downloadAndInstallUpdate(
        apkUrl,
        (prog) => {
          setUpdateProgress(prog);
        },
        fileName
      );
      if (outcome.status === "permission_required") {
        setUpdateStatusMsg(
          "נדרש אישור חד-פעמי להתקנת עדכונים בהגדרות הטלפון ('אפשר ממקור זה'). לחילופין ניתן ללחוץ 'שמור לתיקיית הורדות'."
        );
      } else if (outcome.status === "installer_launched") {
        const dlNote = outcome.savedToDownloads
          ? ` בנוסף נשמר עותק בתיקיית ההורדות (${outcome.fileName || "APK"}).`
          : "";
        setUpdateStatusMsg("מסך עדכון האפליקציה נפתח. אשר התקנה כדי לעדכן לגרסה החדשה." + dlNote);
      } else {
        setUpdateStatusMsg("קובץ ההתקנה (APK) נפתח להורדה בדפדפן.");
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "הורדת העדכון נכשלה.");
    } finally {
      setUpdateDownloading(false);
    }
  }, []);

  const handleCheckForUpdates = useCallback(
    async (silent = false) => {
      if (navigator.onLine === false) {
        if (!silent) {
          setUpdateError("אין חיבור אינטרנט כרגע לבדיקת עדכונים.");
        }
        return;
      }
      setUpdateChecking(true);
      if (!silent) {
        setUpdateError(null);
        setUpdateStatusMsg(null);
      }
      try {
        const res = await checkForAppUpdate();
        setInstalledVersion(res.currentVersion);
        setUpdateInfo(res);
        setUpdatePrefs(loadUpdatePrefs());
        if (!res.hasUpdate) {
          if (!silent) {
            setUpdateStatusMsg(`האפליקציה מעודכנת לגרסה האחרונה (v${res.currentVersion}).`);
          }
        } else {
          if (!silent) {
            setBannerDismissed(false);
          }
          const latestPrefs = loadUpdatePrefs();
          if (silent && latestPrefs.autoDownloadAndPrompt && res.apkUrl && isNativeAndroid()) {
            const canDirect = await canInstallApkDirectly();
            if (canDirect) {
              void installUpdateUrl(res.apkUrl, res.apkName || `Otzar-Sefarim-Mobile-${res.latestVersion}.apk`);
            }
          }
        }
      } catch (err) {
        if (!silent) {
          setUpdateError(err instanceof Error ? err.message : "בדיקת העדכונים נכשלה.");
        }
      } finally {
        setUpdateChecking(false);
      }
    },
    [installUpdateUrl]
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo?.apkUrl) {
      setUpdateError("לא נמצא קובץ APK מצורף לשחרור זה.");
      return;
    }
    const fileName = updateInfo.apkName || `Otzar-Sefarim-Mobile-${updateInfo.latestVersion}.apk`;
    await installUpdateUrl(updateInfo.apkUrl, fileName);
  }, [installUpdateUrl, updateInfo]);

  const handleSaveApkToDownloads = useCallback(async () => {
    if (!updateInfo?.apkUrl) {
      setUpdateError("לא נמצא קובץ APK מצורף לשחרור זה.");
      return;
    }
    const fileName = updateInfo.apkName || `Otzar-Sefarim-Mobile-${updateInfo.latestVersion}.apk`;
    setUpdateDownloading(true);
    setUpdateProgress({ progress: 0, downloadedBytes: 0, totalBytes: 0 });
    setUpdateError(null);
    setUpdateStatusMsg(null);
    try {
      const res = await saveApkToDownloads(
        updateInfo.apkUrl,
        (prog) => {
          setUpdateProgress(prog);
        },
        fileName
      );
      if (res.status === "saved_to_downloads") {
        setUpdateStatusMsg(
          `קובץ ההתקנה נשמר בתיקיית ההורדות: ${res.fileName || fileName}. כעת אפשר גם להסיר גרסה ישנה ולהתקין ישירות ממנהל הקבצים.`
        );
      } else {
        setUpdateStatusMsg("קובץ ההתקנה נפתח להורדה בדפדפן.");
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "שמירת הקובץ להורדות נכשלה.");
    } finally {
      setUpdateDownloading(false);
    }
  }, [updateInfo]);

  const handleShareApk = useCallback(async () => {
    if (!updateInfo?.apkUrl) {
      setUpdateError("לא נמצא קובץ APK מצורף לשחרור זה.");
      return;
    }
    const fileName = updateInfo.apkName || `Otzar-Sefarim-Mobile-${updateInfo.latestVersion}.apk`;
    setUpdateDownloading(true);
    setUpdateError(null);
    try {
      await shareDownloadedApk(updateInfo.apkUrl, fileName);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : "שיתוף קובץ ה-APK נכשל.");
    } finally {
      setUpdateDownloading(false);
    }
  }, [updateInfo]);



  useEffect(() => {
    const prefs = loadUpdatePrefs();
    if (!prefs.autoCheckOnLaunch) return;
    const timer = window.setTimeout(() => {
      void handleCheckForUpdates(true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [handleCheckForUpdates]);

  const sync = client.getSnapshot();
  const data = client.getData();

  const overdueCount = useMemo(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    return data.loans.filter((l) => !l.return_date && l.due_date && l.due_date.slice(0, 10) < today).length;
  }, [data.loans]);

  const handleConnectConfig = async (cfg: MobileConnectionConfig) => {
    await client.connect(cfg);
    saveConnectionConfig(cfg);
    setConnConfig(cfg);
    if (cfg.themePreset || cfg.themeMode) {
      setThemePreset(cfg.themePreset || "default");
      setThemeMode(cfg.themeMode || "light");
    }
  };

  useEffect(() => {
    setBugContextTab(activeTab);
  }, [activeTab]);

  const syncConnectedRef = useRef(sync.connected);
  useEffect(() => {
    syncConnectedRef.current = sync.connected;
  }, [sync.connected]);

  const kickRelayQueue = useCallback(() => {
    void flushRelayUploadQueue({
      isConnected: () => syncConnectedRef.current && client.isConnected(),
      sendRelayPhotos: (params) => client.sendRelayPhotos(params),
      onPickedUp: (relayId) => markRelayHistoryPickedUp(relayId),
      onItemSent: (item, sentRelayId) => {
        prependRelayHistoryItems([
          {
            relayId: sentRelayId,
            createdAt: item.createdAt,
            cabinetCode: item.cabinetCode,
            shelfNumber: item.shelfNumber,
            photoCount: item.photoCount,
            status: "queued",
            setBatchId: item.setBatchId,
            isShelfSet: item.isShelfSet,
            presetSetName: item.presetSetName || undefined,
            titleImagesCount: item.titleImagesCount,
            copiesCount: item.copiesCount > 1 ? item.copiesCount : undefined,
            shelfMeasuredAt: item.shelfMeasuredAt,
          },
        ]);
      },
    }).catch(() => {});
  }, [client]);

  useEffect(() => {
    void hydrateRelayUploadQueue().then(() => {
      kickRelayQueue();
    });
  }, [kickRelayQueue]);

  useEffect(() => {
    const kick = () => {
      void flushMobileBugOutbox(client).catch(() => {});
      void flushLegacyVerifyQueue(client).catch(() => {});
      kickRelayQueue();
    };
    kick();
    const timer = window.setInterval(kick, 35_000);
    window.addEventListener("online", kick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", kick);
    };
  }, [client, sync.connected, kickRelayQueue]);

  const handleSyncNow = async () => {
    if (!connConfig) return;
    if (!sync.connected) {
      await client.connect(connConfig);
    } else {
      await client.syncNow();
    }
  };

  const handleFullResync = async () => {
    if (!connConfig) return;
    client.clearCache();
    await client.connect(connConfig);
  };

  const handleClearAndDisconnect = async () => {
    await client.disconnect();
    client.clearCache();
    clearSavedConnectionConfig();
    setConnConfig(null);
  };

  return (
    <div className="min-h-screen bg-[var(--otzar-bg)] text-[var(--otzar-text)]">
      <MobileTopBar
        libraryName={data.meta.library_name || connConfig?.libraryName || "אוצר ספרים"}
        sync={sync}
        booksCount={data.books.length}
        hasConfig={connConfig !== null}
        onSyncNow={() => {
          void handleSyncNow();
        }}
        onOpenSettings={() => setActiveTab("settings")}
        onOpenBugReport={() => setBugModalOpen(true)}
      />
      {updateInfo?.hasUpdate &&
        (updateDownloading ||
          (!bannerDismissed && updatePrefs.dismissedVersion !== updateInfo.latestVersion)) && (
          <div className="border-b border-[var(--otzar-accent)]/35 bg-[var(--otzar-accent-soft)] px-3 py-2 sm:px-5">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--otzar-text)]">
                  <Download className="h-3.5 w-3.5 shrink-0 text-[var(--otzar-accent)]" />
                  <span className="truncate">
                    {updateDownloading
                      ? `מוריד עדכון v${updateInfo.latestVersion} (${updateProgress?.progress ?? 0}%)...`
                      : `גרסה חדשה זמינה: v${updateInfo.latestVersion}`}
                  </span>
                </div>
                {updateDownloading && (
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--otzar-border-muted)]">
                    <div
                      className="h-full bg-[var(--otzar-accent)] transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(4, updateProgress?.progress ?? 0))}%` }}
                    />
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {updateInfo.apkUrl && (
                  <button
                    type="button"
                    disabled={updateDownloading}
                    onClick={() => {
                      void handleInstallUpdate();
                    }}
                    className="min-h-[34px] rounded-lg bg-[var(--otzar-accent)] px-2.5 text-xs font-bold text-white active:scale-95 disabled:opacity-50"
                  >
                    {updateDownloading ? "מוריד..." : "עדכן עכשיו"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab("settings")}
                  className="min-h-[34px] rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2 text-xs font-semibold text-[var(--otzar-text)]"
                >
                  פרטים
                </button>
                {!updateDownloading && (
                  <button
                    type="button"
                    aria-label="סגור התראת עדכון"
                    onClick={() => {
                      setBannerDismissed(true);
                      handleUpdatePrefsChange({
                        ...updatePrefs,
                        dismissedVersion: updateInfo.latestVersion,
                      });
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--otzar-text-muted)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

      <main className="mx-auto max-w-5xl px-3 pb-24 pt-3 sm:px-5">
        <Suspense
          fallback={
            <div className="py-12 text-center text-sm text-[var(--otzar-text-muted)]">טוען...</div>
          }
        >
          {activeTab === "search" && (
            <SearchAndMapTab
              books={data.books}
              cabinets={data.cabinets}
              cabinetShelves={data.cabinetShelves}
              borrowers={data.borrowers}
              loans={data.loans}
              meta={data.meta}
              onJumpToCirculation={(action, book) => {
                setPreselectedCirc({ book, action, seq: Date.now() });
                setActiveTab("circulation");
              }}
            />
          )}

          {activeTab === "circulation" && (
            <CirculationTab
              books={data.books}
              borrowers={data.borrowers}
              loans={data.loans}
              defaultLoanDays={data.meta.default_loan_days}
              connected={sync.connected}
              preselectedBook={preselectedCirc}
              onCheckout={(booksToLoan, borrower, days) =>
                client.checkoutBooks({ books: booksToLoan, borrower, loanDays: days })
              }
              onReturnLoan={(loan) => client.returnLoan(loan)}
            />
          )}

          {activeTab === "relay" && (
            <AiRelayTab
              cabinets={data.cabinets}
              cabinetShelves={data.cabinetShelves}
              books={data.books}
              meta={data.meta}
              connected={sync.connected}
              onSendRelay={(params) => client.sendRelayPhotos(params)}
              onKickRelayQueue={kickRelayQueue}
              onMarkShelfFull={(params) => client.markCabinetShelfFull(params)}
              onSaveShelf={(params) => client.saveCabinetShelfMeasure(params)}
              onSaveExpectedCount={(params) => client.saveCabinetShelfExpectedCount(params)}
              onResetShelf={(params) => client.resetCabinetShelfMeasure(params)}
              onOpenShelfAudit={() => setShelfAuditOpen(true)}
              onOpenQuickMeasure={() => setQuickMeasureOpen(true)}
              onSyncLegacyItems={() => client.syncLegacyImportItemsDelta()}
              onSubmitLegacyVerifyRequest={(req) => client.submitLegacyVerifyRequest(req)}
            />
          )}

          {activeTab === "settings" && (
            <ConnectionTab
              config={connConfig}
              sync={sync}
              counts={{
                books: data.books.length,
                cabinets: data.cabinets.length,
                borrowers: data.borrowers.length,
                loans: data.loans.length,
              }}
              themePreset={themePreset}
              themeMode={themeMode}
              installedVersion={installedVersion}
              updatePrefs={updatePrefs}
              updateChecking={updateChecking}
              updateDownloading={updateDownloading}
              updateProgress={updateProgress}
              updateInfo={updateInfo}
              updateError={updateError}
              updateStatusMsg={updateStatusMsg}
              onUpdatePrefsChange={handleUpdatePrefsChange}
              onCheckForUpdates={() => handleCheckForUpdates(false)}
              onInstallUpdate={handleInstallUpdate}
              onSaveApkToDownloads={handleSaveApkToDownloads}
              onShareApk={handleShareApk}
              onConnectConfig={handleConnectConfig}
              onSyncNow={handleSyncNow}
              onFullResync={handleFullResync}
              onClearCacheAndDisconnect={handleClearAndDisconnect}
              onChangeTheme={(preset, mode) => {
                setThemePreset(preset);
                setThemeMode(mode);
              }}
              onOpenShelfAudit={() => setShelfAuditOpen(true)}
            />
          )}
        </Suspense>
      </main>

      {quickMeasureOpen && (
        <Suspense fallback={null}>
          <QuickShelfMeasureSheet
            open={quickMeasureOpen}
            cabinets={data.cabinets}
            cabinetShelves={data.cabinetShelves}
            books={data.books}
            meta={data.meta}
            connected={sync.connected}
            onClose={() => setQuickMeasureOpen(false)}
            onMarkShelfFull={(params) => client.markCabinetShelfFull(params)}
            onSaveShelf={(params) => client.saveCabinetShelfMeasure(params)}
            onResetShelf={(params) => client.resetCabinetShelfMeasure(params)}
          />
        </Suspense>
      )}
      {shelfAuditOpen && (
        <Suspense fallback={null}>
          <ShelfAuditWizard
            open={shelfAuditOpen}
            cabinets={data.cabinets}
            books={data.books}
            meta={data.meta}
            connected={sync.connected}
            onClose={() => setShelfAuditOpen(false)}
            onSendAudit={(params) => client.sendShelfAuditRelay(params)}
          />
        </Suspense>
      )}
      {bugToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-0 bottom-20 z-[110] flex justify-center px-4 pointer-events-none"
        >
          <div className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-lg">
            {bugToast}
          </div>
        </div>
      )}
      {bugModalOpen && (
        <Suspense fallback={null}>
          <BugReportModal
            open={bugModalOpen}
            onClose={() => setBugModalOpen(false)}
            onSubmittedToast={(msg) => {
              setBugToast(msg);
              setTimeout(() => setBugToast(null), 3200);
            }}
            onQueued={() => {
              void flushMobileBugOutbox(client).catch(() => {});
            }}
            loadRemoteReports={() => client.listRecentBugReports(40)}
            appVersion={installedVersion}
            activeTab={activeTab}
            booksCount={data.books.length}
            cabinetsCount={data.cabinets.length}
            connected={sync.connected}
          />
        </Suspense>
      )}
      {exitHintVisible && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4"
        >
          <div className="rounded-xl bg-slate-900/92 px-4 py-2 text-xs font-bold text-white shadow-lg dark:bg-slate-100/95 dark:text-slate-900">
            {t("mobile.backPressAgainToExit")}
          </div>
        </div>
      )}
      <BottomNav
        activeTab={activeTab}
        onSelect={setActiveTab}
        overdueCount={overdueCount}
        hasConfig={connConfig !== null}
        relayQueueCount={relayQueueSummary.activeCount}
        relayQueueHasFailed={relayQueueSummary.failedCount > 0}
      />
    </div>
  );
}

export default App;
