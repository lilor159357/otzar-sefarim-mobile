import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { parseHebrewSpokenNumber } from "../../shared/torah/hebrewVoiceNumber.ts";

export type SpeechListenOutcome =
  | {
      ok: true;
      transcript: string;
      parsedNumber: number | null;
    }
  | {
      ok: false;
      reason: "unavailable" | "denied" | "cancelled" | "no_match";
      message: string;
    };

export async function listenHebrewNumberOnce(promptText?: string): Promise<SpeechListenOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const avail = await SpeechRecognition.available();
      if (!avail?.available) {
        return {
          ok: false,
          reason: "unavailable",
          message: "שירות זיהוי הדיבור במכשיר אינו זמין — ניתן להקליד מספר ידנית.",
        };
      }

      let perm = await SpeechRecognition.checkPermissions();
      if (perm.speechRecognition !== "granted") {
        perm = await SpeechRecognition.requestPermissions();
      }
      if (perm.speechRecognition !== "granted") {
        return {
          ok: false,
          reason: "denied",
          message: "הרשאת מיקרופון לא אושרה — ניתן להקליד את המידה ידנית.",
        };
      }

      const result = await SpeechRecognition.start({
        language: "he-IL",
        maxResults: 4,
        prompt: promptText || "אמור מידה במספרים (לדוגמה: תשעים וארבע וחצי)",
        popup: true,
        partialResults: false,
      });

      const matches = Array.isArray(result?.matches)
        ? result.matches.map((m) => String(m || "").trim()).filter(Boolean)
        : [];
      if (matches.length === 0) {
        return {
          ok: false,
          reason: "no_match",
          message: "לא זוהה דיבור ברור — נסה שוב או הקלד מספר.",
        };
      }

      for (const candidate of matches) {
        const parsed = parseHebrewSpokenNumber(candidate);
        if (parsed != null) {
          return {
            ok: true,
            transcript: candidate,
            parsedNumber: parsed,
          };
        }
      }

      return {
        ok: true,
        transcript: matches[0],
        parsedNumber: parseHebrewSpokenNumber(matches[0]),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || "");
      const low = msg.toLowerCase();
      if (low.includes("cancel") || low.includes("abort")) {
        return {
          ok: false,
          reason: "cancelled",
          message: "הקלטה בוטלה.",
        };
      }
      if (low.includes("permission") || low.includes("denied")) {
        return {
          ok: false,
          reason: "denied",
          message: "הרשאת מיקרופון לא אושרה — הקלד מספר ידנית.",
        };
      }
      return {
        ok: false,
        reason: "unavailable",
        message: "שירות זיהוי הדיבור אינו זמין כרגע — ניתן להקליד ידנית.",
      };
    }
  }

  // Browser / non-Capacitor Web Speech API fallback (desktop preview / Chrome)
  const w = window as unknown as {
    SpeechRecognition?: new () => any;
    webkitSpeechRecognition?: new () => any;
  };
  const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SpeechCtor) {
    return {
      ok: false,
      reason: "unavailable",
      message: "זיהוי דיבור אינו נתמך בדפדפן זה — הקלד את המידה ידנית.",
    };
  }

  return await new Promise<SpeechListenOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: SpeechListenOutcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };

    try {
      const rec = new SpeechCtor();
      rec.lang = "he-IL";
      rec.interimResults = false;
      rec.maxAlternatives = 4;

      rec.onresult = (event: any) => {
        const alternatives: string[] = [];
        const list = event?.results?.[0];
        if (list) {
          for (let i = 0; i < list.length; i++) {
            const tr = String(list[i]?.transcript || "").trim();
            if (tr) alternatives.push(tr);
          }
        }
        if (alternatives.length === 0) {
          finish({ ok: false, reason: "no_match", message: "לא זוהה מספר — הקלד ידנית." });
          return;
        }
        for (const candidate of alternatives) {
          const parsed = parseHebrewSpokenNumber(candidate);
          if (parsed != null) {
            finish({ ok: true, transcript: candidate, parsedNumber: parsed });
            return;
          }
        }
        finish({
          ok: true,
          transcript: alternatives[0],
          parsedNumber: parseHebrewSpokenNumber(alternatives[0]),
        });
      };

      rec.onerror = (event: any) => {
        const errCode = String(event?.error || "");
        if (errCode === "not-allowed" || errCode === "service-not-allowed") {
          finish({
            ok: false,
            reason: "denied",
            message: "הרשאת מיקרופון נדחתה — ניתן להקליד ידנית.",
          });
        } else if (errCode === "aborted") {
          finish({ ok: false, reason: "cancelled", message: "הקלטה בוטלה." });
        } else {
          finish({
            ok: false,
            reason: "unavailable",
            message: "זיהוי דיבור לא פעל — ניתן להקליד ידנית.",
          });
        }
      };

      rec.onend = () => {
        if (!settled) {
          finish({ ok: false, reason: "no_match", message: "לא נקלט קול — ניתן להקליד ידנית." });
        }
      };

      rec.start();
    } catch {
      finish({
        ok: false,
        reason: "unavailable",
        message: "זיהוי דיבור אינו זמין כרגע — ניתן להקליד ידנית.",
      });
    }
  });
}

export async function stopHebrewSpeechListening(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SpeechRecognition.stop();
  } catch {
    // ignore
  }
}
