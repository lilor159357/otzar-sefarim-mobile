import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(__dirname, "..");
const siblingDesktop = path.resolve(mobileRoot, "..", "OtzarSefarim");

const mobileFile = path.join(mobileRoot, "shared", "torah", "bookDisplayLayout.ts");
const desktopFile = path.join(siblingDesktop, "shared", "torah", "bookDisplayLayout.ts");

if (!fs.existsSync(mobileFile)) {
  console.error("[check-display-layout-parity] Missing mobile file:", mobileFile);
  process.exit(1);
}

if (!fs.existsSync(desktopFile)) {
  console.log("[check-display-layout-parity] Sibling desktop repo not present (e.g. cloud CI); skipping parity check.");
  process.exit(0);
}

const marker = "export type DisplayFieldKey =";
const normalize = (txt) => txt.replace(/\r\n/g, "\n");
const mobileRaw = normalize(fs.readFileSync(mobileFile, "utf8"));
const desktopRaw = normalize(fs.readFileSync(desktopFile, "utf8"));

const mIdx = mobileRaw.indexOf(marker);
const dIdx = desktopRaw.indexOf(marker);
if (mIdx < 0 || dIdx < 0) {
  console.error("[check-display-layout-parity] Marker not found:", marker);
  process.exit(1);
}

const mBody = mobileRaw.slice(mIdx);
const dBody = desktopRaw.slice(dIdx);

if (mBody !== dBody) {
  const mLines = mBody.split("\n");
  const dLines = dBody.split("\n");
  const maxLen = Math.max(mLines.length, dLines.length);
  for (let i = 0; i < maxLen; i++) {
    if (mLines[i] !== dLines[i]) {
      console.error(`[check-display-layout-parity] MISMATCH at body line ${i + 1}:`);
      console.error(`  Desktop: ${JSON.stringify(dLines[i] ?? "<EOF>")}`);
      console.error(`  Mobile : ${JSON.stringify(mLines[i] ?? "<EOF>")}`);
      break;
    }
  }
  process.exit(1);
}

console.log(`[check-display-layout-parity] OK — bookDisplayLayout.ts matches 100% between Desktop and Mobile (${mBody.split("\n").length} lines).`);
