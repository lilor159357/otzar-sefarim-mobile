export type RelayQualityProfile = "auto_smart" | "ultra_sharp" | "economy";

export interface RelayQualityOptionMeta {
  id: RelayQualityProfile;
  label: string;
  shortDesc: string;
  detailDesc: string;
}

export const RELAY_QUALITY_STORAGE_KEY = "otzar_mobile_relay_quality_profile";

export const RELAY_QUALITY_OPTIONS: RelayQualityOptionMeta[] = [
  {
    id: "auto_smart",
    label: "חכם אוטומטי",
    shortDesc: "שדרות עד 3000px · שערים 2000px",
    detailDesc: "חדות גבוהה במיוחד לשדרות מדף, ומאוזנת לשערים (מומלץ)",
  },
  {
    id: "ultra_sharp",
    label: "אולטרה-חד",
    shortDesc: "שדרות 3200px · שערים 2400px",
    detailDesc: "פירוט מקסימלי לאותיות זעירות וגופני רש״י (שליחה גדולה יותר)",
  },
  {
    id: "economy",
    label: "חסכוני",
    shortDesc: "מהיר לסלולר איטי (ללא פיצול)",
    detailDesc: "עד ~525KB לתמונה — אידיאלי לקליטה חלשה",
  },
];

export function isValidRelayQualityProfile(val: unknown): val is RelayQualityProfile {
  return val === "auto_smart" || val === "ultra_sharp" || val === "economy";
}

export function loadRelayQualityProfile(): RelayQualityProfile {
  try {
    const raw = window.localStorage.getItem(RELAY_QUALITY_STORAGE_KEY);
    if (isValidRelayQualityProfile(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "auto_smart";
}

export function saveRelayQualityProfile(profile: RelayQualityProfile): void {
  try {
    window.localStorage.setItem(RELAY_QUALITY_STORAGE_KEY, profile);
  } catch {
    // ignore storage errors
  }
}
