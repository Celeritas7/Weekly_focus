# A2B-8 — Enrolled Roadmap and Command Centre writers

Baseline v194, PR #110. Extends the disposable activation fixture and the
existing opt-in preview; no production writer is mounted.

## Roadmap
- The owner-scoped source observation returns its board/item/subtask,
  observed entry revision and enrollment epoch. A request must carry its
  original `observed_revision` and `enrollment_epoch`; missing versions,
  mismatched scope, retained local work and stale revisions defer.
- The existing hub handler delegates only when the explicit seeded
  adapter is present. The server verifies the exact immutable request in
  the synthetic trusted inbox, then uses the existing flat task writer
  and its board lock. The Roadmap receipt namespace is inaccessible to
  ordinary task commands. Commit/replay yields the original receipt
  timestamp; the hub acknowledges only the confirmed reply. Refreshes
  read current state rather than paint an old committed payload.
- No arbitrary payload, private request reason, shared-source or nested
  task mutation. The legacy live sender currently lacks these revision
  fields; no automatic rebase or live contract change is proposed here.

## Command Centre
- The synthetic bridge login is bound server-side to one owner, board
  and epoch. It reads only task identity/revision, team revision and the
  current/desired flag. Ordinary clients cannot invoke the bridge RPC
  or provide an arbitrary owner or authoritative team.
- The narrow writer changes only `ccActive`, preserving notes, tasks,
  provenance and extensions. Both entry and team revisions are checked.
  Conflict rereads both; a fresh read verifies the current flag after
  commit or replay. Board closure and old epochs are fenced.
- The shipped bridge has an explicit preview path; it does not fall back
  to copied-payload writes. Priority feed, nudge and CC settings behavior
  on the existing production path is unchanged.

## Acceptance and limits
The existing CI runs PostgreSQL authorization, replay, contention and
lifecycle tests, plus Chromium with the real WF hub-consumer and bridge
entry point. Hub delivery and CC authority are synthetic test-host shims,
not live services. The trusted bridge credential must never be shipped
to a browser; hosted gateway/contract qualification and combined
application mounting remain A2B-10/A2B-11. No external Roadmap repository
change, live database write, enrollment, build bump, PC work or automatic
merge. Nested/recurring checklist integration remains A2B-9.
