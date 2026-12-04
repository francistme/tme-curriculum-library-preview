# TME Curriculum Resource Library — Boss/Team Cloudflare Preview

This is a **static** GitHub + Cloudflare Pages preview. Do not use Google Apps Script for this version.

## Contents
- `index.html`: complete HTML/CSS/JavaScript site. No npm, bundler, Node, or build command needed.
- `_headers`: basic response security headers for Pages.
- `.gitignore`: excludes unnecessary local files.

## Publish using GitHub and Cloudflare Pages (no CMD)
1. Create a new **private** GitHub repository (for example `tme-curriculum-library-preview`).
2. In the repository's **Add file → Upload files** interface, upload `index.html` and `_headers` (optionally README.md) from this folder and Commit changes. **Do not upload the ZIP itself.**
3. In Cloudflare, go to **Workers & Pages → Create application → Pages → Connect to Git** (UI naming can vary). Choose the GitHub repo.
4. Framework preset: **None**; build command: **leave empty**; build output directory: **/** (repository root; some UI versions accept `.`). Production branch: `main`.
5. Deploy and open the supplied `*.pages.dev` URL. Subsequent GitHub changes automatically redeploy.

## Privacy — important
**Private GitHub repositories do NOT make Cloudflare Pages private.** The main Pages URL is publicly reachable by default. This preview references nine genuine Google Drive curriculum PDFs and includes selected excerpts embedded in the page source. Before sharing, obtain your organization's permission and restrict the full Pages hostname using **Cloudflare Access** to allow only the intended reviewers. Protecting *preview deployments* alone does not protect the main `project.pages.dev` URL. Alternatively replace the demo data with synthetic records before publishing publicly. The `noindex` meta tag is not an access control.

## Scope / limitations
- Nine actual TME source records only — not the full catalog.
- Page excerpts are selected, reformatted text, not complete PDFs.
- Original PDFs link to Google Drive; embedding may be affected by Drive permissions/browser policies.
- Original PDF annotation is a temporary viewport overlay; it does not track pages when scrolling the Drive iframe.
- Annotations are local browser state and never saved back to Google Drive.
- Screen recording must be tested in the deployed browser and may require permissions.
- Book-cover treatment is default, but all six card treatments remain available for design review.

## Next phase after visual sign-off
Replace static sample data with the audited, access-controlled catalog integration on the proper Cloudflare backend; verify permissions/rights before broader release; implement native PDF rendering for page-specific annotations.
