# Tutor Me Education — Virtual Library & Teaching Studio (Phase 6)

**Release workflow:** develop and test on `phase-6-staging`; `main` is the official production branch. Do not promote to production before the release owner's acceptance test and authorization.

## Project layout

- `public/index.html` — homepage, library discovery and grouped resource directory.
- `public/reader/index.html` — original PDF reader, annotation and presentation, local import/export.
- `public/studio/index.html` — standalone whiteboard and teaching tools.
- `public/vendor/pdfjs/` — pinned PDF.js 6.5.438 legacy browser build, matching worker and support assets, license files. Do not mix versions.
- `worker/index.mjs` — read-only Google OAuth, catalogue and PDF endpoints.
- `worker/catalog.mjs` — schema, allowlisted URLs, publication status and duplicate filtering.
- `tests/` — automated regression tests. Run `npm test` from the repository root (Node 24 recommended).
- `wrangler.toml` — Worker entry point and static assets directory. Production defaults to private preview until intentionally configured; the named staging hostname is public QA.
- Legacy root `studio/` and `assets/` are historical, not part of the Worker static assets directory. Do not use them for the active interface.

## Runtime and secrets

Use a dedicated organization-authorized, read-only Google service account with Viewer access only to authorized curriculum. Enable Sheets, Drive and Docs APIs as needed. Configure encrypted Worker **runtime** secrets, not build variables:

- `GOOGLE_SERVICE_ACCOUNT_JSON`
- `SHEET_ID`
- `MASTERFILE_ID` (private review only)
- `PREVIEW_TOKEN` (private preview only)

Never commit credentials. Staging and production bindings are separate. The public repository must not contain real catalog exports, curriculum PDFs, secret values or keys. Keep the existing `[previews.vars]` and production branch setting; do not use a production deploy command for staging.

## Publication and PDF policy

The `Website Card Data` tab is the source of truth. Both public modes now publish existing candidate and explicitly approved statuses with recognized, validated source identities. Hidden duplicate, blank and unknown statuses are excluded. Use a distinct nonpublic status to hold a future record from publication; confirm authorization before listing resources. Metadata is not proof that any given PDF is downloadable.

The Worker checks catalog membership, PDF type, Google download capability, known size (80 MiB maximum), anonymous download / verified public sharing, and actual response signature and size. It does not proxy arbitrary Drive IDs. Google API requests have per-request deadlines. Original-source and local-upload fallbacks remain. The protected review endpoint is not exposed in public QA or production. No sharing changes are performed.

The reader uses PDF.js canvas rendering without a scripting viewer. Its hashed Content Security Policy blocks arbitrary inline JavaScript/eval; WebAssembly and same-origin modules remain permitted. Regenerate its inline script SHA-256 hash when updating JavaScript. The current PDF.js version addresses the upstream advisory GHSA-hq66-cqwq-w95j; keep it updated after regression testing.

## QA and deployment

1. Run `npm test`. Check fresh browser catalog, PDF opens and denied resources, search/filter/version/language, reader/Studio, presentation, export, local storage and mobile gestures.
2. Commit approved fixes to the staging branch (or merge a tested staging-only candidate PR). Confirm Cloudflare preview build and test the named staging URL.
3. Obtain the release owner's physical phone/desktop sign-off and confirm curriculum distribution authorization.
4. Configure the production runtime bindings and `RELEASE_MODE = "production"` deliberately, preserving staging independence; merge into `main` only after approval. Confirm production health, catalog count and sample file opens.
5. For regression, use the previous known-good Cloudflare production deployment and a GitHub revert rather than force-pushing or deleting branches. Google source changes require separate rollback.

Workspaces, favorites and annotations are stored in the browser on that device and origin; export editable backups before switching devices or clearing browser data. Never enter confidential learner data in shared-browser workspaces.

Upstream advisory: https://github.com/mozilla/pdf.js/security/advisories/GHSA-hq66-cqwq-w95j
