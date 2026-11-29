# Code account ownership and legacy recovery — C1

## Scope

C1 binds Code files and pending work to the account that created or downloaded
them. It changes the local Code storage and account lifecycle in `js/wf-code.js`.
It does not install a production database migration or enable pilot board writes.
C2–C7 and the remaining goal, tree-diagram and reminder work are deferred.

## Storage and account behavior

- IndexedDB database `wf-code` advances to version 2. The original `snips` store
  remains untouched: its records are not normalized, deleted, uploaded or
  attributed to the next account that signs in.
- New account-bound records use `owned-snips`, keyed by `[owner, id]` with an
  `owner` index. The same file ID can exist independently for two accounts.
  File contents, saved versions, folders, tombstones and sync flags stay in
  their account's records. Pending uploads are reconstructed from that owner's
  unsynced records when its storage opens.
- Each account has its own in-memory files, upload queue and device-save state.
  Selection and expanded folders use account-specific local-storage keys.
  Switching accounts clears the visible file, search, history, sharing links
  and dialogs before displaying the next account's files.
- Cloud requests carry the captured owner's row/filter and session credential.
  Switching accounts aborts old requests where supported; generation checks
  reject stale responses, including after A → B → A. An interrupted upload
  remains pending for its original owner, even if the server committed before
  its reply was lost. Uploads remain serial.
- Signed-out users cannot open or add account-bound Code files. Signing out
  does not delete saved records or pending work. Offline access requires the
  app's existing saved session to identify the owner; it does not create an
  offline sign-in method. Reconnecting resumes eligible uploads for the active
  owner. Files over the existing 8 MB cloud limit remain device-only.
- A file picker or import already started by A keeps A's destination and owner
  if the user switches to B while files are being read. Completed reads are
  saved for A without appearing in B. If an account switch interrupts a
  duplicate decision, the import keeps both copies under A, giving the incoming
  file a distinct name. This continuation requires the current page to remain
  open; unread files are not a durable import job across page closure.

Previously cached legacy files stay separate from account files. **Earlier
Code files on this device** shows their count and offers the recovery export;
their individual contents are not merged into the account's file list. Existing
cloud files can be downloaded again for their confirmed owner; that does not
adopt or overwrite the legacy device records or their unsent differences.

## Recovery export and backup limits

Open **Code → Earlier Code files on this device → Download recovery backup**.
After explicit confirmation, the browser downloads
`weekly-focus-code-recovery.json`. Export reads the original `snips` records
without changing them or sending their contents to the cloud.

The JSON has format `weekly-focus-code-legacy-recovery`, version `1`, an export
timestamp, every original record and the original navigation values. Records
retain their available contents, `vers` history, unsynced/device-only flags,
folder relationships, tombstones and other stored fields. The
`navigation.selection` and `navigation.expanded` values preserve the original
`wfc_sel` and `wfc_openf` strings, including `null` when absent.

| Artifact | What it preserves | Limit |
| --- | --- | --- |
| Board JSON | Board entries, inventory, groups and metadata | Code's separate IndexedDB stores are outside its scope. |
| Code ZIP | Current file contents and folder paths selected for export | Does not preserve the full saved-version history, sync flags or upload queue. |
| Legacy recovery JSON | Original legacy records, including saved versions, unsynced/device-only state and old navigation | Covers `snips` only; it is not a full backup of `owned-snips` or transient in-memory work. |

The recovery JSON can be inspected offline in a text editor. Keep the original
download intact when extracting a copy of a file or an older version. There is
no automatic ownership adoption or restore/import command for this recovery
format in C1. Exporting does not prove ownership, complete a restore rehearsal
or make it safe to remove the original browser data. A reported device-save
failure also means a draft's durable preservation has not been established.

## Acceptance checklist

The synthetic browser fixture is `tests/code-ownership-browser.cjs`; the
`Code ownership` workflow runs it with the shipped Code module and real
IndexedDB. Record actual run results separately; this checklist is not a test
result or evidence of merge/deployment.

- [ ] Compare copied legacy records before/after initialization, account
  switching and export; retain an unsynced file, saved versions, a device-only
  file, a tombstone and navigation. Confirm no legacy upload.
- [ ] Exercise offline A → B → A and reload with colliding file IDs; keep each
  account's contents, versions and pending uploads separate.
- [ ] Hold session, device-save, upload, download and sharing responses across
  switching/sign-out; stale completions must not populate the next account or
  mark a newer draft synced.
- [ ] Hold an import read and a duplicate dialog across a switch; keep the
  incoming content with its initiating account and preserve both duplicates.
- [ ] Reconnect or refresh the same account's session; confirm its eligible
  pending uploads resume and device-only files remain local.

## Safe physical-device checks — pending

After the updated app is available, open it online on the installed Android
app and desktop. Leave existing files intact. If legacy records are present,
download their recovery JSON and inspect a copied export offline, including a
known saved version or unsent change. Use disposable text files in synthetic
test accounts for account-switch checks.

With a saved test session, disconnect, add a small test file and wait for the
device save to finish. Reopen the installed app offline and verify its content.
Reconnect, confirm its upload under the original test account, switch to the
other test account and confirm isolation, then switch back and verify the
original file and history. Do not sign out while offline as a way to test
offline reopening. Do not clear website data, delete IndexedDB, reinstall the
app or remove existing files as a recovery step.

Record the device, app version, account-switch sequence and observed results.
Browser fixtures and mobile-width screenshots do not establish physical-phone
acceptance. Legacy restore and broader board/Code/unsent-draft recovery still
need their separate rehearsals before production rollout.

## Local verification — 29 November 2026

| Check | Observed result |
| --- | --- |
| Node tests: Code queue/refresh, real vendored SDK credential dispatch, startup, task data/engine/outbox/revision/writer checks | 56 passed. |
| Standalone task-reminder identity checks | Passed. |
| C1 browser suite with real IndexedDB and synthetic accounts/cloud | 18 scenarios passed, including expired-session offline reopening and explicit sign-out. |
| Existing startup browser suite | 14 scenarios passed, including the shipped SDK, service worker and offline saved-session reopen. |
| Existing `code-browser.cjs` | Still stops at the previously documented C2 `page.click('[data-parent]')` after offline reload. Preceding upload/retry/offline-save checks passed; reconnect and ZIP assertions did not run. |
| JavaScript syntax and diff whitespace checks | Passed. |

The C1 fixture uses isolated synthetic accounts and intercepts all network
requests. The SDK credential test uses the shipped Supabase client with an
in-memory fetch adapter; it verifies that a request prepared for A retains A's
credential when the shared client's later session lookup returns B.

The first local startup-browser run stopped while capturing a screenshot
because font loading did not settle. The complete rerun passed with
`PW_TEST_SCREENSHOT_NO_FONTS_READY=1`; app assertions were unchanged. A cached
Playwright Chromium executable was used because the local `/usr/bin/chromium`
wrapper's target was unavailable. These local results do not claim hosted
deployment or physical-device acceptance. The dedicated `Code ownership`
workflow runs the three Code Node tests and the C1 browser suite on pull requests.
