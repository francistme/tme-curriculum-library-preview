# Tutor Me Education — Virtual Library (staging build)

**Status: private QA only.** This package preserves the approved Phase 5 homepage, its version/language switches, the teaching reader and original standalone Studio. The reader and Studio are separate pages within one Cloudflare Worker project. It is not deployed. Do not replace the live repository or change release mode until the administrator checks the configuration.

## What's included
- `public/index.html` — catalog homepage, fetches verified catalog metadata through `/api/catalog`.
- `public/studio/index.html` — unchanged approved standalone Teaching Studio.
- `public/reader/index.html` — PDF reader with the approved tools, loads the actual original PDF via the Worker; local upload fallback remains. No sample document or draft catalog is committed.
- `public/vendor/pdfjs/` — bundled PDF.js, worker, fonts, CMaps, WASM and upstream license.
- `worker/index.mjs` — Google OAuth, private QA access code, catalog and PDF endpoints; `worker/catalog.mjs` — source parsing, release gate and linked-document inventory.
- `tests/release.test.mjs` — isolated tests of catalog, authentication, access checks and source review. Run `npm test`.
- `wrangler.toml` — existing Worker name and non-sensitive configuration; `RELEASE_MODE = "preview"` is intentional.

## 1. Confirm hosting before uploading

This uses Workers with static assets, matching the original v0.1 Worker handoff. If your current Cloudflare project is **Pages**, stop before changing its build settings; we should adapt the deployment to the existing project rather than replace or create another live site. Keep the existing GitHub code/branch as a backup. Use a **new staging branch and private staging deployment** first; do not deploy on the production branch. The provided Cloudflare dashboard confirms the existing Worker name is `tme-curriculum-library-preview` and the connected GitHub repository is `francistme/tme-curriculum-library-preview`. The Wrangler name now matches. The dashboard confirms root /, production branch main, and preview builds enabled with npx wrangler preview. Use phase-6-staging only. The explicit previews.vars block and Wrangler >=4.135.0 support Worker Previews. Do not change production settings or switch preview models without approval.

## 2. Google configuration (administrator only)

Use a dedicated service account approved by your organization. Enable the Google Sheets API, Drive API and Docs API in its project. Grant it **Viewer** access to the working catalog and Masterfile only, and only the curriculum PDF files/folders that the organization authorizes for this platform. Never grant domain-wide delegation, Editor access or blanket Drive access. PDF access fails closed if metadata cannot confirm anyone-link access and download capability. It does not change Drive permissions.

Keep the credentials JSON only in Cloudflare encrypted secret `GOOGLE_SERVICE_ACCOUNT_JSON`. Set a long random QA access code in encrypted secret `PREVIEW_TOKEN`. Neither value belongs in GitHub, HTML, a public sheet or a ChatGPT message. Use Cloudflare Access/rate limiting on a staging domain when appropriate for internal review. The QA code is shared privately only with authorized reviewers; tutors don't need accounts in production.

Also set the working catalog spreadsheet ID as secret `SHEET_ID` and curriculum Masterfile document ID as secret `MASTERFILE_ID`. The repository is public; these source IDs are intentionally absent from this package. Set all four secrets in Cloudflare Settings > Variables and secrets > Previews Base (not build variables or Production); existing previews need their own secrets updated if created before the base secrets were set. For local testing copy `.dev.vars.example` to `.dev.vars` and fill it locally without committing it. `npm install`, `npm test`, then `npm run dev`. Production deployment is intentionally not performed by this package.

## 3. Private end-to-end QA

Visit the staging URL and enter the QA code. Open the Kindergarten English Abridged ELA Pre-Assessment. Clicking **Open reader** should automatically fetch the original PDF without a separate download. Draw on page one, go to another page, return, zoom, present, use sticky notes, timers and photos, and export an annotated page. Check original-link fallback and actual PDF loading under the deployed credentials. Verify that restricted/removed source records fail closed. Test on a fresh browser and mobile.

The QA preview code protects all static assets and API routes; an unauthenticated caller can't fetch the draft catalog. No draft records are included as a fallback. /api/health is gated in preview. Production only returns records whose Website display status is exactly **Approved for tutor release** and whose source URL is recognized. PDF endpoint additionally checks approved/catalog membership, file type, download capability and anyone permission, plus an 80 MB size limit. Link sharing restrictions/resource keys or Google permission metadata can still prevent opening; then show the original-link/local-upload fallback. The Worker never retrieves arbitrary file IDs.

## 4. Sync and approval

The **Website Card Data** tab is authoritative for catalog metadata. The homepage loads it on entry, and refreshes every five minutes while the library is visible. The Worker caches catalog reads for at most 60 seconds. Changes to this tab do not require a redeploy. A private QA-only comparison of direct links in the Masterfile against IDs in the working catalog is available at `/api/masterfile-review`, and a link/count appears in the preview after catalog refresh. This is a read-only comparison; it does not inspect nested folder contents, rewrite the Masterfile, automatically classify new sources, or approve them. Review newly discovered links, create/update their catalog rows with validated metadata, then set the release status only after rights and access checks. Removing or changing approvals updates production on the next refresh. PDF availability is checked again whenever a PDF is requested. No unreviewed link is automatically published.

The current connected-sheet check found 771 data rows and 498 deduplicated candidate source identities; **zero rows marked Approved for tutor release**. Do not switch to production until the owner approves the intended resources and checks authorization. Opening a file through a connected user account is not proof that every tutor can access it or that redistribution is authorized.

## 5. Deploy only after staging approval

Use the connected GitHub branch phase-6-staging to trigger a preview build, or npm run preview with authorized Cloudflare access. Do not run npm run deploy: that targets production. After end-to-end QA, approve release statuses, verify fresh-browser access and switch to production only with explicit owner approval. Use the existing GitHub integration/repository and preserve rollback branch.

## Test scope

JS syntax and simulated backend routing/auth/share checks were tested locally; the live Google OAuth call, live Cloudflare deployment and full interactive browser behavior still require staging validation. The user-facing layout was preserved from the approved prototype. No credentials supplied or permissions changed; no real candidate catalog or curriculum PDF is bundled.
