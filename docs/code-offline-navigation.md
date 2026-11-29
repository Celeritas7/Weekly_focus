# C2 — Code offline folder navigation

## Reopen contract

On phone layouts (width <= 760 px), opening a file selects its actual
containing folder. Closing the file viewer returns to that folder, clearing
any global search. Reopening Code with a saved file selection opens its
containing folder's listing, not the file viewer. Reopening with only a folder
selected restores that folder; explicitly going to the root keeps the root.
Invalid or missing local folders fall back to the root. Desktop continues to
restore a valid selected file. Selection is resolved against the active
account's own loaded records only. Legacy unassigned navigation and records
are untouched; no changes to uploads, authentication, history or ZIP format.

The earlier mobile fixture opened a nested imported file while its selected
folder remained root, then expected a parent Back button after reload.
C2 aligns the actual interface with the specified reopen behavior, rather
than just deleting the failing assertion.

## Acceptance

The existing `tests/code-browser.cjs` retains serial upload, retry delay,
and saved/confirmed count checks. It now checks actual offline browser state,
a two-level imported folder, file contents and complete IndexedDB preservation,
parent navigation, selected folder and explicit-root reopening, search return,
exact ZIP paths and file bytes before and after reconnect, original owner's
successful folder/file writes, and desktop file reopen. The synthetic cloud
log persists across reloads, no production service is contacted, and C1's
ownership suite remains enabled separately.

The Code ownership workflow runs both browser suites with Playwright 1.64.0.
The initial branch-only [run 46227168585](https://github.com/Celeritas7/Weekly_focus/actions/runs/46227168585)
passed all 19 C1 browser scenarios, the three Code Node tests, and all C2
navigation, reconnect and ZIP checks at `9d6578b`. The temporary branch
push trigger was removed after C1 merged; normal pull-request and main
checks apply. The final PR must be verified on its own current head.

## Release boundary

C2 only; C3–C7, tree and other features remain deferred. App asset version
v172 invalidates the old cached shell without clearing IndexedDB or saved
sessions. Physical Android/iPad and hosted-production testing remain separate.
No production database migration, production records, or writer activation.
