# TME Library releases

The installed app is online-only. No service worker or offline PDF caching is introduced.
The home screen displays the current version and release notes. The app checks for a
new build at startup, on focus/reconnect, and every three minutes while visible.
An open Reader or Studio never gets an update prompt or forced reload.

Before deploying a new user-facing build:
1. Edit `public/release.json`: assign a unique `build` (never reuse it), set the
   user-facing `version`, and describe the changes in `notes`.
2. Run `node scripts/sync-release.mjs` to synchronize the entry-page metadata and
   cache-bust the update assets. Commit the JSON and generated HTML together.
3. Run `npm test` and deploy to staging; verify the update prompt and retained teaching work.
4. Promote to production only after approval.

The updater compares build identifiers, including rollbacks. It does not download
curriculum files or change installed app identity. A new deployment is fetched on
normal reopening or when a tutor explicitly chooses Update now from Home/Library.
Later dismisses that build for the current open page; reopening checks again.
The browser controls installed app metadata and online availability.
