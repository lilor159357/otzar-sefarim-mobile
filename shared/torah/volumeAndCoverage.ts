export type CoverageUnit = "siman" | "daf" | "perek" | "amud" | "any";

export interface VolumeNotationRule {
  symbol: string;
  rank: number;
  label?: string;
}

export interface ParsedCoverageSegment {
  unit: CoverageUnit;
  start: number;
  end: number;
  raw: string;
}

export interface CoverageQueryTarget {
  unit: CoverageUnit;
  value: number;
  displayToken: string;
  explicit: boolean;
  tokenStartIdx: number;
  tokenCount: number;
}

export interface CoverageMatchResult {
  matched: boolean;
  explicit: boolean;
  unit: CoverageUnit;
  value: number;
  hint: string;
}

const GEMATRIYA_MAP: Record<string, number> = {
  א: 1, ב: 2, ג: 3, ד: 4, ה: 5, ו: 6, ז: 7, ח: 8, ט: 9,
  י: 10, כ: 20, ך: 20, ל: 30, מ: 40, ם: 40, נ: 50, ן: 50,
  ס: 60, ע: 70, פ: 80, ף: 80, צ: 90, ץ: 90, ק: 100, ר: 200, ש: 300, ת: 400,
};

export function hebrewGematriya(str: string): number {
  if (!str) return 0;
  const clean = str.replace(/["'״׳\s]/g, "").trim();
  if (!clean) return 0;
  let sum = 0;
  for (const ch of clean) {
    if (GEMATRIYA_MAP[ch]) {
      sum += GEMATRIYA_MAP[ch];
    } else {
      return 0;
    }
  }
  return sum;
}

export function numberToHebrewGematriya(num: number): string {
  if (!Number.isFinite(num) || num <= 0 || num > 999) return String(num);
  const hundreds = ["", "ק", "ר", "ש", "ת", "תק", "תר", "תש", "תת", "תתק"];
  const tens = ["", "י", "כ", "ל", "מ", "נ", "ס", "ע", "פ", "צ"];
  const ones = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"];
  const h = Math.floor(num / 100);
  const rem = num % 100;
  if (rem === 15) return hundreds[h] + "טו";
  if (rem === 16) return hundreds[h] + "טז";
  const t = Math.floor(rem / 10);
  const o = rem % 10;
  return hundreds[h] + tens[t] + ones[o];
}

export function formatHebrewGlobalNumber(num: number | null | undefined): string {
  if (num == null) return "";
  const n = Math.round(Number(num));
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n > 999) return String(n);
  const letters = numberToHebrewGematriya(n);
  if (!letters) return String(n);
  if (letters.length === 1) return `${letters}׳`;
  return `${letters.slice(0, -1)}״${letters.slice(-1)}`;
}

function normalizeFinalHebrewLetters(letters: string): string {
  return letters
    .replace(/ך/g, "כ")
    .replace(/ם/g, "מ")
    .replace(/ן/g, "נ")
    .replace(/ף/g, "פ")
    .replace(/ץ/g, "צ");
}

export interface GlobalNumberRange {
  start: number;
  end: number | null;
}

const MAX_GLOBAL_NUMBER_RANGE_SPAN = 25;

function parseSingleGlobalNumberToken(rawToken: string): number | null {
  let s = String(rawToken || "").trim();
  if (!s) return null;
  s = s.replace(/^(?:כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim();
  if (!s || /\s/.test(s)) return null;
  if (/^\d{1,4}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 && n <= 999 ? Math.round(n) : null;
  }
  const letters = normalizeFinalHebrewLetters(s.replace(/["'״׳]/g, ""));
  if (!/^[א-ת]{1,4}$/.test(letters)) return null;
  const val = hebrewGematriya(letters);
  if (val <= 0 || val > 999) return null;
  const canonical = numberToHebrewGematriya(val);
  if (letters === canonical) return val;
  const rem = val % 100;
  if (rem === 15 && canonical.endsWith("טו") && letters === canonical.slice(0, -2) + "יה") return val;
  if (rem === 16 && canonical.endsWith("טז") && letters === canonical.slice(0, -2) + "יו") return val;
  return null;
}

export function normalizeGlobalNumberRange(
  startRaw: unknown,
  endRaw?: unknown
): GlobalNumberRange | null {
  if (startRaw == null || startRaw === "") return null;
  if (typeof startRaw === "string" && (endRaw == null || endRaw === "")) {
    const parsed = parseGlobalNumberRangeInput(startRaw);
    if (parsed) return parsed;
  }
  const startNum = typeof startRaw === "number" ? Math.round(startRaw) : parseSingleGlobalNumberToken(String(startRaw));
  if (startNum == null || !Number.isFinite(startNum) || startNum <= 0 || startNum > 999) {
    return null;
  }
  if (endRaw == null || endRaw === "") {
    return { start: startNum, end: null };
  }
  const endNum = typeof endRaw === "number" ? Math.round(endRaw) : parseSingleGlobalNumberToken(String(endRaw));
  if (endNum == null || !Number.isFinite(endNum) || endNum <= 0 || endNum > 999) {
    return { start: startNum, end: null };
  }
  if (endNum === startNum) {
    return { start: startNum, end: null };
  }
  const start = Math.min(startNum, endNum);
  const end = Math.max(startNum, endNum);
  if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) {
    return { start, end: null };
  }
  return { start, end };
}

export function formatHebrewGlobalRange(
  start: number | null | undefined,
  end?: number | null | undefined
): string {
  const startStr = formatHebrewGlobalNumber(start);
  if (!startStr) return "";
  if (end == null) return startStr;
  const sNum = Math.round(Number(start));
  const eNum = Math.round(Number(end));
  if (!Number.isFinite(eNum) || eNum <= sNum || eNum - sNum > MAX_GLOBAL_NUMBER_RANGE_SPAN) {
    return startStr;
  }
  const endStr = formatHebrewGlobalNumber(eNum);
  return endStr ? `${startStr}–${endStr}` : startStr;
}

/**
 * Parses a single global number or contiguous range (e.g. "ג", "4", "ד-ה", "ד׳–ה׳", "4-5", "ד, ה", "א, ב, ג").
 * Reversed dash ranges (e.g. "ה-ד") are normalized to start..end.
 * Non-contiguous comma lists (e.g. "א, ג") return null so gaps are never falsely marked as covered.
 */
export function parseGlobalNumberRangeInput(
  raw: string | number | null | undefined
): GlobalNumberRange | null {
  if (raw == null) return null;
  if (typeof raw === "number") {
    const n = Math.round(raw);
    return Number.isFinite(n) && n > 0 && n <= 999 ? { start: n, end: null } : null;
  }
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^(?:כרכים|חלקים|כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim();
  if (!s) return null;

  const isDigitToken = (tok: string) => /^\d+$/.test(tok.replace(/^(?:כרך|חלק|מספר|מס[׳']?)\s+/i, "").replace(/^#+/, "").trim());

  if (/[-–—]/.test(s)) {
    const parts = s.split(/\s*[-–—]+\s*/).filter(Boolean);
    if (parts.length !== 2) return null;
    if (isDigitToken(parts[0]) !== isDigitToken(parts[1])) return null;
    const a = parseSingleGlobalNumberToken(parts[0]);
    const b = parseSingleGlobalNumberToken(parts[1]);
    if (a == null || b == null) return null;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) return null;
    return { start, end: end > start ? end : null };
  }

  if (/[,،]/.test(s)) {
    const parts = s.split(/\s*[,،]+\s*/).filter(Boolean);
    if (parts.length < 2) return null;
    const nums: number[] = [];
    for (const p of parts) {
      const n = parseSingleGlobalNumberToken(p);
      if (n == null) return null;
      nums.push(n);
    }
    const uniqueSorted = Array.from(new Set(nums)).sort((x, y) => x - y);
    if (uniqueSorted.length === 1) {
      return { start: uniqueSorted[0], end: null };
    }
    for (let i = 1; i < uniqueSorted.length; i++) {
      if (uniqueSorted[i] !== uniqueSorted[i - 1] + 1) {
        return null;
      }
    }
    const start = uniqueSorted[0];
    const end = uniqueSorted[uniqueSorted.length - 1];
    if (end - start > MAX_GLOBAL_NUMBER_RANGE_SPAN) return null;
    return { start, end };
  }

  const single = parseSingleGlobalNumberToken(s);
  return single != null ? { start: single, end: null } : null;
}

export function parseGlobalNumberInput(raw: string | number | null | undefined): number | null {
  return parseGlobalNumberRangeInput(raw)?.start ?? null;
}

export function parseVolumeNotationRules(raw: unknown): VolumeNotationRule[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string" && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) list = p;
    } catch {
      return [];
    }
  }
  const out: VolumeNotationRule[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const symbol = String(rec.symbol || "").trim();
    const rank = Number(rec.rank);
    const label = rec.label ? String(rec.label).trim() : undefined;
    if (symbol && Number.isFinite(rank)) {
      out.push({ symbol, rank, ...(label ? { label } : {}) });
    }
  }
  out.sort((a, b) => b.symbol.length - a.symbol.length);
  return out;
}

const ROMAN_MAP: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

function collapseDashesWithSpaces(input: string): string {
  if (!/[-–—]/.test(input)) return input;
  const parts = input.split(/[-–—]+/);
  return parts
    .map((part, idx) => {
      let p = part;
      if (idx > 0) p = p.trimStart();
      if (idx < parts.length - 1) p = p.trimEnd();
      return p;
    })
    .join("-");
}

export function parseRomanNumeral(raw: string): number {
  let s = raw.trim().toUpperCase();
  while (s.length > 0 && (s.endsWith(".") || s.endsWith(")") || s.endsWith("]"))) {
    s = s.slice(0, -1);
  }
  if (!/^[IVXLC]{1,7}$/.test(s)) return 0;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = ROMAN_MAP[s[i]] || 0;
    const next = ROMAN_MAP[s[i + 1]] || 0;
    if (!cur) return 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total <= 100 ? total : 0;
}

export const HEBREW_ORDINAL_WORDS: Record<string, number> = {
  ראשון: 1,
  ראשונה: 1,
  הראשון: 1,
  הראשונה: 1,
  שני: 2,
  שניה: 2,
  שנייה: 2,
  השני: 2,
  השניה: 2,
  השנייה: 2,
  שלישי: 3,
  שלישית: 3,
  השלישי: 3,
  השלישית: 3,
  רביעי: 4,
  רביעית: 4,
  הרביעי: 4,
  הרביעית: 4,
  חמישי: 5,
  חמשי: 5,
  חמישית: 5,
  חמשית: 5,
  החמישי: 5,
  החמשי: 5,
  החמישית: 5,
  החמשית: 5,
  שישי: 6,
  ששי: 6,
  שישית: 6,
  ששית: 6,
  השישי: 6,
  הששי: 6,
  השישית: 6,
  הששית: 6,
  שביעי: 7,
  שביעית: 7,
  השביעי: 7,
  השביעית: 7,
  שמיני: 8,
  שמינית: 8,
  השמיני: 8,
  השמינית: 8,
  תשיעי: 9,
  תשיעית: 9,
  התשיעי: 9,
  התשיעית: 9,
  עשירי: 10,
  עשירית: 10,
  העשירי: 10,
  העשירית: 10,
};

const HEBREW_ORDINAL_WORDS_BY_VALUE = new Map<number, string[]>();
for (const [word, num] of Object.entries(HEBREW_ORDINAL_WORDS)) {
  const list = HEBREW_ORDINAL_WORDS_BY_VALUE.get(num) || [];
  list.push(word);
  HEBREW_ORDINAL_WORDS_BY_VALUE.set(num, list);
}

export function getHebrewOrdinalWordsForNumber(num: number): string[] {
  return HEBREW_ORDINAL_WORDS_BY_VALUE.get(num) || [];
}

export function parseHebrewOrdinalWord(raw: unknown): number | null {
  if (raw == null) return null;
  const token = String(raw)
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳()[\]]/g, "")
    .trim();
  if (!token || /\s/.test(token)) return null;
  return HEBREW_ORDINAL_WORDS[token] ?? null;
}

const VOLUME_UNIT_PREFIX_RE =
  /^(?:כרך|חלק|ספר|שער|פרק|מחברת|מהדורה|כ['"״׳]|ח['"״׳])\s+/i;

const TORAH_CANONICAL_ENTRIES: Array<[string, number, boolean?]> = [
  // Combined multi-Seder volumes (exact match, checked BEFORE single Masechet like "טהרות")
  ["זרעים מועד", 11000, true],
  ["נשים נזיקין", 14500, true],
  ["קדשים טהרות", 19000, true],
  ["קודשים טהרות", 19000, true],

  // 63 Masechtot (Mishnah / Shas) - checked BEFORE generic Seder names
  // Seder Zeraim (10000 - 11999)
  ["ברכות", 10010],
  ["פאה", 10020],
  ["דמאי", 10030],
  ["כלאים", 10040],
  ["כלאיים", 10040],
  ["שביעית", 10050],
  ["תרומות", 10060],
  ["מעשר שני", 10080],
  ["מעשרות", 10070],
  ["חלה", 10090],
  ["ערלה", 10100],
  ["בכורים", 10110],
  ["ביכורים", 10110],

  // Seder Moed (12000 - 13999)
  ["שבת", 12010],
  ["עירובין", 12020],
  ["ערובין", 12020],
  ["פסחים", 12030],
  ["שקלים", 12040],
  ["יומא", 12050],
  ["סוכה", 12060],
  ["ביצה", 12070],
  ["ראש השנה", 12080],
  ["תענית", 12090],
  ["מגילה", 12100],
  ["מועד קטן", 12110],
  ["חגיגה", 12120],

  // Seder Nashim (14000 - 15999)
  ["יבמות", 14010],
  ["כתובות", 14020],
  ["נדרים", 14030],
  ["נזיר", 14040],
  ["סוטה", 14050],
  ["גיטין", 14060],
  ["קידושין", 14070],

  // Seder Nezikin (16000 - 17999)
  ["בבא קמא", 16010],
  ["בבא מציעא", 16020],
  ["בבא בתרא", 16030],
  ["סנהדרין", 16040],
  ["מכות", 16050],
  ["שבועות", 16060],
  ["עדיות", 16070],
  ["עדויות", 16070],
  ["עבודה זרה", 16080],
  ["פרקי אבות", 16090],
  ["אבות", 16090],
  ["הוריות", 16100],

  // Seder Kodashim (18000 - 19999)
  ["זבחים", 18010],
  ["מנחות", 18020],
  ["חולין", 18030],
  ["בכורות", 18040],
  ["ערכין", 18050],
  ["תמורה", 18060],
  ["כריתות", 18070],
  ["מעילה", 18080],
  ["תמיד", 18090],
  ["מידות", 18100],
  ["מדות", 18100],
  ["קינים", 18110],
  ["קנים", 18110],

  // Seder Taharot (20000 - 21999)
  ["כלים", 20010],
  ["אהלות", 20020],
  ["אוהלות", 20020],
  ["נגעים", 20030],
  ["פרה", 20040],
  ["טהרות", 20050],
  ["מקוואות", 20060],
  ["מקואות", 20060],
  ["נידה", 20070],
  ["נדה", 20070],
  ["מכשירין", 20080],
  ["זבים", 20090],
  ["טבול יום", 20100],
  ["ידיים", 20110],
  ["ידים", 20110],
  ["עוקצין", 20120],
  ["עוקצים", 20120],

  // Generic Sedarim (only matched if no specific Masechet above matched)
  ["סדר זרעים", 10000],
  ["סדר מועד", 12000],
  ["סדר נשים", 14000],
  ["סדר נזיקין", 16000],
  ["סדר קדשים", 18000],
  ["סדר קודשים", 18000],
  ["סדר טהרות", 20000],

  // Tur / Shulchan Aruch (30000 - 30999)
  ["אורח חיים", 30010],
  ["אוח", 30010],
  ["יורה דעה", 30020],
  ["יוד", 30020],
  ["אבן העזר", 30030],
  ["אהע", 30030],
  ["חושן משפט", 30040],
  ["חומ", 30040],

  // Rambam Mishneh Torah (40000 - 41999) - explicit "ספר ..." before bare Tanach/Seder names
  ["ספר המדע", 40010],
  ["ספר מדע", 40010],
  ["המדע", 40010],
  ["מדע", 40010],
  ["ספר אהבה", 40020],
  ["אהבה", 40020],
  ["ספר זמנים", 40030],
  ["זמנים", 40030],
  ["ספר נשים", 40040],
  ["ספר קדושה", 40050],
  ["קדושה", 40050],
  ["ספר הפלאה", 40060],
  ["הפלאה", 40060],
  ["ספר זרעים", 40070],
  ["ספר עבודה", 40080],
  ["עבודה", 40080],
  ["ספר קרבנות", 40090],
  ["קרבנות", 40090],
  ["ספר טהרה", 40100],
  ["טהרה", 40100],
  ["ספר נזיקין", 40110],
  ["ספר קניין", 40120],
  ["ספר קנין", 40120],
  ["קניין", 40120],
  ["קנין", 40120],
  ["ספר משפטים", 40130],
  ["ספר שופטים", 40140],

  // Bare Seder names (exact-match only so thematic titles like "הלכות מועד" or Rambam "ספר נשים" never collide)
  ["זרעים", 10000, true],
  ["מועד", 12000, true],
  ["נשים", 14000, true],
  ["נזיקין", 16000, true],
  ["קדשים", 18000, true],
  ["קודשים", 18000, true],

  // Chumashim & Parshiot (1000 - 1500)
  ["פרשת בראשית", 1001],
  ["פרשת נח", 1002],
  ["לך לך", 1003],
  ["וירא", 1004],
  ["חיי שרה", 1005],
  ["פרשת תולדות", 1006],
  ["ויצא", 1007],
  ["וישלח", 1008],
  ["וישב", 1009],
  ["מקץ", 1010],
  ["ויגש", 1011],
  ["ויחי", 1012],
  ["בראשית", 1000],

  ["פרשת שמות", 1101],
  ["וארא", 1102],
  ["פרשת בא", 1103],
  ["בשלח", 1104],
  ["יתרו", 1105],
  ["פרשת משפטים", 1106],
  ["פרשת תרומה", 1107],
  ["תצוה", 1108],
  ["תצווה", 1108],
  ["כי תשא", 1109],
  ["ויקהל", 1110],
  ["פקודי", 1111],
  ["שמות", 1100],

  ["פרשת ויקרא", 1201],
  ["פרשת צו", 1202],
  ["שמיני", 1203],
  ["תזריע", 1204],
  ["מצורע", 1205],
  ["אחרי מות", 1206],
  ["קדושים", 1207],
  ["אמור", 1208],
  ["בהר", 1209],
  ["בחוקותי", 1210],
  ["בחקתי", 1210],
  ["ויקרא", 1200],

  ["פרשת במדבר", 1301],
  ["נשא", 1302],
  ["בהעלותך", 1303],
  ["בהעלתך", 1303],
  ["שלח לך", 1304],
  ["פרשת שלח", 1304],
  ["קורח", 1305],
  ["קרח", 1305],
  ["חוקת", 1306],
  ["חקת", 1306],
  ["בלק", 1307],
  ["פינחס", 1308],
  ["פנחס", 1308],
  ["מטות", 1309],
  ["מסעי", 1310],
  ["במדבר", 1300],

  ["פרשת דברים", 1401],
  ["ואתחנן", 1402],
  ["עקב", 1403],
  ["ראה", 1404],
  ["פרשת שופטים", 1405],
  ["כי תצא", 1406],
  ["כי תבוא", 1407],
  ["כי תבא", 1407],
  ["ניצבים", 1408],
  ["נצבים", 1408],
  ["וילך", 1409],
  ["האזינו", 1410],
  ["וזאת הברכה", 1411],
  ["דברים", 1400],

  ["משפטים", 40130],

  // Nevi'im (2000 - 2999)
  ["יהושע", 2010],
  ["שופטים", 2020],
  ["שמואל ב", 2040],
  ["שמואל א", 2030],
  ["שמואל", 2030],
  ["מלכים ב", 2060],
  ["מלכים א", 2050],
  ["מלכים", 2050],
  ["ישעיהו", 2070],
  ["ישעיה", 2070],
  ["ירמיהו", 2080],
  ["ירמיה", 2080],
  ["יחזקאל", 2090],
  ["תרי עשר", 2100],
  ["הושע", 2110],
  ["יואל", 2120],
  ["עמוס", 2130],
  ["עובדיה", 2140],
  ["יונה", 2150],
  ["מיכה", 2160],
  ["נחום", 2170],
  ["חבקוק", 2180],
  ["צפניה", 2190],
  ["חגי", 2200],
  ["זכריה", 2210],
  ["מלאכי", 2220],

  // Ketuvim (3000 - 3999)
  ["תהילים", 3010],
  ["תהלים", 3010],
  ["משלי", 3020],
  ["איוב", 3030],
  ["חמש מגילות", 3040],
  ["שיר השירים", 3050],
  ["רות", 3060],
  ["איכה", 3070],
  ["קהלת", 3080],
  ["אסתר", 3090],
  ["דניאל", 3100],
  ["עזרא", 3110],
  ["נחמיה", 3120],
  ["דברי הימים ב", 3140],
  ["דברי הימים א", 3130],
  ["דברי הימים", 3130],

  // Back matter / Indices
  ["מפתחות", 95010],
  ["מפתח", 95010],
  ["השלמה", 95020],
  ["נספחים", 95030],
];

export const HEBREW_COLLATOR = new Intl.Collator("he");
export const HEBREW_NUMERIC_COLLATOR = new Intl.Collator("he", { numeric: true });

export function compareHebrewStrings(a: string, b: string): number {
  if (a === b) return 0;
  return HEBREW_COLLATOR.compare(a, b);
}

export function compareHebrewNumericStrings(a: string, b: string): number {
  if (a === b) return 0;
  return HEBREW_NUMERIC_COLLATOR.compare(a, b);
}

export function escapeRegExpCanon(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeCanonInput(raw: unknown): string {
  return String(raw || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳]/g, "")
    .replace(/[\-_\/\\.,:;!?()\[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TORAH_CANONICAL_PATTERNS: Array<{ rank: number; re: RegExp }> = TORAH_CANONICAL_ENTRIES.map(
  ([term, rank, exactOnly]) => ({
    rank,
    re: exactOnly
      ? new RegExp(`^${escapeRegExpCanon(term)}$`)
      : new RegExp(`(?:^|\\s)${escapeRegExpCanon(term)}(?=$|\\s)`),
  })
);

const MAX_TORAH_RANK_CACHE = 4096;
const subSeriesRankCache = new Map<string, number>();
const naturalVolumeRankCache = new Map<string, number>();
const volumeIndexCache = new Map<string, number | null>();

function setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= MAX_TORAH_RANK_CACHE) {
    cache.clear();
  }
  cache.set(key, value);
  return value;
}

export function torahSubSeriesRank(val: unknown): number {
  if (val == null) return 999999;
  const rawStr = String(val);
  if (!rawStr) return 999999;
  const rawCached = subSeriesRankCache.get(rawStr);
  if (rawCached !== undefined) return rawCached;
  const norm = normalizeCanonInput(rawStr);
  if (!norm) return setBoundedCache(subSeriesRankCache, rawStr, 999999);
  for (let i = 0; i < TORAH_CANONICAL_PATTERNS.length; i++) {
    const entry = TORAH_CANONICAL_PATTERNS[i];
    if (entry.re.test(norm)) {
      return setBoundedCache(subSeriesRankCache, rawStr, entry.rank);
    }
  }
  return setBoundedCache(subSeriesRankCache, rawStr, 999999);
}

export function torahNaturalVolumeRank(val: unknown, customRules?: VolumeNotationRule[]): number {
  if (!val) return 999999;
  const s = String(val).trim();
  if (!s) return 999999;
  const useCache = !customRules || customRules.length === 0;
  if (useCache) {
    const cached = naturalVolumeRankCache.get(s);
    if (cached !== undefined) return cached;
  }
  const rank = computeTorahNaturalVolumeRank(s, customRules);
  return useCache ? setBoundedCache(naturalVolumeRankCache, s, rank) : rank;
}

function computeTorahNaturalVolumeRank(s: string, customRules?: VolumeNotationRule[]): number {
  const prefixMatch = s.match(/^(חלק|כרך|ספר|מסכת|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i);
  const hadVolumeUnitPrefix = Boolean(
    prefixMatch && /^(?:חלק|כרך|ספר|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i.test(prefixMatch[0])
  );
  const stripped = prefixMatch ? s.slice(prefixMatch[0].length).trim() : s.trim();

  // 1. Custom user-defined notation rules take highest priority
  if (customRules && customRules.length > 0) {
    const lowerFull = s.toLowerCase();
    const lowerStripped = stripped.toLowerCase();
    for (const rule of customRules) {
      const sym = rule.symbol.trim().toLowerCase();
      if (!sym) continue;
      if (lowerFull === sym || lowerStripped === sym) {
        return rule.rank;
      }
    }
    for (const rule of customRules) {
      const sym = rule.symbol.trim().toLowerCase();
      if (!sym) continue;
      if (lowerStripped.includes(sym)) {
        return rule.rank;
      }
    }
  }

  // 2. Repeated symbolic markers (*, **, •, ••, ★, ●, etc.)
  const symbolRunMatch = stripped.match(/(\*+|•+|★+|✦+|●+|◆+|▪+|◊+)/);
  if (symbolRunMatch) {
    return symbolRunMatch[1].length;
  }

  // 3. Combined Hebrew letter + number (e.g., א-1, ב-2, א/1) -> fractional sub-rank
  const hebNumMatch = stripped.match(/^([א-ת]{1,2})['"״׳]?[\s\-–—/]+(\d+)$/);
  if (hebNumMatch) {
    const g = hebrewGematriya(hebNumMatch[1]);
    const n = Number.parseInt(hebNumMatch[2], 10);
    if (g > 0 && Number.isFinite(n)) {
      return g + Math.min(999, n) / 1000;
    }
  }

  // 4. Roman numerals (standalone or after prefix)
  const firstToken = stripped.split(/[\s\-–—]+/)[0] || "";
  const romanVal = parseRomanNumeral(firstToken) || parseRomanNumeral(stripped);
  if (romanVal > 0) {
    return romanVal;
  }

  // 4b. Hebrew ordinal words (ראשון..עשירי / ראשונה..עשירית)
  // Takes precedence over canonical Torah names when an explicit volume unit prefix is present (e.g. "חלק שמיני" -> 8),
  // while preserving bare canonical names such as Parashat Shemini ("שמיני").
  const ordinalVal = parseHebrewOrdinalWord(stripped);
  if (ordinalVal != null && (hadVolumeUnitPrefix || torahSubSeriesRank(stripped) === 999999)) {
    return ordinalVal;
  }

  // 5. Canonical Torah / Shas / Tanach / Shulchan Aruch names (check before Gematriya so words like בראשית/שבת are not summed as numbers)
  const canonRank = torahSubSeriesRank(stripped);
  if (canonRank < 999999) {
    // Check if there is also a trailing volume number, Hebrew letter, or ordinal word (e.g., "בראשית / חלק א׳", "בראשית / חלק שני")
    const tailMatch = stripped.match(/(?:חלק|כרך|ספר|שער|פרק|מחברת)\s+([^\s\-–—·/()]+)\s*$/);
    if (tailMatch) {
      const tok = tailMatch[1].replace(/["'״׳]/g, "");
      const subNum = /^\d+$/.test(tok)
        ? Number.parseInt(tok, 10)
        : (parseHebrewOrdinalWord(tok) ?? (/^[א-ת]{1,2}$/.test(tok) ? hebrewGematriya(tok) : 0));
      if (subNum > 0) {
        return 100000 + canonRank + Math.min(999, subNum) / 1000;
      }
    }
    const strippedTrimEnd = stripped.trimEnd();
    let digitStart = strippedTrimEnd.length;
    while (digitStart > 0 && strippedTrimEnd[digitStart - 1] >= "0" && strippedTrimEnd[digitStart - 1] <= "9") {
      digitStart--;
    }
    const digitTailStr = strippedTrimEnd.slice(digitStart);
    if (digitTailStr) {
      const subNum = Number.parseInt(digitTailStr, 10);
      if (subNum > 0) {
        return 100000 + canonRank + Math.min(999, subNum) / 1000;
      }
    }
    return 100000 + canonRank;
  }

  // 6. Arabic digits
  const numMatch = stripped.match(/\d+/);
  if (numMatch) {
    return Number.parseInt(numMatch[0], 10);
  }

  // 7. Hebrew Gematriya token
  const g = hebrewGematriya(firstToken);
  if (g > 0) {
    return g;
  }

  return 999999;
}

export function torahNaturalVolumeSort(
  a: unknown,
  b: unknown,
  customRules?: VolumeNotationRule[]
): number {
  const ra = torahNaturalVolumeRank(a, customRules);
  const rb = torahNaturalVolumeRank(b, customRules);
  if (ra !== rb) return ra - rb;
  return compareHebrewStrings(String(a || ""), String(b || ""));
}

export interface SetSortableBook {
  title?: string;
  volume?: string;
  sub_series?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
  barcode?: string;
}

function normalizePositiveGlobalNumber(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function compareSetBooks(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  // Strict Weak Ordering:
  // Bucket 0: entries with explicit set_global_number > 0 ordered ascending by set_global_number.
  // Bucket 1: entries without set_global_number ordered by canonical sub-series, non-empty sub-series, volume, title, barcode.
  const ga = normalizePositiveGlobalNumber(a.set_global_number);
  const gb = normalizePositiveGlobalNumber(b.set_global_number);

  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null) {
    if (ga !== gb) return ga - gb;
    const ea = normalizePositiveGlobalNumber(a.set_global_end) ?? ga;
    const eb = normalizePositiveGlobalNumber(b.set_global_end) ?? gb;
    if (ea !== eb) return ea - eb;
  }

  const sa = String(a.sub_series || "").trim();
  const sb = String(b.sub_series || "").trim();
  const ra = sa ? torahSubSeriesRank(sa) : 999999;
  const rb = sb ? torahSubSeriesRank(sb) : 999999;
  if (ra !== rb) return ra - rb;

  if (sa !== sb) {
    if (!sa) return 1;
    if (!sb) return -1;
    const subVolCmp = torahNaturalVolumeRank(sa, customRules) - torahNaturalVolumeRank(sb, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return compareHebrewStrings(sa, sb);
  }

  const volCmp = torahNaturalVolumeSort(a.volume, b.volume, customRules);
  if (volCmp !== 0) return volCmp;

  const titleCmp = compareHebrewStrings(String(a.title || ""), String(b.title || ""));
  if (titleCmp !== 0) return titleCmp;

  return compareHebrewStrings(String(a.barcode || ""), String(b.barcode || ""));
}

export interface CatalogSortableBook extends SetSortableBook {
  set_name?: string;
}

export function compareSetBooksByVolume(
  a: SetSortableBook,
  b: SetSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const ga = normalizePositiveGlobalNumber(a.set_global_number);
  const gb = normalizePositiveGlobalNumber(b.set_global_number);

  // Strict Weak Ordering:
  // 1. Entries with explicit set_global_number > 0 come first, ordered by set_global_number
  if (ga != null && gb == null) return -1;
  if (ga == null && gb != null) return 1;
  if (ga != null && gb != null) {
    if (ga !== gb) return ga - gb;
    const ea = normalizePositiveGlobalNumber(a.set_global_end) ?? ga;
    const eb = normalizePositiveGlobalNumber(b.set_global_end) ?? gb;
    if (ea !== eb) return ea - eb;
  }

  // 2. Natural Torah/numeric volume ranking (חלק א', חלק ב', ..., 1, 2, א-1)
  const va = String(a.volume || "").trim();
  const vb = String(b.volume || "").trim();
  const ra = torahNaturalVolumeRank(va, customRules);
  const rb = torahNaturalVolumeRank(vb, customRules);
  if (ra !== rb) return ra - rb;
  if (va !== vb) {
    const volTextCmp = compareHebrewStrings(va, vb);
    if (volTextCmp !== 0) return volTextCmp;
  }

  // 3. Tie-break deterministically via canonical/sub-series, title, barcode
  return compareSetBooks(a, b, customRules);
}

export function compareCatalogBooksByVolume(
  a: CatalogSortableBook,
  b: CatalogSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = compareHebrewStrings(groupA, groupB);
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooksByVolume(a, b, customRules);
}

export function compareCatalogBooksByVolumeDesc(
  a: CatalogSortableBook,
  b: CatalogSortableBook,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = compareHebrewStrings(groupA, groupB);
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooksByVolume(b, a, customRules);
}

const COMMON_NON_NUMERAL_HEBREW_WORDS = new Set<string>([
  "עד",
  "של",
  "על",
  "עם",
  "שם",
  "רב",
  "נח",
  "יד",
  "לב",
  "כל",
  "רם",
  "קץ",
  "תו",
  "צם",
  "טב",
]);

export function isCanonicalHebrewNumeralLetters(rawLetters: string): boolean {
  const letters = String(rawLetters || "").replace(/["'״׳\s]/g, "").trim();
  if (!letters) return false;
  if (letters.length === 1) {
    return Boolean(GEMATRIYA_MAP[letters]) && !/[ךםןףץ]/.test(letters);
  }
  return /^(?:תתק|תת|תש|תר|תק|ת|ש|ר|ק)?(?:[יכלמנסעפצ][אבגדהוזחט]?|[ךםןףץ]|[אבגדהוזחט]|טו|טז)$/.test(letters);
}

export function parseHebrewOrArabicNumber(
  raw: string,
  options?: { hasNumericContext?: boolean; afterExplicitUnit?: boolean }
): number {
  const cleaned = String(raw || "")
    .replace(/[()\[\],.;:]/g, "")
    .trim();
  if (!cleaned) return 0;
  if (/^\d+$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    return n > 0 && n <= 20000 ? n : 0;
  }
  const hasGereshOrGershayim = /["'״׳]/.test(cleaned);
  const letters = cleaned.replace(/["'״׳\s]/g, "");
  if (!isCanonicalHebrewNumeralLetters(letters)) return 0;
  if (letters.length >= 2) {
    if (COMMON_NON_NUMERAL_HEBREW_WORDS.has(letters) && !hasGereshOrGershayim && !options?.afterExplicitUnit) {
      return 0;
    }
    if (!hasGereshOrGershayim && !options?.hasNumericContext) {
      return 0;
    }
  }
  const g = hebrewGematriya(letters);
  return g > 0 && g <= 2000 ? g : 0;
}

function detectUnitFromText(segment: string, fallback: CoverageUnit = "any"): CoverageUnit {
  const s = segment.trim();
  if (/(סימן|סימנים|סי['׳"״]?)(?=\s|$|[א-ת0-9])/.test(s)) return "siman";
  if (/(דף|דפים|ד['׳])(?=\s|$|[א-ת0-9])/.test(s)) return "daf";
  if (/(פרק|פרקים|פ['׳])(?=\s|$|[א-ת0-9])/.test(s)) return "perek";
  if (/(עמוד|עמודים|עמ['׳])(?=\s|$|[א-ת0-9])/.test(s)) return "amud";
  return fallback;
}

export function parseCoverageRanges(coverageStr: string | undefined | null): ParsedCoverageSegment[] {
  const raw = String(coverageStr || "").trim();
  if (!raw) return [];
  const parts = raw.split(/[,;/|·\u00B7]+/).map((p) => p.trim()).filter(Boolean);
  const out: ParsedCoverageSegment[] = [];
  let lastUnit: CoverageUnit = "any";

  for (const part of parts) {
    const unit = detectUnitFromText(part, lastUnit);
    if (unit !== "any") lastUnit = unit;
    const stripped = part
      .replace(/(סימנים|סימן|סי['׳"״]|דפים|דף|פרקים|פרק|עמודים|עמוד|עמ['׳])/g, " ")
      .replace(/\s+/g, " ")
      .replace(/ עד /g, "-")
      .trim();

    const rangeRegex = /([א-ת"'״׳]{1,6}|\d{1,5})\s*[\-–—]+\s*([א-ת"'״׳]{1,6}|\d{1,5})/g;
    let matchedAnyRange = false;
    let m: RegExpExecArray | null;
    while ((m = rangeRegex.exec(stripped)) !== null) {
      const a = parseHebrewOrArabicNumber(m[1], { hasNumericContext: true, afterExplicitUnit: unit !== "any" });
      const b = parseHebrewOrArabicNumber(m[2], { hasNumericContext: true, afterExplicitUnit: unit !== "any" });
      if (a > 0 && b > 0) {
        out.push({ unit, start: Math.min(a, b), end: Math.max(a, b), raw: part });
        matchedAnyRange = true;
      }
    }
    if (!matchedAnyRange) {
      const tokens = stripped.split(/\s+/).filter(Boolean);
      for (const tok of tokens) {
        const val = parseHebrewOrArabicNumber(tok, {
          hasNumericContext: unit !== "any",
          afterExplicitUnit: unit !== "any",
        });
        if (val > 0) {
          out.push({ unit, start: val, end: val, raw: part });
        }
      }
    }
  }
  return out;
}

export function extractQueryCoverageTargets(rawQuery: string): CoverageQueryTarget[] {
  const q = String(rawQuery || "").trim();
  if (!q) return [];
  const tokens = q
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/[()\[\],]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const targets: CoverageQueryTarget[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i];
    const cleanCur = cur.replace(/["'״׳]/g, "");
    let markerUnit: CoverageUnit | null = null;
    if (/^(סימן|סימנים|סי)$/.test(cleanCur)) markerUnit = "siman";
    else if (/^(דף|דפים)$/.test(cleanCur)) markerUnit = "daf";
    else if (/^(פרק|פרקים)$/.test(cleanCur)) markerUnit = "perek";
    else if (/^(עמוד|עמודים|עמ)$/.test(cleanCur)) markerUnit = "amud";

    if (markerUnit && i + 1 < tokens.length) {
      const val = parseHebrewOrArabicNumber(tokens[i + 1], { hasNumericContext: true, afterExplicitUnit: true });
      if (val > 0) {
        targets.push({
          unit: markerUnit,
          value: val,
          displayToken: formatCoverageDisplayValue(tokens[i + 1], val),
          explicit: true,
          tokenStartIdx: i,
          tokenCount: 2,
        });
        i++;
        continue;
      }
    }

    // Handle attached prefix like ס"ה / 65 / כ"ד when multiple tokens exist
    const numVal = parseHebrewOrArabicNumber(cur, { hasNumericContext: false, afterExplicitUnit: false });
    if (numVal > 0 && (/^\d+$/.test(cur) || cur.length >= 2 || tokens.length > 1)) {
      targets.push({
        unit: "any",
        value: numVal,
        displayToken: formatCoverageDisplayValue(cur, numVal),
        explicit: false,
        tokenStartIdx: i,
        tokenCount: 1,
      });
    }
  }
  return targets;
}

function formatCoverageDisplayValue(rawToken: string, numVal: number): string {
  const trimmed = rawToken.trim();
  if (/^\d+$/.test(trimmed)) {
    return numberToHebrewGematriya(numVal);
  }
  return trimmed;
}

function unitLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימן";
  if (unit === "daf") return "דף";
  if (unit === "perek") return "פרק";
  if (unit === "amud") return "עמוד";
  return "סימן/קטע";
}

export function matchCoverageRange(
  coverageRange: string | undefined | null,
  targets: CoverageQueryTarget[]
): CoverageMatchResult | null {
  const cleanCov = String(coverageRange || "").trim();
  if (!cleanCov || targets.length === 0) return null;
  const segments = parseCoverageRanges(cleanCov);
  if (segments.length === 0) return null;

  let best: CoverageMatchResult | null = null;
  for (const t of targets) {
    for (const seg of segments) {
      const unitMatches = seg.unit === "any" || t.unit === "any" || seg.unit === t.unit;
      if (!unitMatches) continue;
      if (t.value >= seg.start && t.value <= seg.end) {
        const effUnit = t.unit !== "any" ? t.unit : seg.unit;
        const hint = `מכיל ${unitLabelHe(effUnit)} ${t.displayToken} · ${cleanCov}`;
        const candidate: CoverageMatchResult = {
          matched: true,
          explicit: t.explicit,
          unit: effUnit,
          value: t.value,
          hint,
        };
        if (!best || (candidate.explicit && !best.explicit)) {
          best = candidate;
        }
      }
    }
  }
  return best;
}


export function formatHebrewNumeralWithPunctuation(num: number): string {
  const letters = numberToHebrewGematriya(num);
  if (!letters || /^\d+$/.test(letters)) return letters;
  if (letters.length === 1) return letters + "'";
  return letters.slice(0, -1) + '"' + letters.slice(-1);
}

function unitPluralLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימנים";
  if (unit === "daf") return "דפים";
  if (unit === "perek") return "פרקים";
  if (unit === "amud") return "עמודים";
  return "";
}

function unitSingularLabelHe(unit: CoverageUnit): string {
  if (unit === "siman") return "סימן";
  if (unit === "daf") return "דף";
  if (unit === "perek") return "פרק";
  if (unit === "amud") return "עמוד";
  return "";
}

export function inferDominantCoverageUnit(ranges: Array<string | undefined | null>): CoverageUnit {
  const counts: Record<Exclude<CoverageUnit, "any">, number> = {
    siman: 0,
    daf: 0,
    perek: 0,
    amud: 0,
  };
  for (const r of ranges) {
    const clean = String(r || "").trim();
    if (!clean) continue;
    const segs = parseCoverageRanges(clean);
    for (const s of segs) {
      if (s.unit !== "any") counts[s.unit]++;
    }
  }
  let best: CoverageUnit = "any";
  let bestCount = 0;
  for (const u of ["siman", "daf", "perek", "amud"] as const) {
    if (counts[u] > bestCount) {
      bestCount = counts[u];
      best = u;
    }
  }
  return best;
}

export function normalizeCoverageRange(
  raw: string | undefined | null,
  preferredUnit: CoverageUnit = "any"
): string {
  const str = String(raw || "").trim();
  if (!str) return "";
  const segs = parseCoverageRanges(str);
  if (segs.length === 0) {
    // Standardize dashes & Hebrew punctuation to ASCII
    return collapseDashesWithSpaces(
      str
        .replace(/([א-ת])['`׳]/g, "$1'")
        .replace(/([א-ת])["״]/g, '$1"')
    )
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  const formattedSegments = segs.map((seg) => {
    const unit = seg.unit !== "any" ? seg.unit : preferredUnit;
    const startHeb = formatHebrewNumeralWithPunctuation(seg.start);
    const endHeb = formatHebrewNumeralWithPunctuation(seg.end);
    if (seg.start === seg.end) {
      const prefix = unitSingularLabelHe(unit);
      return prefix ? `${prefix} ${startHeb}` : startHeb;
    }
    const prefix = unitPluralLabelHe(unit);
    return prefix ? `${prefix} ${startHeb}-${endHeb}` : `${startHeb}-${endHeb}`;
  });
  return Array.from(new Set(formattedSegments)).join(" · ");
}

function parseVolumeNumberIndexFromText(s: string): number | null {
  const hasPrefix = VOLUME_UNIT_PREFIX_RE.test(s);
  const cleaned = s
    .replace(VOLUME_UNIT_PREFIX_RE, "")
    .replace(/["'״׳]/g, "")
    .trim();
  if (/^\d{1,3}$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    if (n > 0 && n <= 200) return n;
  }
  const roman = parseRomanNumeral(cleaned);
  if (roman > 0 && roman <= 100) return roman;
  // Check Hebrew ordinal words (1..10) BEFORE 1..3-letter Gematriya so "חלק שני" -> 2 instead of 360.
  // Without an explicit unit prefix, never match standalone multi-word titles or canonical entries like "שמיני".
  const ordVal = parseHebrewOrdinalWord(cleaned);
  if (ordVal != null && (hasPrefix || torahSubSeriesRank(cleaned) === 999999)) {
    return ordVal;
  }
  // Only interpret Hebrew letters as a volume number if <= 3 letters AND (hasPrefix or single/2-letter gematria <= 60)
  if (/^[א-ת]{1,3}$/.test(cleaned)) {
    const g = hebrewGematriya(cleaned);
    if (g > 0 && (hasPrefix || g <= 60) && torahSubSeriesRank(cleaned) === 999999) {
      return g;
    }
  }
  // Check explicit trailing volume number after dash e.g. "בראשית / חלק א'" or "מסכת שבת - כרך שני"
  const tail = s.match(/(?:כרך|חלק|ספר|שער|פרק|מחברת)\s+([^\s\-–—·/()]+)\s*$/);
  if (tail) {
    const tok = tail[1].replace(/["'״׳]/g, "");
    if (/^\d+$/.test(tok)) {
      const n = Number.parseInt(tok, 10);
      if (n > 0 && n <= 200) return n;
    }
    const tailOrd = parseHebrewOrdinalWord(tok);
    if (tailOrd != null) return tailOrd;
    if (/^[א-ת]{1,3}$/.test(tok)) {
      const g = hebrewGematriya(tok);
      if (g > 0 && g <= 100) return g;
    }
  }
  return null;
}

export function extractVolumeNumberIndex(
  volume: string | undefined | null,
  setGlobalNumber?: number | null
): number | null {
  const s = String(volume || "").trim();
  if (s) {
    let parsedIdx = volumeIndexCache.get(s);
    if (parsedIdx === undefined) {
      parsedIdx = parseVolumeNumberIndexFromText(s);
      setBoundedCache(volumeIndexCache, s, parsedIdx);
    }
    if (parsedIdx != null) return parsedIdx;
  }
  if (setGlobalNumber != null && Number.isFinite(Number(setGlobalNumber)) && Number(setGlobalNumber) > 0 && Number(setGlobalNumber) <= 200) {
    return Math.round(Number(setGlobalNumber));
  }
  return null;
}

export function buildMissingVolumeLabel(index: number, sampleVolume?: string): string {
  const sample = String(sampleVolume || "").trim();
  if (/^\d+$/.test(sample)) return String(index);
  if (/^חלק\s+/.test(sample)) return `חלק ${formatHebrewNumeralWithPunctuation(index)}`;
  if (/^ספר\s+/.test(sample)) return `ספר ${formatHebrewNumeralWithPunctuation(index)}`;
  return `כרך ${formatHebrewNumeralWithPunctuation(index)}`;
}

export interface MissingVolumeSlot {
  key: string;
  setName: string;
  subSeries: string;
  slotType: "volume" | "global";
  kind?: "missing" | "anomaly";
  index: number;
  gapSize?: number;
  suggestedVolume: string;
  suggestedGlobalNumber: number | null;
  sourceBookBarcode?: string;
  sourceBookTitle?: string;
  anomalyMessage?: string;
  ignored: boolean;
}

export function makeMissingVolumeIgnoreKey(
  setName: string,
  subSeries: string,
  slotType: "volume" | "global",
  index: number
): string {
  return `${setName.trim().toLowerCase()}::${subSeries.trim().toLowerCase()}::${slotType}::${index}`;
}

export function computeMissingSetSlots(
  books: Array<{
    barcode?: string;
    title?: string;
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }>,
  setName: string,
  ignoredKeys?: Set<string>
): MissingVolumeSlot[] {
  const cleanSet = String(setName || "").trim();
  if (!cleanSet || !Array.isArray(books) || books.length === 0) return [];

  const slots: MissingVolumeSlot[] = [];
  const seenKeys = new Set<string>();

  type BookEntry = (typeof books)[number];
  const bySub = new Map<string, BookEntry[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const arr = bySub.get(sub) || [];
    arr.push(b);
    bySub.set(sub, arr);
  }

  // Detect consecutive single-book sub-series across the set (e.g., Chumashim Bereshit..Devarim where volume is חלק א'..ה')
  const namedSubs = Array.from(bySub.entries()).filter(([s]) => s !== "");
  const singleSubCandidates = namedSubs.filter(([, list]) => {
    if (list.length !== 1) return false;
    const b = list[0];
    if (String(b.coverage_range || "").trim()) return false;
    const idx = extractVolumeNumberIndex(b.volume, null);
    return idx != null && idx > 0;
  });
  const distinctSingleSubIndices = new Set(
    singleSubCandidates
      .map(([, list]) => extractVolumeNumberIndex(list[0].volume, null))
      .filter((n): n is number => n != null && n > 0)
  );
  const consecutiveSingleBookSubSeriesNames = new Set<string>();
  const singleSubGlobalCandidates = new Map<number, BookEntry>();
  if (
    namedSubs.length >= 2 &&
    singleSubCandidates.length >= 2 &&
    distinctSingleSubIndices.size === singleSubCandidates.length
  ) {
    for (const [subName, list] of singleSubCandidates) {
      consecutiveSingleBookSubSeriesNames.add(subName);
      const idx = extractVolumeNumberIndex(list[0].volume, null)!;
      if (!singleSubGlobalCandidates.has(idx)) {
        singleSubGlobalCandidates.set(idx, list[0]);
      }
    }
  }

  // Helper to find gaps vs. >20 gap anomalies from sorted index->sourceBook entries
  const emitSequenceGapsAndAnomalies = (
    indexToBook: Map<number, BookEntry>,
    subSeries: string,
    slotType: "volume" | "global",
    sampleVol: string,
    hasGlobalInSet: boolean,
    maxAllowed: number
  ) => {
    const sortedEntries = Array.from(indexToBook.entries())
      .filter(([idx]) => idx > 0 && idx <= maxAllowed)
      .sort((a, b) => a[0] - b[0]);
    if (sortedEntries.length === 0) return;
    const maxIdx = sortedEntries[sortedEntries.length - 1][0];
    if (maxIdx < 2) return;

    let prev = 0;
    for (const [currIdx, srcBook] of sortedEntries) {
      const gap = currIdx - prev - 1;
      const srcBarcode = String(srcBook.barcode || "").trim() || undefined;
      const srcTitle = String(srcBook.title || "").trim() || undefined;
      if (gap > 20) {
        const aKey = makeMissingVolumeIgnoreKey(cleanSet, subSeries, slotType, currIdx);
        if (!seenKeys.has(aKey)) {
          seenKeys.add(aKey);
          slots.push({
            key: aKey,
            setName: cleanSet,
            subSeries,
            slotType,
            kind: "anomaly",
            index: currIdx,
            gapSize: gap,
            suggestedVolume: buildMissingVolumeLabel(currIdx, sampleVol),
            suggestedGlobalNumber: slotType === "global" ? currIdx : null,
            sourceBookBarcode: srcBarcode,
            sourceBookTitle: srcTitle,
            anomalyMessage: `טעות מספור אפשרית בספר ${srcBarcode ? `#${srcBarcode}` : ""}${srcTitle ? ` (${srcTitle})` : ""} — פער של ${gap} כרכים לפני כרך ${currIdx}`,
            ignored: Boolean(ignoredKeys?.has(aKey)),
          });
        }
      } else if (gap > 0) {
        for (let i = prev + 1; i < currIdx; i++) {
          if (slotType === "global") {
            const rootVolKey = makeMissingVolumeIgnoreKey(cleanSet, "", "volume", i);
            if (seenKeys.has(rootVolKey)) continue;
          }
          if (slotType === "volume" && subSeries === "" && globalIndexToBook.has(i)) {
            continue;
          }
          const key = makeMissingVolumeIgnoreKey(cleanSet, subSeries, slotType, i);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          slots.push({
            key,
            setName: cleanSet,
            subSeries,
            slotType,
            kind: "missing",
            index: i,
            suggestedVolume:
              slotType === "global" && bySub.size > 1 ? "" : buildMissingVolumeLabel(i, sampleVol),
            suggestedGlobalNumber:
              slotType === "global" ? i : subSeries === "" && hasGlobalInSet ? i : null,
            sourceBookBarcode: srcBarcode,
            sourceBookTitle: srcTitle,
            ignored: Boolean(ignoredKeys?.has(key)),
          });
        }
      }
      prev = currIdx;
    }
  };

  // Track global numbers across the set (covering both single numbers and start..end ranges)
  const globalIndexToBook = new Map<number, BookEntry>();
  let explicitGlobalCount = 0;
  for (const b of books) {
    const gn = b.set_global_number != null ? Number(b.set_global_number) : 0;
    if (Number.isFinite(gn) && gn > 0) {
      explicitGlobalCount += 1;
      const start = Math.round(gn);
      const rawEnd = b.set_global_end != null ? Number(b.set_global_end) : 0;
      const end =
        Number.isFinite(rawEnd) && rawEnd > start && rawEnd - start <= 25
          ? Math.round(rawEnd)
          : start;
      for (let k = start; k <= end; k++) {
        if (!globalIndexToBook.has(k)) globalIndexToBook.set(k, b);
      }
    }
  }

  // 1. Per sub_series volume sequence gaps (skipping consecutive single-book sub-series)
  for (const [subSeries, list] of bySub.entries()) {
    if (subSeries && consecutiveSingleBookSubSeriesNames.has(subSeries)) {
      continue;
    }
    const volIndexToBook = new Map<number, BookEntry>();
    let sampleVol = "";
    for (const b of list) {
      if (!sampleVol && String(b.volume || "").trim()) sampleVol = String(b.volume || "").trim();
      const volRange = parseGlobalNumberRangeInput(b.volume);
      if (volRange && volRange.end != null && volRange.end > volRange.start) {
        for (let k = volRange.start; k <= volRange.end; k++) {
          if (!volIndexToBook.has(k)) volIndexToBook.set(k, b);
        }
      } else {
        const idx = extractVolumeNumberIndex(b.volume, null);
        if (idx != null && idx > 0) {
          const gnStart = b.set_global_number != null ? Math.round(Number(b.set_global_number)) : 0;
          const gnEnd = b.set_global_end != null ? Math.round(Number(b.set_global_end)) : 0;
          const end =
            !subSeries && gnStart === idx && Number.isFinite(gnEnd) && gnEnd > idx && gnEnd - idx <= 25
              ? gnEnd
              : idx;
          for (let k = idx; k <= end; k++) {
            if (!volIndexToBook.has(k)) volIndexToBook.set(k, b);
          }
        }
      }
    }
    if (volIndexToBook.size === 0) continue;
    emitSequenceGapsAndAnomalies(
      volIndexToBook,
      subSeries,
      "volume",
      sampleVol,
      explicitGlobalCount > 0,
      150
    );
  }

  // 2. Overall set_global_number sequence gaps across the whole set
  // Only run when at least 50% of books in the set actually carry set_global_number (or consecutive single-book sub-series)
  const useGlobalThreshold = explicitGlobalCount >= Math.ceil(books.length * 0.5);
  const useSingleSubGlobal = consecutiveSingleBookSubSeriesNames.size >= 2 && namedSubs.length === consecutiveSingleBookSubSeriesNames.size;

  if (useGlobalThreshold || useSingleSubGlobal) {
    if (useSingleSubGlobal) {
      for (const [idx, b] of singleSubGlobalCandidates.entries()) {
        if (!globalIndexToBook.has(idx)) {
          globalIndexToBook.set(idx, b);
        }
      }
    }
    let sampleGlobalVol = "";
    for (const b of books) {
      if (!sampleGlobalVol && String(b.volume || "").trim()) sampleGlobalVol = String(b.volume || "").trim();
    }
    emitSequenceGapsAndAnomalies(
      globalIndexToBook,
      "",
      "global",
      sampleGlobalVol,
      true,
      200
    );
  }

  return slots;
}

function isSymbolicVolumeMarker(vol: string): boolean {
  return /(\*+|•+|★+|✦+|●+|◆+|▪+|◊+)/.test(vol);
}

function hasExplicitVolumeNumberSuffix(vol: string): boolean {
  if (extractVolumeNumberIndex(vol, null) != null) return true;
  const stripped = vol.replace(/^(חלק|כרך|ספר|מסכת|שער|פרק|מחברת|מהדורה|ח['"״׳]|כ['"״׳])\s*/i, "").trim();
  if (/(?:חלק|כרך|ספר|שער|פרק|מחברת)\s*([א-ת]{1,2}|\d+)['"״׳]?\s*$/.test(stripped)) return true;
  if (/\d$/.test(stripped.trimEnd())) return true;
  return false;
}

const UNIT_KEYWORD_PATTERN = "(?:חלק|כרך|ספר|שער|פרק|מחברת)";
const VOLUME_UNIT_PREFIX_TEST_RE = /^(?:חלק|כרך|ספר|שער|פרק|מחברת|מהדורה|ח["'״׳]|כ["'״׳])\s+/i;
const sepEndReCache = new Map<string, RegExp | null>();
const kwNormEndReCache = new Map<string, RegExp | null>();
const sepBareEndReCache = new Map<string, RegExp | null>();
const ordinalUnitEndReCache = new Map<number, RegExp | null>();
const numeralUnitEndReCache = new Map<number, RegExp | null>();

export function isVolumeAlreadyInTitle(title: string | undefined | null, volume: string | undefined | null): boolean {
  const rawTitle = String(title || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const rawVol = String(volume || "").trim().replace(/["״]/g, '"').replace(/['׳]/g, "'");
  if (!rawTitle || !rawVol) return false;
  const normTitle = normalizeCanonInput(rawTitle);
  const normVol = normalizeCanonInput(rawVol);
  if (!normTitle || !normVol) return false;
  if (normTitle === normVol) return true;

  // Bare ordinal words (without unit prefix) must never match standalone phrases like "בית שני", "ראשון לציון", or "תורה שלמה - שמיני"
  const isBareOrdinalVol = !VOLUME_UNIT_PREFIX_TEST_RE.test(rawVol) && parseHebrewOrdinalWord(normVol) != null;

  if (!isBareOrdinalVol) {
    let sepEndRe = sepEndReCache.get(rawVol);
    if (sepEndRe === undefined) {
      try {
        sepEndRe = new RegExp("(?:[\\-–—·/(]|^|(?:^|\\s)" + UNIT_KEYWORD_PATTERN + "\\s+)\\s*" + escapeRegExpCanon(rawVol) + "\\)?\\s*$");
      } catch {
        sepEndRe = null;
      }
      if (sepEndReCache.size >= 2048) sepEndReCache.clear();
      sepEndReCache.set(rawVol, sepEndRe);
    }
    if (sepEndRe && sepEndRe.test(rawTitle)) return true;
  }

  let kwNormEndRe = kwNormEndReCache.get(normVol);
  if (kwNormEndRe === undefined) {
    try {
      kwNormEndRe = new RegExp("(?:^|[\\s\\-–—·/(])" + UNIT_KEYWORD_PATTERN + "\\s+" + escapeRegExpCanon(normVol) + "\\)?\\s*$");
    } catch {
      kwNormEndRe = null;
    }
    if (kwNormEndReCache.size >= 2048) kwNormEndReCache.clear();
    kwNormEndReCache.set(normVol, kwNormEndRe);
  }
  if (kwNormEndRe && kwNormEndRe.test(normTitle)) return true;

  const volIdx = extractVolumeNumberIndex(rawVol, null);
  if (volIdx != null && volIdx > 0) {
    if (volIdx <= 10) {
      let ordRe = ordinalUnitEndReCache.get(volIdx);
      if (ordRe === undefined) {
        const ordWords = getHebrewOrdinalWordsForNumber(volIdx);
        if (ordWords.length > 0) {
          try {
            ordRe = new RegExp(
              "(?:^|[\\s\\-–—·/(])" +
                UNIT_KEYWORD_PATTERN +
                "\\s+(?:" +
                ordWords.map((w) => escapeRegExpCanon(w)).join("|") +
                ")\\)?\\s*$"
            );
          } catch {
            ordRe = null;
          }
        } else {
          ordRe = null;
        }
        ordinalUnitEndReCache.set(volIdx, ordRe);
      }
      if (ordRe && ordRe.test(normTitle)) return true;
    }

    if (volIdx <= 200) {
      let numUnitRe = numeralUnitEndReCache.get(volIdx);
      if (numUnitRe === undefined) {
        const hebPlain = numberToHebrewGematriya(volIdx);
        const tokens = [String(volIdx), hebPlain].filter(Boolean).map((t) => escapeRegExpCanon(t));
        try {
          numUnitRe = new RegExp(
            "(?:^|[\\s\\-–—·/(])" +
              UNIT_KEYWORD_PATTERN +
              "\\s+(?:" +
              tokens.join("|") +
              ")\\)?\\s*$"
          );
        } catch {
          numUnitRe = null;
        }
        if (numeralUnitEndReCache.size >= 512) numeralUnitEndReCache.clear();
        numeralUnitEndReCache.set(volIdx, numUnitRe);
      }
      if (numUnitRe && numUnitRe.test(normTitle)) return true;
    }
  }

  if (isBareOrdinalVol) {
    return false;
  }

  let sepBareEndRe = sepBareEndReCache.get(normVol);
  if (sepBareEndRe === undefined) {
    try {
      sepBareEndRe = new RegExp("[\\-–—·/(]\\s*" + escapeRegExpCanon(normVol) + "['\"]?\\)?\\s*$");
    } catch {
      sepBareEndRe = null;
    }
    if (sepBareEndReCache.size >= 2048) sepBareEndReCache.clear();
    sepBareEndReCache.set(normVol, sepBareEndRe);
  }
  if (sepBareEndRe && sepBareEndRe.test(rawTitle)) return true;

  // Match trailing punctuated Hebrew numeral at end of title even without dash or unit keyword
  // (e.g. "אבות לדור ב׳" vs "ב׳", "מסכת אבות ... מגן אבות א׳" vs "א׳", "ספר ... י״ב" vs "י״ב").
  // Requires explicit geresh (single letter) or gershayim (multi-letter) plus canonical numeral validation.
  if (volIdx != null && volIdx > 0 && volIdx <= 200) {
    const trailingPunctHebMatch = rawTitle.match(/(?:^|\s)([א-ת]'|[א-ת]{1,2}"[א-ת])\s*$/);
    if (trailingPunctHebMatch && trailingPunctHebMatch[1]) {
      const letters = trailingPunctHebMatch[1].replace(/['"]/g, "");
      if (isCanonicalHebrewNumeralLetters(letters) && hebrewGematriya(letters) === volIdx) {
        return true;
      }
    }
  }

  if (normVol.length <= 2) {
    return false;
  }
  return normTitle.endsWith(" " + normVol) || rawTitle.endsWith(rawVol);
}

interface SameSetMetaBook {
  sub_series?: string;
  volume?: string;
  coverage_range?: string;
  title?: string;
  set_global_number?: number | null;
  set_global_end?: number | null;
}

interface PrecomputedSetSubSeriesStats {
  count: number;
  distinctVolsSize: number;
  anyCov: boolean;
}

interface PrecomputedSetDisplayMeta {
  setHasNumberedVolumes: boolean;
  distinctSetVolIndicesCount: number;
  allSubsCount: number;
  bySubSeries: Map<string, PrecomputedSetSubSeriesStats>;
}

const setDisplayMetaCache = new WeakMap<
  readonly SameSetMetaBook[],
  { length: number; meta: PrecomputedSetDisplayMeta }
>();

const EMPTY_SET_DISPLAY_META: PrecomputedSetDisplayMeta = {
  setHasNumberedVolumes: false,
  distinctSetVolIndicesCount: 0,
  allSubsCount: 0,
  bySubSeries: new Map(),
};

function getPrecomputedSetDisplayMeta(setBooks: readonly SameSetMetaBook[]): PrecomputedSetDisplayMeta {
  if (setBooks.length === 0) return EMPTY_SET_DISPLAY_META;
  const cached = setDisplayMetaCache.get(setBooks);
  if (cached && cached.length === setBooks.length) {
    return cached.meta;
  }
  let numberedCount = 0;
  const distinctSetVolIndices = new Set<number>();
  let allSubsCount = 0;
  const subBuckets = new Map<string, { count: number; distinctVols: Set<string>; anyCov: boolean }>();

  for (let i = 0; i < setBooks.length; i++) {
    const b = setBooks[i];
    if (b.set_global_number != null && Number.isFinite(Number(b.set_global_number)) && Number(b.set_global_number) > 0) {
      numberedCount++;
    }
    const idx = extractVolumeNumberIndex(b.volume, null);
    if (idx != null && idx > 0) {
      distinctSetVolIndices.add(idx);
    }
    const bSub = String(b.sub_series || "").trim();
    if (bSub) {
      allSubsCount++;
      let bucket = subBuckets.get(bSub);
      if (!bucket) {
        bucket = { count: 0, distinctVols: new Set<string>(), anyCov: false };
        subBuckets.set(bSub, bucket);
      }
      bucket.count++;
      const bVol = String(b.volume || "").trim();
      if (bVol) bucket.distinctVols.add(bVol);
      if (!bucket.anyCov && String(b.coverage_range || "").trim()) {
        bucket.anyCov = true;
      }
    }
  }

  const bySubSeries = new Map<string, PrecomputedSetSubSeriesStats>();
  for (const [k, bucket] of subBuckets.entries()) {
    bySubSeries.set(k, {
      count: bucket.count,
      distinctVolsSize: bucket.distinctVols.size,
      anyCov: bucket.anyCov,
    });
  }

  const meta: PrecomputedSetDisplayMeta = {
    setHasNumberedVolumes: numberedCount >= 2,
    distinctSetVolIndicesCount: distinctSetVolIndices.size,
    allSubsCount,
    bySubSeries,
  };
  setDisplayMetaCache.set(setBooks, { length: setBooks.length, meta });
  return meta;
}

export function shouldSuppressSingleVolumeLabel(
  book: {
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  },
  sameSetBooks?: Array<{
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
    title?: string;
    set_global_number?: number | null;
    set_global_end?: number | null;
  }>
): boolean {
  const vol = String(book.volume || "").trim();
  if (!vol) return false;

  const sub = String(book.sub_series || "").trim();
  const titleStr = String(book.title || "").trim();

  if (!isSymbolicVolumeMarker(vol) && !hasExplicitVolumeNumberSuffix(vol)) {
    const volWithoutPrefix = vol.replace(/^(?:כרך|חלק|ספר|מסכת|חומש)\s+/g, "").trim();
    if (torahSubSeriesRank(volWithoutPrefix) < 999999 || torahSubSeriesRank(vol) < 999999) {
      return true;
    }
    const normVol = normalizeCanonInput(vol);
    const normSub = normalizeCanonInput(sub);
    if (normVol && normSub && (normVol === normSub || normSub.startsWith(normVol) || normSub.endsWith(normVol))) {
      return true;
    }
    const normTitle = normalizeCanonInput(titleStr);
    if (normVol && normTitle && (normTitle === normVol || normTitle.endsWith(" " + normVol))) {
      return true;
    }
  }

  const cov = String(book.coverage_range || "").trim();
  if (cov) return false;

  const setBooks = Array.isArray(sameSetBooks) ? sameSetBooks : [];
  const hasExplicitNum = hasExplicitVolumeNumberSuffix(vol) || isSymbolicVolumeMarker(vol);
  const volNumIdx = extractVolumeNumberIndex(vol, null);
  if (hasExplicitNum && volNumIdx != null && volNumIdx > 1) {
    return false;
  }

  const globalNum =
    book.set_global_number != null && Number.isFinite(Number(book.set_global_number)) && Number(book.set_global_number) > 0
      ? Number(book.set_global_number)
      : null;
  const setMeta = getPrecomputedSetDisplayMeta(setBooks);
  const setHasNumberedVolumes = setMeta.setHasNumberedVolumes;

  if (sub) {
    const isCompoundSub = /[,/\-–—]/.test(sub);
    const isCanonicalSingleUnitSub = torahSubSeriesRank(sub) < 999999;
    if (
      hasExplicitNum &&
      (!isCanonicalSingleUnitSub ||
        isCompoundSub ||
        (globalNum != null && (setHasNumberedVolumes || (volNumIdx != null && globalNum !== volNumIdx))) ||
        setMeta.distinctSetVolIndicesCount >= 2)
    ) {
      return false;
    }
    const subStats = setMeta.bySubSeries.get(sub);
    if (!subStats || subStats.count <= 1) return true;
    if (subStats.distinctVolsSize <= 1 && !subStats.anyCov) return true;
    return false;
  }

  if (/^[א-ת]/.test(vol.trimStart()) && !hasExplicitNum) {
    const volWithoutPrefix = vol.replace(/^(?:כרך|חלק|ספר|מסכת|חומש)\s+/g, "").trim();
    if (torahSubSeriesRank(volWithoutPrefix) < 999999 || torahSubSeriesRank(vol) < 999999) {
      return true;
    }
  }

  if (setBooks.length > 0) {
    if (hasExplicitNum && ((globalNum != null && setHasNumberedVolumes) || setMeta.distinctSetVolIndicesCount >= 2)) {
      return false;
    }
    if (setMeta.allSubsCount >= 2 && !hasExplicitNum) {
      return true;
    }
  }

  return false;
}

export interface TitleTemplateDerivationParams {
  setName: string;
  subSeries?: string;
  volume?: string;
  coverageRange?: string;
  sampleBooks?: Array<{
    title?: string;
    set_name?: string;
    sub_series?: string;
    volume?: string;
    coverage_range?: string;
  }>;
}

export function deriveTitleFromSetTemplate(params: TitleTemplateDerivationParams): string {
  const cleanSet = String(params.setName || "").trim();
  const cleanSub = String(params.subSeries || "").trim();
  let cleanVol = String(params.volume || "").trim();
  const cleanCov = String(params.coverageRange || "").trim();
  const samples = Array.isArray(params.sampleBooks) ? params.sampleBooks : [];

  if (!cleanSet) {
    if (cleanSub && cleanVol) return `${cleanSub} · ${cleanVol}`;
    return cleanSub || cleanVol || "";
  }

  if (cleanVol && shouldSuppressSingleVolumeLabel(
    { set_name: cleanSet, sub_series: cleanSub, volume: cleanVol, coverage_range: cleanCov },
    samples
  )) {
    cleanVol = "";
  }

  // Check if existing sample books in the set omit volume from their title (e.g. "Set - מסכת ברכות")
  if (cleanSub && cleanVol && samples.length > 0) {
    const samplesWithSubAndVol = samples.filter(
      (s) =>
        String(s.title || "").trim().length > 0 &&
        String(s.sub_series || "").trim().length > 0 &&
        String(s.volume || "").trim().length > 0
    );
    const samplesIncludingVolInTitle = samplesWithSubAndVol.filter((s) => {
      const st = String(s.title || "").trim();
      const sv = String(s.volume || "").trim();
      if (st.includes(sv)) return true;
      const stripped = sv.replace(/^(?:כרך|חלק|ספר)\s+/g, "").trim();
      return Boolean(
        stripped &&
          (st.endsWith(` ${stripped}`) ||
            st.endsWith(`-${stripped}`) ||
            st.includes(`(${stripped})`) ||
            st.includes(`(${sv})`))
      );
    });
    const anySampleEndsWithSub = samples.some((s) => {
      const st = String(s.title || "").trim();
      const ss = String(s.sub_series || "").trim();
      return Boolean(st && ss && st.endsWith(ss));
    });
    const anySampleHasVolInTitle = samples.some((s) => {
      const st = String(s.title || "").trim();
      const sv = String(s.volume || "").trim();
      if (!st || !sv) return false;
      if (st.includes(sv)) return true;
      const stripped = sv.replace(/^(?:כרך|חלק|ספר)\s+/g, "").trim();
      return Boolean(
        stripped &&
          (st.endsWith(` ${stripped}`) || st.endsWith(`-${stripped}`) || st.includes(`(${stripped})`))
      );
    });
    if (
      (samplesWithSubAndVol.length > 0 && samplesIncludingVolInTitle.length === 0) ||
      (anySampleEndsWithSub && !anySampleHasVolInTitle)
    ) {
      cleanVol = "";
    }
  }

  return cleanSet;
}

// Book display layout formatting now lives in ./bookDisplayLayout.ts
// =========================================================================
// Direct Multi-Author Model & Rabbinic Honorific Normalization (Desktop + Mobile)
// =========================================================================

export const RABBINIC_HONORIFIC_TOKENS = new Set<string>([
  "הרהג", "הרהצ", "הרהח", "אדמור", "זצוקללהה", "זצוקל", "מוהרר", "מוהרא", "מוהרי", "מוהראש",
  "הגאון", "רבינו", "רבנו", "החכם", "המחבר", "הקדוש", "מרן", "הרב", "רבי", "כק", "רב",
  "זצל", "זל", "שליטא", "עה", "זתע", "היד", "תנצבה", "נע", "זיעא", "עיו", "היו",
]);

export function cleanRabbinicTitles(name: string): string {
  if (!name) return "";
  const s = String(name)
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D]/g, "")
    .replace(/[\-\u05BE\u2013\u2014,]/g, " ")
    .replace(/עוד יוסף חי/g, " ");
  const tokens = s
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && !RABBINIC_HONORIFIC_TOKENS.has(t.toLowerCase()));
  return tokens.join(" ");
}

const AUTHOR_FINAL_LETTERS: Record<string, string> = {
  ך: "כ",
  ם: "מ",
  ן: "נ",
  ף: "פ",
  ץ: "צ",
};

export function normalizeAuthorFilterKey(name: string): string {
  const cleaned = cleanRabbinicTitles(String(name || ""));
  const base = (cleaned || String(name || ""))
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D\-_.]/g, "")
    .toLowerCase()
    .trim();
  let out = "";
  for (const ch of base) {
    out += AUTHOR_FINAL_LETTERS[ch] ?? ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

export interface AuthorParenthesesInfo {
  baseRaw: string;
  baseKey: string;
  baseAltKey: string;
  parensRaw: string[];
  parenKeys: string[];
  parenAltKeys: string[];
  parenSignature: string;
  hasParentheses: boolean;
}

function stripLeadingHeForAuthorAlias(key: string): string {
  const clean = String(key || "").trim();
  if (clean.startsWith("ה") && clean.length >= 4 && !clean.includes(" ")) {
    return clean.slice(1);
  }
  if (clean.startsWith("ה") && clean.length >= 5) {
    return clean.slice(1);
  }
  return clean;
}

function normalizeAuthorCompareSegment(raw: string): string {
  const cleanedRaw = String(raw || "")
    .replace(/[()\[\]{}.,:;!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanedRaw) return "";
  return normalizeAuthorFilterKey(cleanedRaw)
    .replace(/[()\[\]{}.,:;!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decomposeAuthorParentheses(raw: string): AuthorParenthesesInfo {
  const input = String(raw || "").replace(/\s+/g, " ").trim();
  const parensRaw: string[] = [];
  const re = /\(([^()]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const inner = String(m[1] || "").replace(/\s+/g, " ").trim();
    if (inner) parensRaw.push(inner);
  }
  const baseRaw = input.replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim();
  const baseKey = normalizeAuthorCompareSegment(baseRaw);
  const baseAltKey = stripLeadingHeForAuthorAlias(baseKey);
  const parenKeys = parensRaw.map((p) => normalizeAuthorCompareSegment(p)).filter(Boolean);
  const parenAltKeys = parenKeys.map((p) => stripLeadingHeForAuthorAlias(p)).filter(Boolean);
  const parenSignature = parenAltKeys.join("|");
  return {
    baseRaw,
    baseKey,
    baseAltKey,
    parensRaw,
    parenKeys,
    parenAltKeys,
    parenSignature,
    hasParentheses: parenKeys.length > 0,
  };
}

export function normalizeAuthorsList(rawAuthors: unknown[]): string[] {
  if (!Array.isArray(rawAuthors)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawAuthors) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseAuthorsJson(rawJson: unknown, fallbackAuthor?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeAuthorsList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeAuthorsList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeAuthorsJson(rawAuthors: unknown[], fallbackAuthor?: unknown): string {
  const list = Array.isArray(rawAuthors) ? normalizeAuthorsList(rawAuthors) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinAuthorsDisplay(rawAuthors: unknown[], fallbackAuthor?: unknown): string {
  const list = Array.isArray(rawAuthors) ? normalizeAuthorsList(rawAuthors) : [];
  if (list.length > 0) return list.join(", ");
  return String(fallbackAuthor ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookAuthors(book: {
  authors?: unknown;
  authors_json?: unknown;
  author?: unknown;
}): string[] {
  if (Array.isArray(book.authors)) {
    const direct = normalizeAuthorsList(book.authors);
    if (direct.length > 0) return direct;
  }
  return parseAuthorsJson(book.authors_json, book.author);
}

export function isMultiAuthorBook(book: {
  authors?: unknown;
  authors_json?: unknown;
  author?: unknown;
}): boolean {
  return resolveBookAuthors(book).length >= 2;
}

// =========================================================================
// Direct Multi-Title & Multi-Category Model (Desktop + Mobile)
// =========================================================================

export function normalizeTitlesList(rawTitles: unknown[]): string[] {
  if (!Array.isArray(rawTitles)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawTitles) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseTitlesJson(rawJson: unknown, fallbackTitle?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeTitlesList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeTitlesList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeTitlesJson(rawTitles: unknown[], fallbackTitle?: unknown): string {
  const list = Array.isArray(rawTitles) ? normalizeTitlesList(rawTitles) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinTitlesDisplay(rawTitles: unknown[], fallbackTitle?: unknown): string {
  const list = Array.isArray(rawTitles) ? normalizeTitlesList(rawTitles) : [];
  if (list.length > 0) return list.join(" · ");
  return String(fallbackTitle ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookTitles(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): string[] {
  if (Array.isArray(book.titles)) {
    const direct = normalizeTitlesList(book.titles);
    if (direct.length > 0) return direct;
  }
  const parsed = parseTitlesJson(book.titles_json, book.title);
  const fb = String(book.title ?? "").replace(/\s+/g, " ").trim();
  if (fb && parsed.length > 0 && parsed[0].toLowerCase() !== fb.toLowerCase()) {
    return normalizeTitlesList([fb, ...parsed]);
  }
  return parsed;
}

export function isMultiTitleBook(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): boolean {
  return resolveBookTitles(book).length >= 2;
}

export function formatExtraTitlesDisplay(book: {
  titles?: unknown;
  titles_json?: unknown;
  title?: unknown;
}): string[] {
  return resolveBookTitles(book).slice(1);
}

export function normalizeCategoriesList(rawCategories: unknown[]): string[] {
  if (!Array.isArray(rawCategories)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawCategories) {
    const val = String(item ?? "").replace(/\s+/g, " ").trim();
    if (!val) continue;
    const dedupKey = val.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(val);
  }
  return out;
}

export function parseCategoriesJson(rawJson: unknown, fallbackCategory?: unknown): string[] {
  if (Array.isArray(rawJson)) {
    const list = normalizeCategoriesList(rawJson);
    if (list.length > 0) return list;
  } else if (typeof rawJson === "string") {
    const trimmed = rawJson.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = normalizeCategoriesList(parsed);
          if (list.length > 0) return list;
        }
      } catch {}
    }
  }
  const fb = String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
  return fb ? [fb] : [];
}

export function serializeCategoriesJson(rawCategories: unknown[], fallbackCategory?: unknown): string {
  const list = Array.isArray(rawCategories) ? normalizeCategoriesList(rawCategories) : [];
  if (list.length > 0) return JSON.stringify(list);
  const fb = String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
  return fb ? JSON.stringify([fb]) : "[]";
}

export function joinCategoriesDisplay(rawCategories: unknown[], fallbackCategory?: unknown): string {
  const list = Array.isArray(rawCategories) ? normalizeCategoriesList(rawCategories) : [];
  if (list.length > 0) return list.join(", ");
  return String(fallbackCategory ?? "").replace(/\s+/g, " ").trim();
}

export function resolveBookCategories(book: {
  categories?: unknown;
  categories_json?: unknown;
  category?: unknown;
}): string[] {
  if (Array.isArray(book.categories)) {
    const direct = normalizeCategoriesList(book.categories);
    if (direct.length > 0) return direct;
  }
  const parsed = parseCategoriesJson(book.categories_json, book.category);
  const fb = String(book.category ?? "").replace(/\s+/g, " ").trim();
  if (fb && parsed.length > 0 && parsed[0].toLowerCase() !== fb.toLowerCase()) {
    return normalizeCategoriesList([fb, ...parsed]);
  }
  return parsed;
}

export function isMultiCategoryBook(book: {
  categories?: unknown;
  categories_json?: unknown;
  category?: unknown;
}): boolean {
  return resolveBookCategories(book).length >= 2;
}

// =========================================================================
// Cabinet Structural Capacity Calculation (Wall, Shelf, Height & Dividers)
// =========================================================================

export interface CabinetCapacityDefaults {
  default_wall_thickness_cm?: number | null;
  default_shelf_thickness_cm?: number | null;
  default_cabinet_height_cm?: number | null;
}

export interface CabinetCapacityInput {
  width_cm?: number | null;
  height_cm?: number | null;
  shelves_count?: number | null;
  wall_thickness_cm?: number | null;
  shelf_thickness_cm?: number | null;
  internal_dividers?: number | null;
}

export interface CabinetCapacityMetrics {
  effectiveWallCm: number;
  effectiveShelfCm: number;
  effectiveHeightCm: number | null;
  dividersCount: number;
  usableWidthCm: number;
  usableShelfHeightCm: number | null;
}

export function computeCabinetCapacityMetrics(
  cab: CabinetCapacityInput,
  defaults?: CabinetCapacityDefaults
): CabinetCapacityMetrics {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const defWall = Number(defaults?.default_wall_thickness_cm);
  const defShelf = Number(defaults?.default_shelf_thickness_cm);
  const defHeight = Number(defaults?.default_cabinet_height_cm);

  const cabWall = cab.wall_thickness_cm != null ? Number(cab.wall_thickness_cm) : Number.NaN;
  const cabShelf = cab.shelf_thickness_cm != null ? Number(cab.shelf_thickness_cm) : Number.NaN;
  const cabHeight = cab.height_cm != null ? Number(cab.height_cm) : Number.NaN;

  const effectiveWallCm =
    Number.isFinite(cabWall) && cabWall >= 0
      ? round1(cabWall)
      : Number.isFinite(defWall) && defWall >= 0
      ? round1(defWall)
      : 2;

  const effectiveShelfCm =
    Number.isFinite(cabShelf) && cabShelf >= 0
      ? round1(cabShelf)
      : Number.isFinite(defShelf) && defShelf >= 0
      ? round1(defShelf)
      : 2;

  const effectiveHeightCm =
    Number.isFinite(cabHeight) && cabHeight > 0
      ? round1(cabHeight)
      : Number.isFinite(defHeight) && defHeight > 0
      ? round1(defHeight)
      : null;

  const dividersCount = Math.max(0, Math.floor(Number(cab.internal_dividers) || 0));
  const shelvesCount = Math.max(1, Math.floor(Number(cab.shelves_count) || 5));

  const cabWidth = cab.width_cm != null ? Number(cab.width_cm) : Number.NaN;
  const usableWidthCm =
    Number.isFinite(cabWidth) && cabWidth > 0
      ? Math.max(10, round1(cabWidth - (2 + dividersCount) * effectiveWallCm))
      : 116;

  const usableShelfHeightCm =
    effectiveHeightCm != null && effectiveHeightCm > 0
      ? Math.max(5, round1((effectiveHeightCm - (shelvesCount + 1) * effectiveShelfCm) / shelvesCount))
      : null;

  return {
    effectiveWallCm,
    effectiveShelfCm,
    effectiveHeightCm,
    dividersCount,
    usableWidthCm,
    usableShelfHeightCm,
  };
}

// =========================================================================
// Honorific Recognition, Unified Author Label, Title Overlap & Volume Strip
// =========================================================================

const GENERIC_AUTHOR_LABELS = new Set<string>([
  "מספר מחברים",
  "מחברים שונים",
  "כמה מחברים",
  "קבוצת מחברים",
  "מחברים רבים",
  "ללא מחבר",
  "לא ידוע",
  "מחבר לא ידוע",
  "אנונימי",
  "אלמוני",
  "בעילום שם",
  "עורכים שונים",
  "צוות מחברים",
  "צוות עורכים",
  "מלקטים שונים",
]);

const HONORIFIC_PREFIX_RE = /^(?:ר['׳]|הר['׳]|ר["״]ר|הר["״]ר|הרב|רבי|רב|מרן|רבנו|רבינו|הראי["״]?ה|הגאון|האדמו["״]?ר|אדמו["״]?ר|כ["״]?ק|הרה["״]?[גצחמק]|מוהר["״]?[ראי]?|הגר[א-ת]*["״]?[א-ת]+|ה?מהר[א-ת]*["״]?[א-ת]+|הר[מנשיל][א-ת]*["״]?[א-ת]+|החכם|הקדוש|הצדיק|הבעש["״]?ט|החת["״]?ם|החפץ חיים|הש["״]?ך|הט["״]?ז|המג["״]?א|המאירי|החינוך|הטור|החזון איש|הסטייפלר|רש["״]?י|רמב["״]?[םן]|רשב["״]?א|ריטב["״]?א|רא["״]?ש|רי["״]?ף)(?:\s|$)/;

const BASIC_HONORIFIC_PREFIX_RE = /^(?:הרב|רבי)\s+/;

const TRAILING_HONORIFIC_SUFFIX_RE = /(?:^|\s)(?:זצ["״]?ל|זצוק["״]?ל(?:להה)?|שליט["״]?א|ז["״]?ל|ע["״]?ה|הי["״]?ד|נ["״]?ע|זיע["״]?א|נ["״]?י|תנצב["״]?ה|ז["״]?ת|ע["״]?י|ה["״]?י)(?:[.,;:!?]*)$/;

export function hasAuthorHonorificOrGenericPrefix(name: string): boolean {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (!s) return false;
  const normalizedGeneric = s
    .replace(/["״׳']/g, "")
    .replace(/[-_.,:;()\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (GENERIC_AUTHOR_LABELS.has(normalizedGeneric)) return true;
  if (HONORIFIC_PREFIX_RE.test(s)) return true;
  return false;
}

export function hasAuthorHonorificSuffix(name: string): boolean {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (!s) return false;
  return TRAILING_HONORIFIC_SUFFIX_RE.test(s);
}

export function pickPreferredUnifiedAuthorLabel(
  variants: Map<string, number> | Array<[string, number]>
): string {
  const entries = Array.isArray(variants) ? variants : Array.from(variants.entries());
  let bestLabel = "";
  let bestTier = -1;
  let bestHasParens = -1;
  let bestCount = -1;
  for (const [rawLabel, cnt] of entries) {
    const label = String(rawLabel || "").trim();
    if (!label) continue;
    const cleanOfSuffix = !hasAuthorHonorificSuffix(label);
    const hasBasicHonorific = BASIC_HONORIFIC_PREFIX_RE.test(label);
    const hasOtherHonorific = !hasBasicHonorific && HONORIFIC_PREFIX_RE.test(label);
    const hasParens = decomposeAuthorParentheses(label).hasParentheses ? 1 : 0;
    let tier = 0;
    if (cleanOfSuffix && hasBasicHonorific) tier = 3;
    else if (cleanOfSuffix && hasOtherHonorific) tier = 2;
    else if (cleanOfSuffix) tier = 1;
    if (
      tier > bestTier ||
      (tier === bestTier && hasParens > bestHasParens) ||
      (tier === bestTier && hasParens === bestHasParens && cnt > bestCount) ||
      (tier === bestTier && hasParens === bestHasParens && cnt === bestCount && bestLabel && label.length < bestLabel.length)
    ) {
      bestTier = tier;
      bestHasParens = hasParens;
      bestCount = cnt;
      bestLabel = label;
    }
  }
  return bestLabel;
}

export function extractPartOrVolumeIndex(val: string | undefined | null): number | null {
  const s = String(val || "").trim();
  if (!s) return null;
  const direct = extractVolumeNumberIndex(s, null);
  if (direct != null) return direct;
  const cleaned = s
    .replace(/^(?:כרך|חלק|ספר|שער|פרק|מחברת|מהדורה|ח["״׳']|כ["״׳'])\s*/i, "")
    .replace(/["'״׳()\[\]]/g, "")
    .trim();
  const ordVal = parseHebrewOrdinalWord(cleaned);
  if (ordVal != null) return ordVal;
  if (HEBREW_ORDINAL_WORDS[cleaned] != null) return HEBREW_ORDINAL_WORDS[cleaned];
  const abbrMatch = s.match(/^(?:ח|כ)["״]([א-ת]{1,2})['׳]?$/);
  if (abbrMatch) {
    const g = hebrewGematriya(abbrMatch[1]);
    if (g > 0 && g <= 60) return g;
  }
  return null;
}

export function stripOverlappingVolumeFromTitle(
  title: string | undefined | null,
  volume: string | undefined | null
): { cleanedTitle: string; matchedSuffix: string | null } {
  const rawTitle = String(title || "").replace(/\s+/g, " ").trim();
  const rawVolume = String(volume || "").replace(/\s+/g, " ").trim();
  if (!rawTitle || !rawVolume) return { cleanedTitle: rawTitle, matchedSuffix: null };

  const volIdx = extractPartOrVolumeIndex(rawVolume);
  const normVolFull = normalizeCanonInput(rawVolume);
  const normVolBare = normalizeCanonInput(
    rawVolume.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, "")
  );

  const explicitMatch = rawTitle.match(
    /(?:[\s,\-–—·•:/]*\(?((?:חלק|כרך)\s+(?:ראשון|ראשונה|הראשון|הראשונה|שני|שניה|שנייה|השני|השניה|השנייה|שלישי|שלישית|השלישי|השלישית|רביעי|רביעית|הרביעי|הרביעית|חמישי|חמשי|חמישית|חמשית|החמישי|החמשי|החמישית|החמשית|שישי|ששי|שישית|ששית|השישי|הששי|השישית|הששית|שביעי|שביעית|השביעי|השביעית|שמיני|שמינית|השמיני|השמינית|תשיעי|תשיעית|התשיעי|התשיעית|עשירי|עשירית|העשירי|העשירית|[א-ת]{1,3}["״׳']?|\d{1,3}|[IVXivx]{1,5})|(?:ח|כ)["״][א-ת]{1,2}['׳]?)\)?\s*)$/
  );
  if (explicitMatch && explicitMatch[1]) {
    const suffixText = explicitMatch[1].trim();
    const cutIdx = rawTitle.length - explicitMatch[0].length;
    const prefix = rawTitle
      .slice(0, cutIdx)
      .replace(/[\s,\-–—·•:/(]+$/, "")
      .trim();
    if (prefix.length >= 2) {
      const sufIdx = extractPartOrVolumeIndex(suffixText);
      const normSuf = normalizeCanonInput(suffixText);
      const normSufBare = normalizeCanonInput(
        suffixText.replace(/^(?:חלק|כרך|ח["״׳']|כ["״׳'])\s*/i, "")
      );
      const overlaps =
        (volIdx != null && sufIdx != null && volIdx === sufIdx) ||
        (Boolean(normVolFull) &&
          Boolean(normSuf) &&
          (normVolFull === normSuf || (Boolean(normVolBare) && Boolean(normSufBare) && normVolBare === normSufBare)));
      if (overlaps) {
        return { cleanedTitle: prefix, matchedSuffix: suffixText };
      }
    }
  }

  const normTitleForSep = rawTitle.replace(/["״]/g, "\"").replace(/['׳]/g, "'");
  const normVolForSep = rawVolume.replace(/["״]/g, "\"").replace(/['׳]/g, "'");
  const escVol = escapeRegExpCanon(normVolForSep);
  if (escVol) {
    try {
      const sepRe = new RegExp("(?:\\s*[\\-–—·•:/]|\\s*\\()\\s*(" + escVol + ")\\)?\\s*$");
      const m = normTitleForSep.match(sepRe);
      if (m && m[1]) {
        const prefix = rawTitle
          .slice(0, rawTitle.length - m[0].length)
          .replace(/[\s,\-–—·•:/(]+$/, "")
          .trim();
        if (prefix.length >= 2 && torahSubSeriesRank(m[1]) === 999999) {
          return { cleanedTitle: prefix, matchedSuffix: m[1].trim() };
        }
      }
    } catch {}
  }

  return { cleanedTitle: rawTitle, matchedSuffix: null };
}

function normalizeTitleComparisonKey(s: string): string {
  return String(s || "")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`\u2018\u2019\u201C\u201D()\[\]\-–—·•:/,]/g, " ")
    .replace(/^ספר\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isPurelyVolumeOrMetaTail(
  tail: string,
  context?: { volume?: string; sub_series?: string; set_name?: string }
): boolean {
  const t = tail.replace(/["״׳'`()\[\]\-–—·•:/,]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (/^(?:חלק|כרך|ספר|מהדורה|הוצאה)\b/.test(t) && t.split(" ").length <= 3) return true;
  if (extractPartOrVolumeIndex(t) != null) return true;
  const cmpTail = normalizeTitleComparisonKey(t);
  if (context?.volume && cmpTail === normalizeTitleComparisonKey(context.volume)) return true;
  if (context?.sub_series && cmpTail === normalizeTitleComparisonKey(context.sub_series)) return true;
  if (context?.set_name && cmpTail === normalizeTitleComparisonKey(context.set_name)) return true;
  return false;
}

export function detectRedundantTitleOverlap(
  rawTitles: unknown[],
  context?: { volume?: string; sub_series?: string; set_name?: string }
): { hasSuggestion: boolean; cleanedTitles: string[]; reason?: string } {
  const baseList = normalizeTitlesList(rawTitles);
  if (baseList.length <= 1) {
    return { hasSuggestion: false, cleanedTitles: baseList };
  }

  const keys = baseList.map((t) => normalizeTitleComparisonKey(t));
  const dropIndices = new Set<number>();

  for (let i = 0; i < baseList.length; i++) {
    if (dropIndices.has(i)) continue;
    for (let j = i + 1; j < baseList.length; j++) {
      if (dropIndices.has(j)) continue;
      const ki = keys[i];
      const kj = keys[j];
      if (!ki || !kj) continue;

      if (ki === kj) {
        dropIndices.add(j);
        continue;
      }

      const iContainsJ = ki.startsWith(kj + " ");
      const jContainsI = kj.startsWith(ki + " ");
      if (!iContainsJ && !jContainsI) continue;

      const tail = iContainsJ ? ki.slice(kj.length).trim() : kj.slice(ki.length).trim();
      if (!tail) continue;

      if (/^(?:ו(?:ספר|חיבור|קונטרס|שו["״]?ת|פירוש|חידושי)|עם\s+(?:פירוש|ספר|ביאור|הגהות))\b/.test(tail)) {
        continue;
      }

      if (isPurelyVolumeOrMetaTail(tail, context)) {
        if (iContainsJ) {
          dropIndices.add(i);
          break;
        } else {
          dropIndices.add(j);
          continue;
        }
      }

      dropIndices.add(j);
    }
  }

  if (dropIndices.size === 0) {
    return { hasSuggestion: false, cleanedTitles: baseList };
  }

  const cleanedTitles = baseList.filter((_, idx) => !dropIndices.has(idx));
  return {
    hasSuggestion: true,
    cleanedTitles: cleanedTitles.length > 0 ? cleanedTitles : [baseList[0]],
    reason: "זוהו שמות ספרים חופפים מאותו חיבור ברשימת השמות",
  };
}

export function dedupeRedundantTitles(
  rawTitles: unknown[],
  context?: { volume?: string; sub_series?: string; set_name?: string }
): string[] {
  return detectRedundantTitleOverlap(rawTitles, context).cleanedTitles;
}

function normalizeExtractedPartLabel(partLabel: string): string {
  const clean = String(partLabel || "").replace(/\s+/g, " ").trim();
  const m = clean.match(/^(חלק|כרך)\s+([א-ת]{1,3})$/);
  if (m) {
    const prefix = m[1];
    const letters = m[2];
    if (HEBREW_ORDINAL_WORDS[letters] == null) {
      const g = hebrewGematriya(letters);
      if (g > 0 && g <= 999 && numberToHebrewGematriya(g) === letters) {
        const formatted = formatHebrewGlobalNumber(g);
        if (formatted) return `${prefix} ${formatted}`;
      }
    }
  }
  const abbr = clean.match(/^(ח|כ)["״]([א-ת]{1,2})['׳]?$/);
  if (abbr) {
    const prefix = abbr[1] === "ח" ? "חלק" : "כרך";
    const letters = abbr[2];
    const g = hebrewGematriya(letters);
    if (g > 0 && g <= 999 && numberToHebrewGematriya(g) === letters) {
      const formatted = formatHebrewGlobalNumber(g);
      if (formatted) return `${prefix} ${formatted}`;
    }
  }
  return clean;
}

export function splitTrailingVolumeFromSubSeries(
  subSeries: string | undefined | null,
  volume: string | undefined | null
): { subSeries: string; volume: string } {
  const rawSub = String(subSeries || "").replace(/\s+/g, " ").trim();
  const rawVol = String(volume || "").replace(/\s+/g, " ").trim();
  if (!rawSub) return { subSeries: rawSub, volume: rawVol };

  const m = rawSub.match(
    /(?:^|[\s,\-–—·•:/]+)\(?((?:חלק|כרך)\s+(?:ראשון|ראשונה|הראשון|הראשונה|שני|שניה|שנייה|השני|השניה|השנייה|שלישי|שלישית|השלישי|השלישית|רביעי|רביעית|הרביעי|הרביעית|חמישי|חמשי|חמישית|חמשית|החמישי|החמשי|החמישית|החמשית|שישי|ששי|שישית|ששית|השישי|הששי|השישית|הששית|שביעי|שביעית|השביעי|השביעית|שמיני|שמינית|השמיני|השמינית|תשיעי|תשיעית|התשיעי|התשיעית|עשירי|עשירית|העשירי|העשירית|[א-ת]{1,3}["״׳']?|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?|[IVXivx]{1,5})|(?:ח|כ)["״][א-ת]{1,2}['׳]?)\)?\s*$/
  );
  if (!m || !m[1]) {
    return { subSeries: rawSub, volume: rawVol };
  }

  const cutIdx = rawSub.length - m[0].length;
  const cleanPrefix = rawSub.slice(0, cutIdx).replace(/[\s,\-–—·•:/(]+$/, "").trim();
  if (cleanPrefix.length < 2) {
    return { subSeries: rawSub, volume: rawVol };
  }

  const extractedPart = normalizeExtractedPartLabel(m[1]);
  if (!rawVol) {
    return { subSeries: cleanPrefix, volume: extractedPart };
  }

  const volIdx = extractPartOrVolumeIndex(rawVol);
  const partIdx = extractPartOrVolumeIndex(extractedPart);
  const normVolFull = normalizeCanonInput(rawVol);
  const normPartFull = normalizeCanonInput(extractedPart);
  const normVolBare = normalizeCanonInput(rawVol.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, ""));
  const normPartBare = normalizeCanonInput(extractedPart.replace(/^(?:חלק|כרך|ספר|ח["״׳']|כ["״׳'])\s*/i, ""));

  const overlaps =
    (volIdx != null && partIdx != null && volIdx === partIdx) ||
    (Boolean(normVolFull) &&
      Boolean(normPartFull) &&
      (normVolFull === normPartFull || (Boolean(normVolBare) && Boolean(normPartBare) && normVolBare === normPartBare)));

  if (overlaps) {
    return { subSeries: cleanPrefix, volume: extractedPart };
  }
  return { subSeries: rawSub, volume: rawVol };
}

export function stripOverlappingSubSeriesFromTitle(
  title: string | undefined | null,
  subSeries: string | undefined | null,
  setName?: string | undefined | null
): string {
  const rawTitle = String(title || "").replace(/\s+/g, " ").trim();
  const rawSub = String(subSeries || "").replace(/\s+/g, " ").trim();
  const rawSet = String(setName || "").replace(/\s+/g, " ").trim();
  if (!rawTitle || !rawSub) return rawTitle;

  const normTitle = normalizeCanonInput(rawTitle);
  const normSub = normalizeCanonInput(rawSub);
  const normSet = normalizeCanonInput(rawSet);
  if (!normTitle || !normSub) return rawTitle;
  if (normSet && normTitle === normSet) return rawTitle;
  if (normTitle === normSub) return rawSet || rawTitle;

  const normQuotesTitle = rawTitle.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const normQuotesSub = rawSub.replace(/["״]/g, '"').replace(/['׳]/g, "'");
  const escSub = escapeRegExpCanon(normQuotesSub);
  if (escSub && normSub.length >= 2) {
    try {
      const sepSubRe = new RegExp(
        "(?:[\\-–—·•:/]|\\()\\s*" +
          escSub +
          "(?:\\)?\\s*(?:[\\-–—·•:/(\\s]+(?:(?:חלק|כרך|ספר)\\s+(?:[א-ת]{1,3}['\"]?|\\d{1,3}|[IVXivx]{1,5})|\\((?:(?:חלק|כרך|ספר)\\s+)?(?:[א-ת]{1,3}['\"]?|\\d{1,3}|[IVXivx]{1,5})\\)))?\\s*$"
      );
      const m = normQuotesTitle.match(sepSubRe);
      if (m) {
        const prefix = rawTitle
          .slice(0, rawTitle.length - m[0].length)
          .replace(/[\s,\-–—·•:/(]+$/, "")
          .trim();
        if (prefix.length >= 2) {
          if (!normSet) return prefix;
          const normPref = normalizeCanonInput(prefix);
          if (normPref === normSet || normPref.startsWith(normSet) || normSet.startsWith(normPref)) {
            return prefix;
          }
        }
      }
    } catch {}
  }

  if (normSet && normTitle.startsWith(normSet + " ")) {
    const rest = normTitle.slice(normSet.length).trim();
    if (rest === normSub) {
      return rawSet;
    }
  }

  return rawTitle;
}
