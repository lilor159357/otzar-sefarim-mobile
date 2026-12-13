# Otzar Sefarim Mobile — Agent Guidelines

## Architecture & Shared Code Rules
- **Cloud Build Mandate**: Perform heavy Android APK / Gradle builds EXCLUSIVELY in GitHub Actions (`.github/workflows/build-apk.yml`) and NEVER locally on the PC.
- **Shared Modules**: Domain logic in `shared/torah/` and strings in `shared/strings/dictionary.ts` MUST stay synchronized with `C:\OtzarSefarim\shared\`.
- **Fast Local Checks (Mandatory after changes)**:
  1. `npx tsc --noEmit` — verify zero TypeScript errors.
  2. `npm run build` — verify Vite production bundle compiles cleanly.

## Release Notes / "What's New" Rule (Mandatory for Releases)
- **NEVER bump, tag, or push a release (`v*.*.*`) without writing real Hebrew release notes first**:
  1. Prepend a `## מה חדש בגרסה X.Y.Z` section at the top of `RELEASE_NOTES.md` with clear, user-friendly Hebrew bullet points summarizing every new feature, fix, and UI improvement in that version.
  2. Verify extraction locally before tagging by running `GITHUB_REF_NAME=vX.Y.Z node scripts/extract-release-notes.mjs` and confirming `release/CURRENT_RELEASE_NOTES.md` contains the section (and clean up `release/` afterwards if needed; it is gitignored).
