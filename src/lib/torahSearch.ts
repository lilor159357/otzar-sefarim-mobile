import type { BookDoc, VolumeNotationRule } from "../types.ts";
import {
  compareHebrewStrings,
  hebrewGematriya,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  torahSubSeriesRank,
  compareSetBooks,
  compareSetBooksByVolume,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  extractQueryCoverageTargets,
  matchCoverageRange,
  parseHebrewOrArabicNumber,
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  parseGlobalNumberInput,
  parseGlobalNumberRangeInput,
  normalizeGlobalNumberRange,
  type GlobalNumberRange,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  isMultiAuthorBook,
  normalizeTitlesList,
  parseTitlesJson,
  joinTitlesDisplay,
  resolveBookTitles,
  isMultiTitleBook,
  formatExtraTitlesDisplay,
  normalizeCategoriesList,
  parseCategoriesJson,
  joinCategoriesDisplay,
  resolveBookCategories,
  isMultiCategoryBook,
  hasAuthorHonorificOrGenericPrefix,
  hasAuthorHonorificSuffix,
  pickPreferredUnifiedAuthorLabel,
  shouldSuppressSingleVolumeLabel,
} from "../../shared/torah/volumeAndCoverage.ts";
import {
  formatBookDisplayParts,
  isVolumeRedundantWithGlobalRange,
  sanitizeBookDisplayLayoutConfig,
  type BookDisplayLayoutConfig,
} from "../../shared/torah/bookDisplayLayout.ts";

export {
  formatHebrewGlobalNumber,
  formatHebrewGlobalRange,
  parseGlobalNumberInput,
  parseGlobalNumberRangeInput,
  normalizeGlobalNumberRange,
  type GlobalNumberRange,
  formatBookDisplayParts,
  sanitizeBookDisplayLayoutConfig,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  isMultiAuthorBook,
  normalizeTitlesList,
  parseTitlesJson,
  joinTitlesDisplay,
  resolveBookTitles,
  isMultiTitleBook,
  formatExtraTitlesDisplay,
  normalizeCategoriesList,
  parseCategoriesJson,
  joinCategoriesDisplay,
  resolveBookCategories,
  isMultiCategoryBook,
  hasAuthorHonorificOrGenericPrefix,
  hasAuthorHonorificSuffix,
  pickPreferredUnifiedAuthorLabel,
  isVolumeRedundantWithGlobalRange,
  type BookDisplayLayoutConfig,
};

const HEBREW_FINAL_MAP: Record<string, string> = {
  ך: "כ",
  ם: "מ",
  ן: "נ",
  ף: "פ",
  ץ: "צ",
};

export function normalizeHebrewText(raw: string): string {
  if (!raw) return "";
  const s = raw
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["״׳'`]/g, "")
    .replace(/[\-_\/\\.,:;!?()\[\]{}]/g, " ")
    .toLowerCase();

  let out = "";
  for (const ch of s) {
    out += HEBREW_FINAL_MAP[ch] ?? ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

const TORAH_SYNONYM_GROUPS: string[][] = [
  ["שוע", "שולחן ערוך", "הרב יוסף קארו", "מרן"],
  ["רמבם", "משנה תורה", "היד החזקה", "יד החזקה", "הרמבם"],
  ["משנב", "מב", "משנה ברורה", "חפץ חיים"],
  ["שס", "תלמוד בבלי", "גמרא", "בבלי"],
  ["ירושלמי", "תלמוד ירושלמי"],
  ["תנך", "תורה נביאים כתובים", "מקראות גדולות", "חומש"],
  ["רשי", "רבי שלמה יצחקי"],
  ["רמבן", "רבי משה בן נחמן"],
  ["תוס", "תוספות"],
  ["בי", "בית יוסף"],
  ["רמא", "הרמא", "דרכי משה"],
  ["טז", "טורי זהב"],
  ["שך", "שפתי כהן"],
  ["פמג", "פרי מגדים"],
  ["קצוהח", "קצות החושן", "קצות"],
  ["נתיהמ", "נתיבות המשפט", "נתיבות"],
  ["חזווא", "חזוא", "חזון איש"],
  ["אגמ", "אגרות משה"],
  ["יביא", "יביע אומר"],
  ["רמחל", "מסילת ישרים", "דעת תבונות", "דרך השם"],
  ["אוח", "אורח חיים"],
  ["יוד", "יורה דעה"],
  ["אהע", "אבן העזר"],
  ["חומ", "חושן משפט"],
  ["בק", "בבא קמא"],
  ["במ", "בבא מציעא"],
  ["בב", "בבא בתרא"],
  ["עז", "עבודה זרה"],
  ["רה", "ראש השנה"],
  ["יוכ", "יום כיפור", "יומא"],
  ["מגי", "מגילה"],
  ["שוות", "שות", "שאלות ותשובות"],
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of TORAH_SYNONYM_GROUPS) {
  const normGroup = group.map((g) => normalizeHebrewText(g)).filter(Boolean);
  for (const term of normGroup) {
    const existing = SYNONYM_MAP.get(term) || [];
    const merged = Array.from(new Set([...existing, ...normGroup.filter((x) => x !== term)]));
    SYNONYM_MAP.set(term, merged);
  }
}

export function skeletonHebrew(word: string): string {
  if (!word) return "";
  const w = word.replace(/וו/g, "ו").replace(/יי/g, "י");
  if (w.length <= 2) return w;
  const head = w[0];
  const tail = w[w.length - 1];
  const mid = w.slice(1, -1).replace(/[וי]/g, "");
  return head + mid + tail;
}

function damerauLevenshtein(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  if (Math.abs(al - bl) > 2) return 99;
  const dp: number[][] = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
  for (let i = 0; i <= al; i++) dp[i][0] = i;
  for (let j = 0; j <= bl; j++) dp[0][j] = j;
  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[al][bl];
}

export interface ScoredMobileBook {
  book: BookDoc;
  score: number;
  matchHint: string;
}

export function searchMobileBooks(books: BookDoc[], rawQuery: string): ScoredMobileBook[] {
  const normQuery = normalizeHebrewText(rawQuery);
  if (!normQuery) {
    return books.map((book) => ({ book, score: 1, matchHint: "" }));
  }
  const queryTokens = normQuery.split(" ").filter(Boolean);
  const fullPhraseSynonyms = SYNONYM_MAP.get(normQuery) || [];
  const coverageTargets = extractQueryCoverageTargets(rawQuery);
  const hasExplicitCoverageTarget = coverageTargets.some((t) => t.explicit);
  const results: ScoredMobileBook[] = [];
  const exactBarcodeResults: ScoredMobileBook[] = [];

  for (const book of books) {
    const normBarcode = normalizeHebrewText(book.barcode);
    if (normBarcode === normQuery) {
      exactBarcodeResults.push({ book, score: 1000, matchHint: "התאמת ברקוד מדויקת" });
      continue;
    }
    if (normBarcode.includes(normQuery)) {
      results.push({ book, score: 850, matchHint: "ברקוד" });
      continue;
    }
    const resolvedTitles = resolveBookTitles(book);
    const normTitles = resolvedTitles.map((t) => normalizeHebrewText(t)).filter(Boolean);
    const normTitle = normTitles.join(" ") || normalizeHebrewText(book.title);
    const normSetName = normalizeHebrewText(book.set_name || "");
    const normSubSeries = normalizeHebrewText(book.sub_series || "");
    const normCoverage = normalizeHebrewText(book.coverage_range || "");
    const resolvedAuthors = resolveBookAuthors(book);
    const normAuthors = resolvedAuthors.map((a) => normalizeHebrewText(a)).filter(Boolean);
    const normAuthor = normAuthors.join(" ") || normalizeHebrewText(book.author);
    const resolvedCategories = resolveBookCategories(book);
    const normCategories = resolvedCategories.map((c) => normalizeHebrewText(c)).filter(Boolean);
    const normCategory = normCategories.join(" ") || normalizeHebrewText(book.category);
    const normVolume = normalizeHebrewText(book.volume);
    const normPublisher = normalizeHebrewText(book.publisher);
    const normPubYear = normalizeHebrewText(book.pub_year || "");
    const normEdition = normalizeHebrewText(book.edition || "");
    const normNotes = normalizeHebrewText(book.notes);
    const parsedTags = (book.tags || []).map((t) => normalizeHebrewText(String(t))).filter(Boolean);

    const combinedText = [
      normTitle,
      normSetName,
      normSubSeries,
      normCoverage,
      normAuthor,
      normVolume,
      normPublisher,
      normPubYear,
      normEdition,
      normCategory,
      parsedTags.join(" "),
      normNotes,
      normalizeHebrewText(book.normalized_search || ""),
    ].join(" ");
    const combinedWords = Array.from(new Set(combinedText.split(" ").filter(Boolean)));
    const combinedSkeletons = combinedWords.map(skeletonHebrew);

    let totalScore = 0;
    let matchedTokens = 0;
    let hint = "";
    const unmatchedTokens: string[] = [];

    if (normTitle.includes(normQuery)) {
      totalScore += 300;
      hint = "שם ספר";
    } else if (normSetName && normSetName.includes(normQuery)) {
      totalScore += 270;
      hint = "שם סט";
    } else if (normSubSeries && normSubSeries.includes(normQuery)) {
      totalScore += 260;
      hint = "תת-סדרה";
    } else if (normAuthors.some((na) => na.includes(normQuery)) || normAuthor.includes(normQuery)) {
      totalScore += 240;
      hint = "מחבר";
    } else if (fullPhraseSynonyms.some((syn) => combinedText.includes(syn))) {
      totalScore += 220;
      hint = "כינוי / ר״ת תורניים";
    }

    for (const token of queryTokens) {
      const tokenSyns = SYNONYM_MAP.get(token) || [];
      const tokenSkel = skeletonHebrew(token);
      if (normTitle.includes(token)) {
        totalScore += 100;
        matchedTokens++;
        if (!hint) hint = "שם ספר";
      } else if (normSetName && normSetName.includes(token)) {
        totalScore += 90;
        matchedTokens++;
        if (!hint) hint = "שם סט";
      } else if (normSubSeries && normSubSeries.includes(token)) {
        totalScore += 90;
        matchedTokens++;
        if (!hint) hint = "תת-סדרה";
      } else if (
        normAuthors.some((na) => na.includes(token)) ||
        normAuthor.includes(token) ||
        normCategory.includes(token) ||
        normVolume.includes(token) ||
        normCoverage.includes(token) ||
        normPublisher.includes(token) ||
        normPubYear.includes(token) ||
        normEdition.includes(token)
      ) {
        totalScore += 80;
        matchedTokens++;
        if (!hint) hint = normCoverage.includes(token) ? "טווח סימנים/דפים" : "פרטי ספר";
      } else if (parsedTags.some((t) => t.includes(token))) {
        totalScore += 75;
        matchedTokens++;
        if (!hint) hint = "תגיות נושא";
      } else if (tokenSyns.some((syn) => combinedText.includes(syn))) {
        totalScore += 70;
        matchedTokens++;
        if (!hint) hint = "כינוי / ר״ת תורניים";
      } else if (normNotes.includes(token)) {
        totalScore += 55;
        matchedTokens++;
        if (!hint) hint = "הערות";
      } else if (
        tokenSkel.length >= 2 &&
        combinedSkeletons.some((sk) => sk === tokenSkel || (sk.length >= 3 && tokenSkel.length >= 3 && sk.includes(tokenSkel)))
      ) {
        totalScore += 50;
        matchedTokens++;
        if (!hint) hint = "כתיב מלא/חסר";
      } else if (token.length >= 3) {
        const maxDist = token.length >= 6 ? 2 : 1;
        let bestDist = 99;
        for (const w of combinedWords) {
          if (w.length < 3) continue;
          const d = damerauLevenshtein(token, w);
          if (d < bestDist) bestDist = d;
          if (bestDist === 1) break;
        }
        if (bestDist <= maxDist) {
          totalScore += bestDist === 1 ? 40 : 25;
          matchedTokens++;
          if (!hint) hint = "התאמה קרובה";
        } else {
          unmatchedTokens.push(token);
        }
      } else {
        unmatchedTokens.push(token);
      }
    }

    const rawVolStr = String(book.volume || "").trim();
    const hasVolDashRange = rawVolStr.split(/[-–—]+/).some((part, idx, arr) =>
      idx < arr.length - 1 && /\d$/.test(part.trimEnd()) && /^\d/.test(arr[idx + 1].trimStart())
    );
    const rawCoverageSource =
      String(book.coverage_range || "").trim() ||
      (/(?:סימנ|סימן|דפ|דף|פרק)/.test(rawVolStr) || hasVolDashRange ? rawVolStr : "");
    if (rawCoverageSource && coverageTargets.length > 0 && (hasExplicitCoverageTarget || unmatchedTokens.length > 0)) {
      const covMatch = matchCoverageRange(rawCoverageSource, coverageTargets);
      if (covMatch) {
        const markerWords = new Set(["סימנ", "סימנימ", "סי", "דפ", "דפימ", "פרק", "פרקימ", "עמוד", "עמ", "עד"]);
        let credited = 0;
        for (const ut of unmatchedTokens) {
          const utNum = parseHebrewOrArabicNumber(ut);
          if ((covMatch.explicit && markerWords.has(ut)) || (utNum > 0 && utNum === covMatch.value)) {
            credited++;
          }
        }
        if (covMatch.explicit || credited > 0) {
          matchedTokens = Math.min(queryTokens.length, matchedTokens + credited);
          totalScore += covMatch.explicit ? 180 : 125;
          hint = covMatch.hint;
        }
      }
    }

    if (matchedTokens === queryTokens.length || totalScore >= 220) {
      results.push({ book, score: totalScore, matchHint: hint });
    }
  }

  if (exactBarcodeResults.length > 0) {
    return exactBarcodeResults;
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const setA = String(a.book.set_name || "").trim().toLowerCase();
    const setB = String(b.book.set_name || "").trim().toLowerCase();
    if (setA && setA === setB) {
      return compareSetBooks(a.book, b.book);
    }
    return compareHebrewStrings(a.book.title, b.book.title);
  });
  return results;
}

export function compareCatalogBooks(
  a: BookDoc,
  b: BookDoc,
  customRules?: VolumeNotationRule[]
): number {
  const sa = String(a.set_name || "").trim();
  const sb = String(b.set_name || "").trim();
  const groupA = sa || String(a.title || "").trim();
  const groupB = sb || String(b.title || "").trim();
  const grpCmp = compareHebrewStrings(groupA, groupB);
  if (grpCmp !== 0) return grpCmp;
  return compareSetBooks(a, b, customRules);
}

export {
  hebrewGematriya,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  compareSetBooks,
  compareSetBooksByVolume,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
};

export interface MobileSetVolumeGroup {
  groupKey: string;
  volumeLabel: string;
  rawVolume: string;
  hasExplicitVolume: boolean;
  subSeriesLabel: string;
  minGlobalNumber: number | null;
  minGlobalEnd: number | null;
  globalRangeLabel: string;
  coverageSummary: string;
  books: BookDoc[];
  totalCopies: number;
  availableCount: number;
  loanedCount: number;
  otherCount: number;
  locationSummary: string;
}

export interface MobileSetSubSeriesSection {
  subSeriesLabel: string;
  volumes: MobileSetVolumeGroup[];
  totalBooks: number;
}

export function groupMobileSetVolumes(
  books: BookDoc[],
  customRules?: VolumeNotationRule[]
): MobileSetVolumeGroup[] {
  const map = new Map<string, BookDoc[]>();
  for (const b of books) {
    const sub = String(b.sub_series || "").trim();
    const suppress = shouldSuppressSingleVolumeLabel(b, books);
    const rawVol = String(b.volume || "").trim();
    const volKey = suppress ? "__single__" : rawVol;
    const gRange = normalizeGlobalNumberRange(b.set_global_number, b.set_global_end);
    const gnStartKey = gRange ? String(gRange.start) : "";
    const gnEndKey = gRange?.end != null ? String(gRange.end) : "";
    const key = `${sub}\u0001${volKey}\u0001${gnStartKey}\u0001${gnEndKey}`;
    const arr = map.get(key) || [];
    arr.push(b);
    map.set(key, arr);
  }
  const groups: MobileSetVolumeGroup[] = [];
  for (const [groupKey, list] of map.entries()) {
    const sortedList = [...list].sort((a, b) => compareSetBooks(a, b, customRules));
    const rep = sortedList[0];
    const suppress = shouldSuppressSingleVolumeLabel(rep, books);
    const rawVolume = suppress ? "" : String(rep.volume || "").trim();
    const hasExplicitVolume = Boolean(rawVolume);
    const subSeriesLabel = String(rep.sub_series || "").trim();
    const globalRanges = sortedList
      .map((x) => normalizeGlobalNumberRange(x.set_global_number, x.set_global_end))
      .filter((r): r is GlobalNumberRange => r != null);
    globalRanges.sort((a, b) => a.start - b.start || (a.end ?? a.start) - (b.end ?? b.start));
    const firstRange = globalRanges[0] ?? null;
    const minGlobalNumber = firstRange ? firstRange.start : null;
    const minGlobalEnd = firstRange ? firstRange.end : null;
    const globalRangeLabel = formatHebrewGlobalRange(minGlobalNumber, minGlobalEnd);
    const volumeLabel = suppress
      ? (subSeriesLabel || (globalRangeLabel ? `כרך ${globalRangeLabel}` : String(rep.title || "").trim() || "ספר יחיד"))
      : (rawVolume || (globalRangeLabel ? `כרך ${globalRangeLabel}` : "ללא ציון כרך"));
    const covs = Array.from(new Set(sortedList.map((x) => String(x.coverage_range || "").trim()).filter(Boolean)));
    const availableCount = sortedList.filter((x) => x.status === "available").length;
    const loanedCount = sortedList.filter((x) => x.status === "loaned").length;
    const otherCount = sortedList.length - availableCount - loanedCount;
    const locs = Array.from(
      new Set(
        sortedList
          .filter((x) => x.cabinet_code)
          .map((x) => `ארון ${x.cabinet_code}${x.shelf_number ? ` מדף ${x.shelf_number}` : ""}`)
      )
    );
    groups.push({
      groupKey,
      volumeLabel,
      rawVolume,
      hasExplicitVolume,
      subSeriesLabel,
      minGlobalNumber,
      minGlobalEnd,
      globalRangeLabel,
      coverageSummary: covs.join(" · "),
      books: sortedList,
      totalCopies: sortedList.length,
      availableCount,
      loanedCount,
      otherCount,
      locationSummary: locs.length > 0 ? locs.join(" / ") : "לא שויך",
    });
  }
  groups.sort((a, b) =>
    compareSetBooks(
      {
        volume: a.rawVolume,
        sub_series: a.subSeriesLabel,
        set_global_number: a.minGlobalNumber,
        set_global_end: a.minGlobalEnd,
        title: a.books[0]?.title,
        barcode: a.books[0]?.barcode,
      },
      {
        volume: b.rawVolume,
        sub_series: b.subSeriesLabel,
        set_global_number: b.minGlobalNumber,
        set_global_end: b.minGlobalEnd,
        title: b.books[0]?.title,
        barcode: b.books[0]?.barcode,
      },
      customRules
    )
  );
  return groups;
}

export function groupMobileSetBySubSeries(
  books: BookDoc[],
  customRules?: VolumeNotationRule[]
): MobileSetSubSeriesSection[] {
  const volumes = groupMobileSetVolumes(books, customRules);
  const bySub = new Map<string, MobileSetVolumeGroup[]>();
  for (const v of volumes) {
    const key = v.subSeriesLabel || "";
    const arr = bySub.get(key) || [];
    arr.push(v);
    bySub.set(key, arr);
  }
  const sections: MobileSetSubSeriesSection[] = [];
  for (const [subSeriesLabel, vols] of bySub.entries()) {
    const totalBooks = vols.reduce((acc, g) => acc + g.totalCopies, 0);
    sections.push({ subSeriesLabel, volumes: vols, totalBooks });
  }
  const getSectionMinGlobal = (sec: MobileSetSubSeriesSection): { start: number | null; end: number | null } => {
    let best: { start: number; end: number | null } | null = null;
    for (const v of sec.volumes) {
      if (v.minGlobalNumber == null || v.minGlobalNumber <= 0) continue;
      if (
        !best ||
        v.minGlobalNumber < best.start ||
        (v.minGlobalNumber === best.start && (v.minGlobalEnd ?? v.minGlobalNumber) < (best.end ?? best.start))
      ) {
        best = { start: v.minGlobalNumber, end: v.minGlobalEnd };
      }
    }
    return best ?? { start: null, end: null };
  };
  const refineSederRank = (label: string, firstVol?: string) => {
    const r = label ? torahSubSeriesRank(label) : 999999;
    if (r >= 10000 && r <= 20000 && r % 2000 === 0 && firstVol) {
      const vr = torahSubSeriesRank(firstVol);
      if (vr < 999999) return vr;
    }
    return r;
  };
  sections.sort((a, b) => {
    const ga = getSectionMinGlobal(a);
    const gb = getSectionMinGlobal(b);
    if (ga.start != null && gb.start != null) {
      if (ga.start !== gb.start) return ga.start - gb.start;
      const ea = ga.end ?? ga.start;
      const eb = gb.end ?? gb.start;
      if (ea !== eb) return ea - eb;
    } else if (ga.start != null && gb.start == null) {
      return -1;
    } else if (ga.start == null && gb.start != null) {
      return 1;
    }
    const ra = refineSederRank(a.subSeriesLabel, a.volumes[0]?.rawVolume || a.volumes[0]?.volumeLabel);
    const rb = refineSederRank(b.subSeriesLabel, b.volumes[0]?.rawVolume || b.volumes[0]?.volumeLabel);
    if (ra !== rb) return ra - rb;
    if (!a.subSeriesLabel && b.subSeriesLabel) return 1;
    if (a.subSeriesLabel && !b.subSeriesLabel) return -1;
    const subVolCmp = torahNaturalVolumeRank(a.subSeriesLabel, customRules) - torahNaturalVolumeRank(b.subSeriesLabel, customRules);
    if (subVolCmp !== 0) return subVolCmp;
    return compareHebrewStrings(a.subSeriesLabel, b.subSeriesLabel);
  });
  return sections;
}
