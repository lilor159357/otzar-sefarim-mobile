import React, { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import {
  Camera as CameraIcon,
  ImagePlus,
  Send,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Star,
  BookCopy,
  Layers,
  RotateCcw,
  RotateCw,
  Crop,
  Search,
  X,
} from "lucide-react";
import type { BookDoc, CabinetDoc, LibraryMetaDoc, RelaySentItem, UnifiedShelfDoc } from "../types.ts";
import type { ShelfType } from "../../shared/torah/shelfModel.ts";
import { resolveContinueSetMetadataOnly } from "../../shared/torah/continueSetLocation.ts";
import { buildShelfLocationKey, computeStaleShelfStatuses } from "../../shared/torah/measuredShelfStale.ts";
import {
  compressImageDataUrl,
  compressBatchForRelay,
  getCompressionPlan,
  prepareWorkingSourceDataUrl,
  type CompressedCapture,
  type RelaySlotKind,
} from "../lib/imageCompress.ts";
import {
  loadRelayQualityProfile,
  saveRelayQualityProfile,
  type RelayQualityProfile,
} from "../lib/relayQualityPref.ts";
import { createClientRelayId } from "../lib/relayChunking.ts";
import {
  canEnqueueRelayBatch,
  enqueueRelayUploadBatch,
  useRelayUploadQueue,
  computeRelayQueueSummary,
} from "../lib/relayUploadQueue.ts";
import { RelayUploadStatusStrip } from "./relay/RelayUploadStatusStrip.tsx";
import {
  clearRelayHistoryItems,
  markRelayHistoryPickedUp,
  prependRelayHistoryItems,
  useRelayHistory,
} from "../lib/relayHistoryStore.ts";
import {
  computeNextShelfTarget,
  formatRelayShelfLabel,
  loadPersistedRelaySession,
  sanitizeRelaySessionWithCabinets,
  savePersistedRelaySession,
  type RelayWorkflowStep,
} from "./relay/relaySessionStorage.ts";
import { AiRelayShelfSelectStep } from "./relay/AiRelayShelfSelectStep.tsx";
import { AiRelayMeasureStep } from "./relay/AiRelayMeasureStep.tsx";
import { LockedShelfTopBar } from "./relay/LockedShelfTopBar.tsx";
import { LegacyShelfVerifyPanel } from "./relay/LegacyShelfVerifyPanel.tsx";
import type { LegacyImportItemDoc, LegacyQueuedVerifyRequest } from "../lib/legacyVerifyStore.ts";
import { CopiesCountSelector } from "./relay/CopiesCountSelector.tsx";
import { ImageCropModal } from "./relay/ImageCropModal.tsx";
import { RelayQualitySelector } from "./relay/RelayQualitySelector.tsx";

interface AiRelayTabProps {
  cabinets: CabinetDoc[];
  cabinetShelves: UnifiedShelfDoc[];
  books: BookDoc[];
  meta: LibraryMetaDoc;
  connected: boolean;
  onSendRelay: (params: {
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
  onMarkShelfFull?: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
  }) => Promise<UnifiedShelfDoc>;
  onSaveShelf: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    shelfType: ShelfType;
    widthCm: number;
    freeCm?: number | null;
    directStandingCm?: number | null;
    lyingCm: number;
  }) => Promise<UnifiedShelfDoc>;
  onSaveExpectedCount?: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    expectedBookCount: number | null;
  }) => Promise<{ shelf: UnifiedShelfDoc; savedOffline: boolean }>;
  onResetShelf: (params: {
    cabinetSyncId: string;
    cabinetCode?: string;
    shelfNumber: number;
    widthCm: number;
    shelfType?: ShelfType;
  }) => Promise<UnifiedShelfDoc>;
  onOpenShelfAudit?: () => void;
  onSyncLegacyItems?: () => Promise<{ pulled: number; total: number }>;
  onSubmitLegacyVerifyRequest?: (req: LegacyQueuedVerifyRequest) => Promise<void>;
  onOpenQuickMeasure?: () => void;
  onKickRelayQueue?: () => void;
}

interface ExistingSetOption {
  setName: string;
  author: string;
  count: number;
  cabinetSyncId: string | null;
  cabinetCode: string | null;
  shelfNumber: number | null;
  updatedAt: string;
}

// Session persistence delegated to ./relay/relaySessionStorage.ts

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("קריאת הקובץ נכשלה"));
    reader.readAsDataURL(file);
  });
}

export const AiRelayTab: React.FC<AiRelayTabProps> = ({
  cabinets,
  cabinetShelves,
  books,
  meta,
  connected,
  onSendRelay,
  onMarkShelfFull,
  onSaveShelf,
  onSaveExpectedCount,
  onResetShelf,
  onOpenShelfAudit,
  onOpenQuickMeasure,
  onSyncLegacyItems,
  onSubmitLegacyVerifyRequest,
  onKickRelayQueue,
}) => {
  const [relayPanelMode, setRelayPanelMode] = useState<"capture" | "verify">("capture");
  const [dirtyCountShelfKey, setDirtyCountShelfKey] = useState<string | null>(null);
  const [legacyCaptureTarget, setLegacyCaptureTarget] = useState<LegacyImportItemDoc | null>(null);
  const [legacySetCaptureTarget, setLegacySetCaptureTarget] = useState<{
    set_name: string;
    legacy_shelf: string;
    items: LegacyImportItemDoc[];
  } | null>(null);
  const initialSession = useMemo(() => loadPersistedRelaySession(), []);

  const [workflowStep, setWorkflowStep] = useState<RelayWorkflowStep>(initialSession.workflowStep);
  const [editMeasureFromCapture, setEditMeasureFromCapture] = useState<boolean>(
    initialSession.editMeasureFromCapture
  );
  const [captureMode, setCaptureMode] = useState<"standard" | "shelf-set">(initialSession.captureMode);
  const [photos, setPhotos] = useState<CompressedCapture[]>([]);
  const [multiPhotoMode, setMultiPhotoMode] = useState<"same_book" | "separate_volumes">("same_book");
  const [shelfTitlePhotos, setShelfTitlePhotos] = useState<CompressedCapture[]>([]);
  const [shelfSpinePhotos, setShelfSpinePhotos] = useState<CompressedCapture[]>([]);
  const [stickySetEnabled, setStickySetEnabled] = useState<boolean>(initialSession.stickySetEnabled);
  const [stickyBatchId, setStickyBatchId] = useState<string>(initialSession.stickyBatchId);
  const [stickyBatchCount, setStickyBatchCount] = useState<number>(initialSession.stickyBatchCount);
  const [presetSetName, setPresetSetName] = useState<string>(initialSession.presetSetName);
  const [cabinetSyncId, setCabinetSyncId] = useState<string>(initialSession.cabinetSyncId);
  const [shelfNumber, setShelfNumber] = useState<number>(initialSession.shelfNumber);
  const [sessionMeasuredCabinetSyncId, setSessionMeasuredCabinetSyncId] = useState<string>(
    initialSession.sessionMeasuredCabinetSyncId
  );
  const [sessionMeasuredShelfNumber, setSessionMeasuredShelfNumber] = useState<number | null>(
    initialSession.sessionMeasuredShelfNumber
  );
  const [sessionMeasuredAt, setSessionMeasuredAt] = useState<string | null>(
    initialSession.sessionMeasuredAt
  );

  const clearSessionMeasured = () => {
    setSessionMeasuredCabinetSyncId("");
    setSessionMeasuredShelfNumber(null);
    setSessionMeasuredAt(null);
  };

  const [showExistingPicker, setShowExistingPicker] = useState(false);
  const [existingFilter, setExistingFilter] = useState("");
  const [sending, setSending] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [cropTarget, setCropTarget] = useState<{ slot: "standard" | "shelf-title" | "shelf-spine"; index: number; src: string } | null>(null);
  const [copiesCount, setCopiesCount] = useState<number>(1);
  const [qualityProfile, setQualityProfile] = useState<RelayQualityProfile>(() => loadRelayQualityProfile());
  const history = useRelayHistory();
  const relayQueueItems = useRelayUploadQueue();
  const relayQueueSummary = useMemo(
    () => computeRelayQueueSummary(relayQueueItems),
    [relayQueueItems]
  );
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const activeCaptureSlotRef = useRef<"standard" | "shelf-title" | "shelf-spine">("standard");

  // Validate persisted cabinet/shelf once cabinets finish hydrating
  useEffect(() => {
    if (cabinets.length === 0) return;
    if (!cabinetSyncId) {
      setCabinetSyncId(cabinets[0].sync_id);
      if (workflowStep !== "select-shelf") {
        setWorkflowStep("select-shelf");
        setEditMeasureFromCapture(false);
      }
      return;
    }
    const { next, staleResetReason } = sanitizeRelaySessionWithCabinets(
      {
        workflowStep,
        captureMode,
        stickySetEnabled,
        stickyBatchId,
        stickyBatchCount,
        presetSetName,
        cabinetSyncId,
        shelfNumber,
        editMeasureFromCapture,
        sessionMeasuredCabinetSyncId,
        sessionMeasuredShelfNumber,
        sessionMeasuredAt,
      },
      cabinets
    );
    if (staleResetReason) {
      setWorkflowStep(next.workflowStep);
      setCabinetSyncId(next.cabinetSyncId);
      setShelfNumber(next.shelfNumber);
      setEditMeasureFromCapture(false);
      clearSessionMeasured();
      setFeedback({
        type: "err",
        text: "הארון או המדף השמורים מהסשן הקודם אינם קיימים עוד — אנא בחר מדף מחדש.",
      });
    }
  }, [cabinets, cabinetSyncId, shelfNumber, workflowStep]);

  const prevPresetSetNameRef = useRef<string>(presetSetName);
  const latestSessionSnapshotRef = useRef({
    workflowStep,
    captureMode,
    stickySetEnabled,
    stickyBatchId,
    stickyBatchCount,
    presetSetName,
    cabinetSyncId,
    shelfNumber,
    editMeasureFromCapture,
    sessionMeasuredCabinetSyncId,
    sessionMeasuredShelfNumber,
    sessionMeasuredAt,
  });
  latestSessionSnapshotRef.current = {
    workflowStep,
    captureMode,
    stickySetEnabled,
    stickyBatchId,
    stickyBatchCount,
    presetSetName,
    cabinetSyncId,
    shelfNumber,
    editMeasureFromCapture,
    sessionMeasuredCabinetSyncId,
    sessionMeasuredShelfNumber,
    sessionMeasuredAt,
  };

  useEffect(() => {
    const snapshot = latestSessionSnapshotRef.current;
    const onlyPresetChanged = prevPresetSetNameRef.current !== presetSetName;
    prevPresetSetNameRef.current = presetSetName;
    if (!onlyPresetChanged) {
      savePersistedRelaySession(snapshot);
      return;
    }
    const timer = window.setTimeout(() => {
      savePersistedRelaySession(latestSessionSnapshotRef.current);
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    workflowStep,
    captureMode,
    stickySetEnabled,
    stickyBatchId,
    stickyBatchCount,
    presetSetName,
    cabinetSyncId,
    shelfNumber,
    editMeasureFromCapture,
    sessionMeasuredCabinetSyncId,
    sessionMeasuredShelfNumber,
    sessionMeasuredAt,
  ]);

  useEffect(() => {
    return () => {
      savePersistedRelaySession(latestSessionSnapshotRef.current);
    };
  }, []);

  const existingSets = useMemo<ExistingSetOption[]>(() => {
    const map = new Map<string, ExistingSetOption>();
    for (const b of books) {
      if (b.deleted_at) continue;
      const name = String(b.set_name || "").trim();
      if (!name) continue;
      const existing = map.get(name);
      if (!existing) {
        map.set(name, {
          setName: name,
          author: String(b.author || "").trim(),
          count: 1,
          cabinetSyncId: b.cabinet_sync_id || null,
          cabinetCode: b.cabinet_code || null,
          shelfNumber: b.shelf_number ?? null,
          updatedAt: String(b.updated_at || ""),
        });
      } else {
        existing.count += 1;
        if (b.updated_at && b.updated_at > existing.updatedAt) {
          existing.updatedAt = b.updated_at;
          if (b.cabinet_sync_id) existing.cabinetSyncId = b.cabinet_sync_id;
          if (b.cabinet_code) existing.cabinetCode = b.cabinet_code;
          if (b.shelf_number) existing.shelfNumber = b.shelf_number;
          if (!existing.author && b.author) existing.author = String(b.author).trim();
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.setName.localeCompare(b.setName, "he"));
  }, [books]);

  const filteredExistingSets = useMemo(() => {
    const q = existingFilter.trim().toLowerCase();
    if (!q) return existingSets.slice(0, 25);
    return existingSets
      .filter((s) => s.setName.toLowerCase().includes(q) || s.author.toLowerCase().includes(q))
      .slice(0, 25);
  }, [existingSets, existingFilter]);

  const matchedExistingSet = useMemo(() => {
    const q = presetSetName.trim();
    if (!q) return null;
    return existingSets.find((s) => s.setName === q) || null;
  }, [existingSets, presetSetName]);

  const selectedCabinet = cabinets.find((c) => c.sync_id === cabinetSyncId) || null;

  const staleStatuses = useMemo(
    () =>
      computeStaleShelfStatuses(
        cabinetShelves.map((s) => ({
          cabinetRef: s.cabinet_sync_id,
          shelfNumber: s.shelf_number,
          measuredAt: s.measured_at,
          shelfType: s.shelf_type,
          widthCm: s.width_cm,
          standingCm: s.standing_cm,
          lyingCm: s.lying_cm,
        })),
        books.map((b) => ({
          cabinetRef: b.cabinet_sync_id,
          shelfNumber: b.shelf_number,
          location_updated_at: b.location_updated_at || b.updated_at || null,
          deleted_at: b.deleted_at,
        }))
      ),
    [cabinetShelves, books]
  );

  const activeShelfStaleAdditionsCount = useMemo(() => {
    if (!selectedCabinet) return 0;
    const key = buildShelfLocationKey(selectedCabinet.sync_id, shelfNumber);
    return (key ? staleStatuses.byKey.get(key)?.addedBooksCount : 0) ?? 0;
  }, [selectedCabinet, shelfNumber, staleStatuses]);

  const activeSessionMeasuredAt = useMemo(() => {
    if (!selectedCabinet || !sessionMeasuredAt) return null;
    if (sessionMeasuredCabinetSyncId !== selectedCabinet.sync_id) return null;
    if (sessionMeasuredShelfNumber !== shelfNumber) return null;
    return sessionMeasuredAt;
  }, [selectedCabinet, sessionMeasuredCabinetSyncId, sessionMeasuredShelfNumber, shelfNumber, sessionMeasuredAt]);

  const matchedSetLocationCheck = useMemo(() => {
    if (!matchedExistingSet) return null;
    return resolveContinueSetMetadataOnly({
      currentCabinetId: selectedCabinet?.sync_id || null,
      currentShelfNumber: shelfNumber,
      existingSet: {
        set_name: matchedExistingSet.setName,
        cabinet_sync_id: matchedExistingSet.cabinetSyncId,
        cabinet_code: matchedExistingSet.cabinetCode,
        shelf_number: matchedExistingSet.shelfNumber,
      },
    });
  }, [matchedExistingSet, selectedCabinet?.sync_id, shelfNumber]);

  const compressSlotItemWithProfile = async (
    sourceUrl: string,
    slot: RelaySlotKind,
    profile: RelayQualityProfile,
    workingPreviewUrl?: string
  ): Promise<CompressedCapture> => {
    const plan = getCompressionPlan(slot, profile);
    const compressed = await compressImageDataUrl(sourceUrl, plan.maxBytesB64, 0, {
      highResHorizontal: plan.highResHorizontal,
      customSteps: plan.steps,
      slot,
    });
    return {
      ...compressed,
      rotation: 0,
      slot,
      highResHorizontal: plan.highResHorizontal,
      workingPreviewUrl: workingPreviewUrl || sourceUrl,
    };
  };

  const handleChangeQualityProfile = async (nextProfile: RelayQualityProfile) => {
    setQualityProfile(nextProfile);
    saveRelayQualityProfile(nextProfile);
    if (photos.length === 0 && shelfTitlePhotos.length === 0 && shelfSpinePhotos.length === 0) {
      return;
    }
    setProcessingPhoto(true);
    try {
      const recompressList = async (list: CompressedCapture[], slot: RelaySlotKind) =>
        Promise.all(
          list.map(async (item) => {
            const working = item.workingPreviewUrl || item.previewUrl;
            const recomputed = await compressSlotItemWithProfile(working, slot, nextProfile, working);
            return { ...recomputed, rotation: item.rotation || 0 };
          })
        );
      const [nextStd, nextTitles, nextSpines] = await Promise.all([
        photos.length > 0 ? recompressList(photos, "standard") : Promise.resolve(photos),
        shelfTitlePhotos.length > 0 ? recompressList(shelfTitlePhotos, "shelf-title") : Promise.resolve(shelfTitlePhotos),
        shelfSpinePhotos.length > 0 ? recompressList(shelfSpinePhotos, "shelf-spine") : Promise.resolve(shelfSpinePhotos),
      ]);
      setPhotos(nextStd);
      setShelfTitlePhotos(nextTitles);
      setShelfSpinePhotos(nextSpines);
    } catch {
      // Keep existing captures intact if recompression fails
    } finally {
      setProcessingPhoto(false);
    }
  };

  const openCropForSlot = async (
    slot: RelaySlotKind,
    index: number
  ) => {
    const list = slot === "shelf-title" ? shelfTitlePhotos : slot === "shelf-spine" ? shelfSpinePhotos : photos;
    const item = list[index];
    if (!item) return;
    const baseSource = item.workingPreviewUrl || item.previewUrl;
    const rot = (item.rotation || 0) % 360;
    if (rot !== 0) {
      setProcessingPhoto(true);
      try {
        const bakedWorking = await prepareWorkingSourceDataUrl(baseSource, rot);
        setCropTarget({ slot, index, src: bakedWorking });
      } catch {
        setCropTarget({ slot, index, src: baseSource });
      } finally {
        setProcessingPhoto(false);
      }
    } else {
      setCropTarget({ slot, index, src: baseSource });
    }
  };

  const handleConfirmCrop = async (croppedDataUrl: string) => {
    if (!cropTarget) return;
    const { slot, index } = cropTarget;
    setProcessingPhoto(true);
    try {
      const normalized = await compressSlotItemWithProfile(
        croppedDataUrl,
        slot,
        qualityProfile,
        croppedDataUrl
      );
      if (slot === "shelf-title") {
        setShelfTitlePhotos((prev) => prev.map((item, i) => (i === index ? normalized : item)));
      } else if (slot === "shelf-spine") {
        setShelfSpinePhotos((prev) => prev.map((item, i) => (i === index ? normalized : item)));
      } else {
        setPhotos((prev) => prev.map((item, i) => (i === index ? normalized : item)));
      }
      setCropTarget(null);
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "שגיאה בחיתוך התמונה" });
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleSelectExistingSet = (opt: ExistingSetOption) => {
    setPresetSetName(opt.setName);
    if (captureMode === "standard") {
      setStickySetEnabled(true);
      if (!stickyBatchId) setStickyBatchId(`mobbatch_${Date.now()}`);
    }
    setShowExistingPicker(false);
    setExistingFilter("");
  };

  const appendCompressedDataUrl = async (
    dataUrl: string,
    slot: RelaySlotKind = activeCaptureSlotRef.current
  ) => {
    const workingUrl = await prepareWorkingSourceDataUrl(dataUrl, 0);
    const compressed = await compressSlotItemWithProfile(workingUrl, slot, qualityProfile, workingUrl);
    if (slot === "shelf-title") {
      setShelfTitlePhotos((prev) => [...prev, compressed].slice(0, 3));
    } else if (slot === "shelf-spine") {
      setShelfSpinePhotos((prev) => [...prev, compressed].slice(0, 3));
    } else {
      setPhotos((prev) => [...prev, compressed].slice(0, 10));
    }
  };

  const handleCaptureCamera = async (slot: "standard" | "shelf-title" | "shelf-spine" = "standard") => {
    setFeedback(null);
    activeCaptureSlotRef.current = slot;
    if (slot === "standard" && photos.length >= 10) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 4 תמונות במשלוח אחד (שדרה ראשית + שער/זוויות)." });
      return;
    }
    if (slot === "shelf-title" && shelfTitlePhotos.length >= 3) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 3 תמונות שער ופרטים במשלוח אחד." });
      return;
    }
    if (slot === "shelf-spine" && shelfSpinePhotos.length >= 3) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 3 תמונות שדרות במשלוח אחד." });
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        setProcessingPhoto(true);
        const photo = await Camera.getPhoto({
          quality: 92,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Camera,
        });
        if (photo.dataUrl) {
          await appendCompressedDataUrl(photo.dataUrl, slot);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "";
        if (!msg.toLowerCase().includes("cancel")) {
          setFeedback({ type: "err", text: "לא ניתן לצלם כעת מהמצלמה — נסה בחירה מהגלריה." });
        }
      } finally {
        setProcessingPhoto(false);
      }
      return;
    }

    cameraInputRef.current?.click();
  };

  const handlePickGallery = async (slot: "standard" | "shelf-title" | "shelf-spine" = "standard") => {
    setFeedback(null);
    activeCaptureSlotRef.current = slot;
    if (slot === "standard" && photos.length >= 10) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 4 תמונות במשלוח אחד." });
      return;
    }
    if (slot === "shelf-title" && shelfTitlePhotos.length >= 3) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 3 תמונות שער ופרטים במשלוח אחד." });
      return;
    }
    if (slot === "shelf-spine" && shelfSpinePhotos.length >= 3) {
      setFeedback({ type: "err", text: "ניתן לצרף עד 3 תמונות שדרות במשלוח אחד." });
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        setProcessingPhoto(true);
        const photo = await Camera.getPhoto({
          quality: 92,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });
        if (photo.dataUrl) {
          await appendCompressedDataUrl(photo.dataUrl, slot);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "";
        if (!msg.toLowerCase().includes("cancel")) {
          setFeedback({ type: "err", text: "בחירת התמונה מהגלריה בוטלה או נכשלה." });
        }
      } finally {
        setProcessingPhoto(false);
      }
      return;
    }

    galleryInputRef.current?.click();
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const slot = activeCaptureSlotRef.current;
    setProcessingPhoto(true);
    setFeedback(null);
    try {
      const limitCount =
        slot === "shelf-title"
          ? Math.max(0, 3 - shelfTitlePhotos.length)
          : slot === "shelf-spine"
          ? Math.max(0, 3 - shelfSpinePhotos.length)
          : Math.max(0, 10 - photos.length);
      for (const file of files.slice(0, limitCount)) {
        const rawUrl = await readFileAsDataUrl(file);
        await appendCompressedDataUrl(rawUrl, slot);
      }
    } catch (err: unknown) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "שגיאה בעיבוד התמונה" });
    } finally {
      setProcessingPhoto(false);
    }
  };

  const hasPresetSet = presetSetName.trim().length > 0;
  const canSendShelfSet =
    shelfTitlePhotos.length > 0 || (hasPresetSet && shelfSpinePhotos.length > 0);

    const handleSend = async () => {
    const isShelf = captureMode === "shelf-set";
    if (isShelf && !canSendShelfSet) return;
    if (!isShelf && photos.length === 0) return;

    setSending(true);
    setFeedback(null);
    const targetCabinetCode = selectedCabinet?.code || null;
    const targetShelf = selectedCabinet ? shelfNumber : null;
    const safeCopies = Math.max(1, Math.min(20, Math.round(copiesCount || 1)));

    try {
      // Mark unused prop acknowledged cleanly (upload runs through App.tsx background worker)
      void onSendRelay;
      void markRelayHistoryPickedUp;

      if (!isShelf && photos.length > 1 && multiPhotoMode === "separate_volumes") {
        const activeBatchId = stickySetEnabled ? stickyBatchId : `mobbatch_${Date.now()}`;
        const queuedMetas: Array<{ id: string; createdAt: string }> = [];
        try {
          for (let i = 0; i < photos.length; i++) {
            const singleBatch = await compressBatchForRelay([photos[i]], {
              profile: qualityProfile,
              isShelfSet: false,
              titleCount: 1,
            });
            const guard = canEnqueueRelayBatch(singleBatch.mainBase64.length);
            if (!guard.ok) {
              throw new Error(guard.reason || "תור השליחה מלא כרגע — המתן רגע ונסה שוב.");
            }
            const meta = await enqueueRelayUploadBatch({
              clientRelayId: createClientRelayId(),
              mainBase64: singleBatch.mainBase64,
              extraBase64s: [],
              photoCount: 1,
              cabinetSyncId: selectedCabinet?.sync_id || null,
              cabinetCode: targetCabinetCode,
              shelfNumber: targetShelf,
              setBatchId: activeBatchId,
              isShelfSet: false,
              presetSetName: presetSetName.trim(),
              copiesCount: safeCopies,
              shelfMeasuredAt: activeSessionMeasuredAt,
              legacyItemId: legacyCaptureTarget?.id || null,
              legacySetItemIds: legacySetCaptureTarget ? legacySetCaptureTarget.items.map((x) => x.id) : null,
              sourceBookBarcode: legacyCaptureTarget?.verified_barcodes?.[0] || null,
            });
            queuedMetas.push({ id: meta.id, createdAt: meta.createdAt });
          }
        } catch (loopErr) {
          if (queuedMetas.length > 0) {
            if (selectedCabinet?.sync_id) {
              setDirtyCountShelfKey(`${selectedCabinet.sync_id}__${targetShelf}`);
            }
            setPhotos((prev) => prev.slice(queuedMetas.length));
            if (stickySetEnabled) setStickyBatchCount((c) => c + queuedMetas.length);
            onKickRelayQueue?.();
          }
          throw loopErr;
        }
        if (selectedCabinet?.sync_id) {
          setDirtyCountShelfKey(`${selectedCabinet.sync_id}__${targetShelf}`);
        }
        setPhotos([]);
        setCopiesCount(1);
        if (stickySetEnabled) setStickyBatchCount((c) => c + queuedMetas.length);
        onKickRelayQueue?.();
        setFeedback({
          type: "ok",
          text: connected
            ? `${queuedMetas.length} כרכים נוספו לתור לשליחה ברקע — אפשר להמשיך לצלם מיד!`
            : `${queuedMetas.length} כרכים נשמרו מקומית ויישלחו אוטומטית בחזרת חיבור.`,
        });
        return;
      }

      const ordered = isShelf ? [...shelfTitlePhotos, ...shelfSpinePhotos] : photos;
      const totalPhotoCount = ordered.length;
      const titleCount = isShelf ? shelfTitlePhotos.length : 1;
      const batch = await compressBatchForRelay(ordered, {
        profile: qualityProfile,
        isShelfSet: isShelf,
        titleCount,
      });
      const incomingChars =
        batch.mainBase64.length + batch.extraBase64s.reduce((acc, s) => acc + s.length, 0);
      const guard = canEnqueueRelayBatch(incomingChars);
      if (!guard.ok) {
        setFeedback({
          type: "err",
          text: guard.reason || "תור השליחה מלא כרגע — המתן רגע ונסה שוב.",
        });
        return;
      }

      await enqueueRelayUploadBatch({
        clientRelayId: createClientRelayId(),
        mainBase64: batch.mainBase64,
        extraBase64s: batch.extraBase64s,
        photoCount: totalPhotoCount,
        cabinetSyncId: selectedCabinet?.sync_id || null,
        cabinetCode: targetCabinetCode,
        shelfNumber: targetShelf,
        setBatchId: !isShelf && stickySetEnabled ? stickyBatchId : null,
        isShelfSet: isShelf,
        presetSetName: (isShelf || stickySetEnabled) ? presetSetName.trim() : "",
        titleImagesCount: isShelf ? shelfTitlePhotos.length : undefined,
        copiesCount: safeCopies,
        shelfMeasuredAt: activeSessionMeasuredAt,
        legacyItemId: legacyCaptureTarget?.id || null,
        legacySetItemIds: legacySetCaptureTarget ? legacySetCaptureTarget.items.map((x) => x.id) : null,
        sourceBookBarcode: legacyCaptureTarget?.verified_barcodes?.[0] || null,
      });
      // Background worker starts upload immediately without blocking UI
      onKickRelayQueue?.();
      void prependRelayHistoryItems;
      if (selectedCabinet?.sync_id) {
        setDirtyCountShelfKey(`${selectedCabinet.sync_id}__${targetShelf}`);
      }
      setCopiesCount(1);
      if (legacyCaptureTarget) {
        setLegacyCaptureTarget(null);
      }
      if (legacySetCaptureTarget) {
        setLegacySetCaptureTarget(null);
      }
      if (isShelf) {
        setShelfTitlePhotos([]);
        setShelfSpinePhotos([]);
      } else {
        setPhotos([]);
        if (stickySetEnabled) setStickyBatchCount((c) => c + 1);
      }
      savePersistedRelaySession({
        workflowStep,
        captureMode,
        stickySetEnabled,
        stickyBatchId,
        stickyBatchCount: !isShelf && stickySetEnabled ? stickyBatchCount + 1 : stickyBatchCount,
        presetSetName,
        cabinetSyncId,
        shelfNumber,
        editMeasureFromCapture,
        sessionMeasuredCabinetSyncId,
        sessionMeasuredShelfNumber,
        sessionMeasuredAt,
      });
      const keptInfo: string[] = [];
      if (presetSetName.trim()) keptInfo.push(`סט "${presetSetName.trim()}"`);
      if (selectedCabinet) {
        keptInfo.push(`ארון ${selectedCabinet.code} · ${formatRelayShelfLabel(shelfNumber, selectedCabinet.shelves_count)}`);
      }
      const keptSuffix = keptInfo.length > 0 ? ` (${keptInfo.join(" · ")} נשמרו לצילום הבא)` : "";
      setFeedback({
        type: "ok",
        text: connected
          ? isShelf
            ? shelfTitlePhotos.length === 0
              ? `המשך הסט "${presetSetName.trim()}" (${shelfSpinePhotos.length} שדרות) נשלח ברקע — אפשר להמשיך לצלם!${keptSuffix}`
              : `סט המדף (${shelfTitlePhotos.length} שער/פרטים + ${shelfSpinePhotos.length} שדרות) נשלח ברקע — אפשר להמשיך לצלם!${keptSuffix}`
            : `נשמר בתור לשליחה ברקע — אפשר להמשיך לצלם מיד!${keptSuffix}`
          : `נשמר מקומית במכשיר ויישלח אוטומטית בחזרת חיבור.${keptSuffix}`,
      });
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : "שליחת התמונות נכשלה";
      const cleanMsg =
        rawMsg.includes("exceeds the maximum allowed size") || rawMsg.includes("1,048,576")
          ? "משקל התמונות הכולל חרג ממגבלת הענן. בוצעה דחיסה מותאמת, אנא נסה לשלוח שוב."
          : rawMsg;
      setFeedback({ type: "err", text: cleanMsg });
    } finally {
      setSending(false);
    }
  };

  const renderExistingSetPicker = () => {
    if (existingSets.length === 0) return null;
    return (
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowExistingPicker((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--otzar-accent)]/60 bg-[var(--otzar-accent-soft)] px-2.5 py-1.5 text-xs font-bold text-[var(--otzar-accent)]"
          >
            <Search className="h-3.5 w-3.5" />
            <span>{showExistingPicker ? "סגור רשימת סטים" : `המשך סט קיים מהמאגר (${existingSets.length})`}</span>
          </button>
          {matchedExistingSet && (
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              סט קיים ({matchedExistingSet.count} כרכים)
            </span>
          )}
        </div>
        {matchedExistingSet &&
          matchedSetLocationCheck?.locationDiffersFromActive &&
          matchedSetLocationCheck.previousLocationLabel && (
            <p className="rounded-xl border border-amber-300/70 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              הערה: כרכי הסט הקודמים נמצאים ב{matchedSetLocationCheck.previousLocationLabel} — השליחה תישמר במדף הנעול הנוכחי.
            </p>
          )}

        {showExistingPicker && (
          <div className="space-y-2 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-2.5">
            <div className="relative">
              <input
                type="text"
                value={existingFilter}
                onChange={(e) => setExistingFilter(e.target.value)}
                placeholder="סנן לפי שם סט או מחבר..."
                className="min-h-[38px] w-full rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-3 text-xs text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
              />
              {existingFilter && (
                <button
                  type="button"
                  onClick={() => setExistingFilter("")}
                  aria-label="נקה סינון"
                  className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--otzar-text-muted)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="max-h-44 overflow-y-auto divide-y divide-[var(--otzar-border-muted)] rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
              {filteredExistingSets.length === 0 ? (
                <p className="p-2.5 text-center text-xs text-[var(--otzar-text-muted)]">לא נמצאו סטים תואמים</p>
              ) : (
                filteredExistingSets.map((s) => (
                  <button
                    key={s.setName}
                    type="button"
                    onClick={() => handleSelectExistingSet(s)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-right hover:bg-[var(--otzar-surface-alt)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[var(--otzar-text)]">{s.setName}</p>
                      <p className="truncate text-[11px] text-[var(--otzar-text-muted)]">
                        {s.author ? `${s.author} · ` : ""}
                        {s.count} כרכים
                        {s.cabinetCode ? ` · ארון ${s.cabinetCode} מדף ${s.shelfNumber || 1}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] font-bold text-[var(--otzar-accent)]">בחר</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const clearUnsentPhotos = () => {
    setPhotos([]);
    setShelfTitlePhotos([]);
    setShelfSpinePhotos([]);
  };

  const unsentPhotoCount =
    captureMode === "shelf-set" ? shelfTitlePhotos.length + shelfSpinePhotos.length : photos.length;

  if (workflowStep === "select-shelf" || !selectedCabinet) {
    return (
      <div className="space-y-3">
        {feedback && (
          <div
            className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-300/70 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                : "border-rose-300/70 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
        <AiRelayShelfSelectStep
          cabinets={cabinets}
          cabinetShelves={cabinetShelves}
          books={books}
          connected={connected}
          cabinetSyncId={selectedCabinet?.sync_id || cabinetSyncId}
          shelfNumber={shelfNumber}
          onSelectCabinet={(nextId) => {
            clearSessionMeasured();
            setCabinetSyncId(nextId);
            setShelfNumber(1);
            setFeedback(null);
          }}
          onSelectShelf={(nextShelf) => {
            clearSessionMeasured();
            setShelfNumber(nextShelf);
            setFeedback(null);
          }}
          onProceedToMeasure={() => {
            if (!selectedCabinet && cabinets[0]) {
              setCabinetSyncId(cabinets[0].sync_id);
            }
            setEditMeasureFromCapture(false);
            setFeedback(null);
            setWorkflowStep("measure-shelf");
          }}
          onSkipToCapture={() => {
            if (!selectedCabinet && cabinets[0]) {
              setCabinetSyncId(cabinets[0].sync_id);
            }
            clearSessionMeasured();
            setEditMeasureFromCapture(false);
            setFeedback(null);
            setWorkflowStep("capture");
          }}
          onMarkShelfFull={
            onMarkShelfFull
              ? async (cab, sh) => {
                  await onMarkShelfFull({
                    cabinetSyncId: cab.sync_id,
                    cabinetCode: cab.code,
                    shelfNumber: sh,
                  });
                  setFeedback({
                    type: "ok",
                    text: `${formatRelayShelfLabel(sh, cab.shelves_count)} בארון ${cab.code} סומן כמלא (0 פנוי).`,
                  });
                }
              : undefined
          }
          onOpenQuickMeasure={onOpenQuickMeasure}
          onOpenShelfAudit={onOpenShelfAudit}
        />
      </div>
    );
  }

  if (workflowStep === "measure-shelf") {
    return (
      <AiRelayMeasureStep
        cabinet={selectedCabinet}
        shelfNumber={shelfNumber}
        cabinetShelves={cabinetShelves}
        meta={meta}
        connected={connected}
        editFromCapture={editMeasureFromCapture}
        staleAdditionsCount={activeShelfStaleAdditionsCount}
        onMarkShelfFull={
          onMarkShelfFull && selectedCabinet
            ? () =>
                onMarkShelfFull({
                  cabinetSyncId: selectedCabinet.sync_id,
                  cabinetCode: selectedCabinet.code,
                  shelfNumber,
                })
            : undefined
        }
        onChangeShelf={() => {
          clearSessionMeasured();
          setEditMeasureFromCapture(false);
          setFeedback(null);
          setWorkflowStep("select-shelf");
        }}
        onSkipToCapture={() => {
          if (!editMeasureFromCapture) {
            clearSessionMeasured();
          }
          setEditMeasureFromCapture(false);
          setFeedback(null);
          setWorkflowStep("capture");
        }}
        onSavedAndContinue={(info) => {
          setSessionMeasuredCabinetSyncId(info.cabinet.sync_id);
          setSessionMeasuredShelfNumber(info.shelfNumber);
          setSessionMeasuredAt(info.measuredAt);
          setEditMeasureFromCapture(false);
          setWorkflowStep("capture");
          setFeedback({
            type: "ok",
            text: `מדידת ${formatRelayShelfLabel(info.shelfNumber, info.cabinet.shelves_count)} בארון ${info.cabinet.code} נשמרה (${info.totalCm} ס״מ) — מוכן לצילום.`,
          });
        }}
        onSaveShelf={onSaveShelf}
        onResetShelf={async (params) => {
          const resetDoc = await onResetShelf(params);
          clearSessionMeasured();
          return resetDoc;
        }}
      />
    );
  }

  return (
    <div className="space-y-3.5">
      <LockedShelfTopBar
        cabinet={selectedCabinet}
        shelfNumber={shelfNumber}
        cabinetShelves={cabinetShelves}
        unsentPhotoCount={unsentPhotoCount}
        staleAdditionsCount={activeShelfStaleAdditionsCount}
        connected={connected}
        hasActivityWithoutCount={dirtyCountShelfKey === `${selectedCabinet.sync_id}__${shelfNumber}`}
        onSaveExpectedCount={
          onSaveExpectedCount
            ? async (expectedBookCount) => {
                const res = await onSaveExpectedCount({
                  cabinetSyncId: selectedCabinet.sync_id,
                  cabinetCode: selectedCabinet.code,
                  shelfNumber,
                  expectedBookCount,
                });
                setDirtyCountShelfKey(null);
                return { savedOffline: res.savedOffline };
              }
            : undefined
        }
        onMarkShelfFull={
          onMarkShelfFull
            ? async () => {
                const updated = await onMarkShelfFull({
                  cabinetSyncId: selectedCabinet.sync_id,
                  cabinetCode: selectedCabinet.code,
                  shelfNumber,
                });
                setSessionMeasuredCabinetSyncId(selectedCabinet.sync_id);
                setSessionMeasuredShelfNumber(shelfNumber);
                setSessionMeasuredAt(String(updated.measured_at || updated.updated_at || new Date().toISOString()));
                setFeedback({
                  type: "ok",
                  text: `${formatRelayShelfLabel(shelfNumber, selectedCabinet.shelves_count)} בארון ${selectedCabinet.code} סומן כמלא (0 פנוי).`,
                });
              }
            : undefined
        }
        onEditMeasure={() => {
          setEditMeasureFromCapture(true);
          setFeedback(null);
          setWorkflowStep("measure-shelf");
        }}
        onClearUnsentPhotos={clearUnsentPhotos}
        onFinishOrChangeShelf={() => {
          clearSessionMeasured();
          setDirtyCountShelfKey(null);
          setEditMeasureFromCapture(false);
          setFeedback(null);
          setWorkflowStep("select-shelf");
        }}
        onNextShelf={() => {
          const target = computeNextShelfTarget(shelfNumber, selectedCabinet.shelves_count);
          clearSessionMeasured();
          setDirtyCountShelfKey(null);
          setEditMeasureFromCapture(false);
          if (target.reachedCabinetEnd) {
            setShelfNumber(1);
            setWorkflowStep("select-shelf");
            setFeedback({
              type: "ok",
              text: `סיימת את כל המדפים והגג בארון ${selectedCabinet.code} — בחר מדף או ארון חדש.`,
            });
          } else {
            setShelfNumber(target.nextShelf);
            setWorkflowStep("measure-shelf");
            setFeedback({
              type: "ok",
              text: target.isRoof
                ? `עברת אל גג הארון (${selectedCabinet.code}) — מדוד או דלג לצילום.`
                : `עברת למדף ${target.nextShelf} בארון ${selectedCabinet.code} — מדוד או דלג לצילום.`,
            });
          }
        }}
      />

      {/* Hidden web file fallbacks */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFileInputChange}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-300/70 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
              : "border-rose-300/70 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {onSyncLegacyItems && onSubmitLegacyVerifyRequest && (
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[var(--otzar-surface-alt)] p-1 border border-[var(--otzar-border-muted)]">
          <button
            type="button"
            onClick={() => setRelayPanelMode("capture")}
            className={`min-h-[42px] rounded-xl text-xs font-bold transition-colors ${
              relayPanelMode === "capture"
                ? "bg-[var(--otzar-accent)] text-white shadow-xs"
                : "text-[var(--otzar-text-muted)]"
            }`}
          >
            צילום AI
          </button>
          <button
            type="button"
            onClick={() => setRelayPanelMode("verify")}
            className={`min-h-[42px] rounded-xl text-xs font-bold transition-colors ${
              relayPanelMode === "verify"
                ? "bg-[var(--otzar-accent)] text-white shadow-xs"
                : "text-[var(--otzar-text-muted)]"
            }`}
          >
            אימות מדף (אקסל)
          </button>
        </div>
      )}

      {relayPanelMode === "verify" && onSyncLegacyItems && onSubmitLegacyVerifyRequest ? (
        <LegacyShelfVerifyPanel
          cabinet={selectedCabinet}
          shelfNumber={shelfNumber}
          connected={connected}
          onSyncLegacyItems={onSyncLegacyItems}
          onSubmitLegacyVerifyRequest={onSubmitLegacyVerifyRequest}
          onItemVerifiedOnShelf={() => {
            if (selectedCabinet?.sync_id) {
              setDirtyCountShelfKey(`${selectedCabinet.sync_id}__${shelfNumber}`);
            }
          }}
          onCaptureForLegacyItem={(item) => {
            setLegacySetCaptureTarget(null);
            setLegacyCaptureTarget(item);
            setCaptureMode("standard");
            setCopiesCount(Math.max(1, item.copies || 1));
            setRelayPanelMode("capture");
            setFeedback({ type: "ok", text: `צילום להשלמה עבור ${item.id} · ${item.title}` });
          }}
          onCaptureForLegacySet={(setGroup) => {
            setLegacyCaptureTarget(null);
            setLegacySetCaptureTarget(setGroup);
            setCaptureMode("shelf-set");
            setPresetSetName(setGroup.set_name);
            setShelfTitlePhotos([]);
            setShelfSpinePhotos([]);
            setRelayPanelMode("capture");
            setFeedback({
              type: "ok",
              text: `צילום סט על המדף: ׳${setGroup.set_name}׳ (${setGroup.items.length} כרכים מהאקסל)`,
            });
          }}
          onAddUnlistedBook={() => {
            setLegacyCaptureTarget(null);
            setLegacySetCaptureTarget(null);
            setCaptureMode("standard");
            setRelayPanelMode("capture");
          }}
        />
      ) : (
      <>
      {legacyCaptureTarget && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-100">
          <div className="min-w-0 truncate">
            <strong>צילום להשלמה:</strong> {legacyCaptureTarget.id} · {legacyCaptureTarget.title}
            {legacyCaptureTarget.verified_barcodes?.[0] ? ` (ברקוד ${legacyCaptureTarget.verified_barcodes[0]})` : ""}
          </div>
          <button
            type="button"
            onClick={() => setLegacyCaptureTarget(null)}
            className="shrink-0 rounded-lg border border-indigo-300 px-2 py-1 text-[11px] font-bold"
          >
            בטל
          </button>
        </div>
      )}
      {legacySetCaptureTarget && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-indigo-400 bg-indigo-50 px-3 py-2 text-xs text-indigo-950 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-100">
          <div className="min-w-0">
            <div className="font-bold truncate">
              צילום סט על המדף: {legacySetCaptureTarget.set_name} ({legacySetCaptureTarget.items.length} כרכים)
            </div>
            <div className="text-[11px] opacity-85 truncate">
              מדף מקור: {legacySetCaptureTarget.legacy_shelf} · צלם שער אחד (אופציונלי) ושדרות (1–3 תמונות)
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLegacySetCaptureTarget(null)}
            className="shrink-0 rounded-lg border border-indigo-300 px-2 py-1 text-[11px] font-bold"
          >
            בטל
          </button>
        </div>
      )}
      <RelayQualitySelector
        value={qualityProfile}
        onChange={(next) => {
          void handleChangeQualityProfile(next);
        }}
        disabled={sending || processingPhoto}
      />

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[var(--otzar-surface-alt)] p-1 border border-[var(--otzar-border-muted)]">
        <button
          type="button"
          onClick={() => setCaptureMode("standard")}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-colors ${
            captureMode === "standard"
              ? "bg-[var(--otzar-accent)] text-white shadow-xs"
              : "text-[var(--otzar-text-muted)]"
          }`}
        >
          <CameraIcon className="h-4 w-4" />
          <span>רגיל / סט רציף</span>
        </button>
        <button
          type="button"
          onClick={() => setCaptureMode("shelf-set")}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-colors ${
            captureMode === "shelf-set"
              ? "bg-[var(--otzar-accent)] text-white shadow-xs"
              : "text-[var(--otzar-text-muted)]"
          }`}
        >
          <BookCopy className="h-4 w-4" />
          <span>סט מהמדף (שערים + שדרות)</span>
        </button>
      </div>

      {/* Sticky Set / Preset Set Bar */}
      {captureMode === "standard" ? (
        <div className="space-y-2.5 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 font-bold text-[var(--otzar-text)]">
              <input
                type="checkbox"
                checked={stickySetEnabled}
                onChange={(e) => {
                  const on = e.target.checked;
                  setStickySetEnabled(on);
                  if (on && !stickyBatchId) {
                    setStickyBatchId(`mobbatch_${Date.now()}`);
                    setStickyBatchCount(0);
                  }
                }}
                className="h-4 w-4 accent-[var(--otzar-accent)]"
              />
              <Layers className="h-4 w-4 text-[var(--otzar-accent)]" />
              <span>נעילת סדרה רציפה — כל צילום מתווסף אוטומטית לאותו סט</span>
            </label>
            {stickySetEnabled && (
              <button
                type="button"
                onClick={() => {
                  setStickyBatchId(`mobbatch_${Date.now()}`);
                  setStickyBatchCount(0);
                  setPresetSetName("");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--otzar-accent)] px-2.5 py-1 font-semibold text-[var(--otzar-accent)]"
              >
                <RotateCcw className="h-3 w-3" />
                התחל מקבץ חדש
              </button>
            )}
          </div>
          {stickySetEnabled && (
            <div className="space-y-2 pt-1">
              <div className="relative">
                <input
                  type="text"
                  value={presetSetName}
                  onChange={(e) => setPresetSetName(e.target.value)}
                  placeholder="שם סט מקדים לכל הצילומים במקבץ (אופציונלי)"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 text-sm text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
                />
                {presetSetName && (
                  <button
                    type="button"
                    onClick={() => setPresetSetName("")}
                    aria-label="נקה שם סט"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--otzar-text-muted)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              {renderExistingSetPicker()}
              <p className="text-[11px] text-[var(--otzar-text-muted)]">
                נשלחו במקבץ זה: <strong>{stickyBatchCount}</strong> ספרים · ארון, מדף וסט נשמרים אוטומטית גם אם עוצרים באמצע.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3 text-xs">
          <p className="font-bold text-[var(--otzar-text)]">מצב סט מהמדף — שערים ופרטים + שדרות:</p>
          <p className="text-[var(--otzar-text-muted)]">
            1) צלם תמונת שער אחת או יותר (למשל שער ראשי + גב השער לשנה/הוצאה), 2) צלם את שדרות הסט (1–3 תמונות). בהמשך לסט קיים מהמאגר ניתן לצלם שדרות בלבד!
          </p>
          <div className="relative">
            <input
              type="text"
              value={presetSetName}
              onChange={(e) => setPresetSetName(e.target.value)}
              placeholder="שם הסט (אופציונלי — או בחר סט קיים להמשך)"
              className="min-h-[40px] w-full rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 text-sm text-[var(--otzar-text)] outline-none focus:border-[var(--otzar-accent)]"
            />
            {presetSetName && (
              <button
                type="button"
                onClick={() => setPresetSetName("")}
                aria-label="נקה שם סט"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--otzar-text-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {renderExistingSetPicker()}
          {presetSetName.trim() && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--otzar-border-muted)]">
              <span className="text-[11px] text-[var(--otzar-text-muted)]">
                שם הסט יישמר לצילומים הבאים במדף הנעול
              </span>
              <button
                type="button"
                onClick={() => setPresetSetName("")}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>נקה שם סט</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Capture & Queue */}
        {captureMode === "shelf-set" ? (
          <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3.5">
            {/* Slot 1: 0..3 Title/Detail Pages */}
            <div className="space-y-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--otzar-text)]">
                  1. תמונות שער ופרטים ({shelfTitlePhotos.length}/3)
                  {hasPresetSet ? " · אופציונלי" : " *"}
                </span>
                {shelfTitlePhotos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShelfTitlePhotos([])}
                    className="text-xs font-semibold text-rose-600"
                  >
                    נקה הכל
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={processingPhoto || shelfTitlePhotos.length >= 3}
                  onClick={() => handleCaptureCamera("shelf-title")}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--otzar-accent)] px-2 text-xs font-bold text-white disabled:opacity-45"
                >
                  <CameraIcon className="h-4 w-4" />
                  <span>{shelfTitlePhotos.length === 0 ? "צלם שער" : "הוסף תמונת פרטים"}</span>
                </button>
                <button
                  type="button"
                  disabled={processingPhoto || shelfTitlePhotos.length >= 3}
                  onClick={() => handlePickGallery("shelf-title")}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2 text-xs font-semibold text-[var(--otzar-text)] disabled:opacity-45"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>מהגלריה</span>
                </button>
              </div>

              {shelfTitlePhotos.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {shelfTitlePhotos.map((tp, idx) => (
                    <div
                      key={idx}
                      className="relative overflow-hidden rounded-xl border border-[var(--otzar-border-muted)] bg-slate-950"
                    >
                      <img src={tp.previewUrl} alt={`שער ${idx + 1}`} className="h-24 w-full object-contain transition-transform duration-200" style={{ transform: tp.rotation ? `rotate(${tp.rotation}deg)` : undefined }} />
                      <div className="bg-[var(--otzar-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--otzar-accent)] tabular-nums truncate">
                        {idx === 0 ? "שער ראשי" : `פרטים ${idx + 1}`} · {Math.round(tp.byteSize / 1024)}K
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setShelfTitlePhotos((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, rotation: ((item.rotation || 0) + 90) % 360 } : item
                            )
                          )
                        }
                        aria-label="סובב 90°"
                        title="סובב 90°"
                        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/80 text-white hover:bg-slate-800"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openCropForSlot("shelf-title", idx)}
                        aria-label="חתוך תמונה"
                        title="חתוך תמונה"
                        className="absolute right-8 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-slate-950"
                      >
                        <Crop className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShelfTitlePhotos((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="הסר תמונת שער"
                        className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : hasPresetSet ? (
                <p className="rounded-xl bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  ממשיך סט &quot;{presetSetName.trim()}&quot; — ניתן לצלם שדרות בלבד ללא שער מחדש!
                </p>
              ) : null}
            </div>

            {/* Slot 2: Spine shelf photos */}
            <div className="space-y-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--otzar-text)]">
                  2. צילומי שדרות הסט ({shelfSpinePhotos.length}/3)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={processingPhoto || shelfSpinePhotos.length >= 3}
                  onClick={() => handleCaptureCamera("shelf-spine")}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--otzar-accent)] px-2 text-xs font-bold text-white disabled:opacity-45"
                >
                  <CameraIcon className="h-4 w-4" />
                  <span>צלם שדרות</span>
                </button>
                <button
                  type="button"
                  disabled={processingPhoto || shelfSpinePhotos.length >= 3}
                  onClick={() => handlePickGallery("shelf-spine")}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] px-2 text-xs font-semibold text-[var(--otzar-text)] disabled:opacity-45"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>מהגלריה</span>
                </button>
              </div>
              {shelfSpinePhotos.length > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {shelfSpinePhotos.map((sp, idx) => (
                    <div key={idx} className="relative overflow-hidden rounded-xl border border-[var(--otzar-border-muted)] bg-slate-950">
                      <img src={sp.previewUrl} alt={`שדרות ${idx + 1}`} className="h-24 w-full object-cover transition-transform duration-200" style={{ transform: sp.rotation ? `rotate(${sp.rotation}deg)` : undefined }} />
                      <button
                        type="button"
                        onClick={() =>
                          setShelfSpinePhotos((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, rotation: ((item.rotation || 0) + 90) % 360 } : item
                            )
                          )
                        }
                        aria-label="סובב 90°"
                        title="סובב 90°"
                        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/80 text-white hover:bg-slate-800"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openCropForSlot("shelf-spine", idx)}
                        aria-label="חתוך שדרות"
                        title="חתוך שדרות"
                        className="absolute right-8 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-slate-950"
                      >
                        <Crop className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShelfSpinePhotos((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="הסר תמונת שדרות"
                        className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-[var(--otzar-text-muted)]">
                טיפ: אם בצילום מופיעים ספרים מסטים סמוכים, לחץ על סמל החיתוך הכתום שעל התמונה כדי להשאיר רק את הסט הרצוי.
              </p>
            </div>
          </section>
        ) : (
        <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={processingPhoto || photos.length >= 10}
              onClick={() => handleCaptureCamera("standard")}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-3 font-bold text-white active:scale-[0.98] disabled:opacity-45"
            >
              <CameraIcon className="h-5 w-5" />
              <span>{processingPhoto ? "מעבד..." : "צלם עכשיו"}</span>
            </button>

            <button
              type="button"
              disabled={processingPhoto || photos.length >= 10}
              onClick={() => handlePickGallery("standard")}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] px-3 font-semibold text-[var(--otzar-text)] active:scale-[0.98] disabled:opacity-45"
            >
              <ImagePlus className="h-5 w-5" />
              <span>מהגלריה</span>
            </button>
          </div>

          
          {photos.length > 1 && (
            <div className="rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface-alt)] p-2.5 space-y-1.5 text-xs">
              <span className="font-bold text-[var(--otzar-text)]">איך להתייחס ל-{photos.length} התמונות שנבחרו?</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMultiPhotoMode("same_book")}
                  className={"min-h-[38px] rounded-lg px-2 font-semibold transition-colors " + (multiPhotoMode === "same_book"
                    ? "bg-[var(--otzar-accent)] text-white"
                    : "bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] border border-[var(--otzar-border-muted)]")}
                >
                  כל התמונות לאותו ספר
                </button>
                <button
                  type="button"
                  onClick={() => setMultiPhotoMode("separate_volumes")}
                  className={"min-h-[38px] rounded-lg px-2 font-semibold transition-colors " + (multiPhotoMode === "separate_volumes"
                    ? "bg-[var(--otzar-accent)] text-white"
                    : "bg-[var(--otzar-bg)] text-[var(--otzar-text-muted)] border border-[var(--otzar-border-muted)]")}
                >
                  כל תמונה כרך נפרד בסט
                </button>
              </div>
            </div>
          )}

          {photos.length === 0 ? (
            <div className="flex min-h-[150px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] p-5 text-center text-xs text-[var(--otzar-text-muted)]">
              <CameraIcon className="h-8 w-8 opacity-40" />
              <p className="mt-2 font-semibold text-[var(--otzar-text)]">עדיין לא צורפו תמונות (עד 4 תמונות)</p>
              <p className="mt-0.5">תמונה ראשונה תשמש כתמונת השדרה הראשית; תמונות נוספות יעזרו ל-AI בדיוק</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {photos.map((p, idx) => (
                <div
                  key={idx}
                  className="relative overflow-hidden rounded-2xl border border-[var(--otzar-border-muted)] bg-slate-950"
                >
                  <img
                    src={p.previewUrl}
                    alt={`תמונה ${idx + 1}`}
                    className="h-36 w-full object-cover transition-transform duration-200"
                    style={{ transform: p.rotation ? `rotate(${p.rotation}deg)` : undefined }}
                  />
                  <div className="flex items-center justify-between bg-[var(--otzar-bg)] px-2 py-1 text-[11px] tabular-nums">
                    <span className={idx === 0 ? "font-bold text-[var(--otzar-accent)]" : "text-[var(--otzar-text-muted)]"}>
                      {idx === 0 ? "ראשית" : `נוספת ${idx}`} · {Math.round(p.byteSize / 1024)}KB
                    </span>
                    <div className="flex items-center">
                      <button
                        type="button"
                        onClick={() =>
                          setPhotos((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, rotation: ((item.rotation || 0) + 90) % 360 } : item
                            )
                          )
                        }
                        aria-label="סובב 90°"
                        title="סובב 90° ליישור"
                        className="flex h-9 w-9 items-center justify-center text-[var(--otzar-text)]"
                      >
                        <RotateCw className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openCropForSlot("standard", idx)}
                        aria-label="חתוך תמונה"
                        title="חתוך תמונה"
                        className="flex h-9 w-9 items-center justify-center text-amber-600 dark:text-amber-400"
                      >
                        <Crop className="h-4 w-4" />
                      </button>
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPhotos((prev) => {
                              const copy = [...prev];
                              const [chosen] = copy.splice(idx, 1);
                              return [chosen, ...copy];
                            })
                          }
                          aria-label="הגדר כראשית"
                          className="flex h-9 w-9 items-center justify-center text-[var(--otzar-accent)]"
                        >
                          <Star className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="הסר תמונה"
                        className="flex h-9 w-9 items-center justify-center text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        )}

        {/* Background upload status strip (persists across tabs) */}
        <RelayUploadStatusStrip onKickQueue={onKickRelayQueue} />

        {/* Send & History (Locked shelf injected automatically) */}
        <section className="space-y-3 rounded-2xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-3.5">
          <CopiesCountSelector
            value={copiesCount}
            onChange={setCopiesCount}
            isShelfSet={captureMode === "shelf-set"}
            disabled={false}
          />

          <button
            type="button"
            disabled={
              sending ||
              relayQueueSummary.isAtCapacity ||
              (captureMode === "shelf-set" ? !canSendShelfSet : photos.length === 0)
            }
            onClick={handleSend}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--otzar-accent)] px-4 font-bold text-white shadow-sm active:scale-[0.98] disabled:opacity-45"
          >
            <Send className="h-5 w-5" />
            <span>
              {sending
                ? "שומר בתור מקומי..."
                : relayQueueSummary.isAtCapacity
                ? "התור מלא כרגע — המתן רגע"
                : captureMode === "shelf-set"
                ? !canSendShelfSet
                  ? hasPresetSet
                    ? "צלם תמונות שדרות להמשך הסט"
                    : "צלם שער (או בחר סט קיים + שדרות)"
                  : shelfTitlePhotos.length === 0
                  ? `שלח המשך סט (${shelfSpinePhotos.length} שדרות)`
                  : `שלח סט מהמדף (${shelfTitlePhotos.length} שער/פרטים + ${shelfSpinePhotos.length} שדרות)`
                : photos.length === 0
                ? "צלם או בחר תמונה לשליחה"
                : `שלח ${photos.length} תמונות לקטלוג AI במחשב`}
            </span>
          </button>

          {history.length > 0 && (
            <div className="pt-2">
              <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--otzar-text-muted)]">
                <span>משלוחים אחרונים מהמכשיר</span>
                <button
                  type="button"
                  onClick={() => {
                    clearRelayHistoryItems();
                  }}
                  className="text-[var(--otzar-accent)]"
                >
                  נקה היסטוריה
                </button>
              </div>
              <ul className="divide-y divide-[var(--otzar-border-muted)] rounded-xl border border-[var(--otzar-border-muted)] text-xs">
                {history.slice(0, 6).map((item) => (
                  <li key={item.relayId} className="flex items-center justify-between px-3 py-2">
                    <span className="text-[var(--otzar-text)] tabular-nums">
                      {new Date(item.createdAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}
                      {item.presetSetName ? ` · ${item.presetSetName}` : ""}
                      {item.cabinetCode ? ` · ארון ${item.cabinetCode}` : ""}
                      {item.shelfNumber ? ` מדף ${item.shelfNumber}` : ""}
                      {` · ${item.photoCount} תמונות`}
                      {item.copiesCount && item.copiesCount > 1 ? ` · ×${item.copiesCount} עותקים` : ""}
                    </span>
                    <span
                      className={
                        item.status === "picked_up"
                          ? "font-bold text-emerald-600 dark:text-emerald-400"
                          : "font-semibold text-amber-600 dark:text-amber-400"
                      }
                    >
                      {item.status === "picked_up" ? "נקלט במחשב ✓" : "ממתין במחשב"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
      </>
      )}

      <ImageCropModal
        open={Boolean(cropTarget)}
        imageSrc={cropTarget?.src || ""}
        title={cropTarget?.slot === "shelf-spine" ? "חיתוך צילום שדרות" : "חיתוך תמונה"}
        subtitle="גרור את הפינות כדי להשאיר רק את הספרים הרצויים לפני השליחה"
        maxOutputDim={cropTarget?.slot === "shelf-spine" ? 3200 : 2400}
        jpegQuality={0.94}
        busy={processingPhoto}
        onClose={() => setCropTarget(null)}
        onConfirm={async (res) => {
          await handleConfirmCrop(res.dataUrl);
        }}
      />
    </div>
  );
};
