# R2C — Roadmap publication consistency (v184)

## Reproduced checkpoint

R2B PR #92 was merged at `6045288b25cf39899290fb22be821b587b63c74c`
(v183). Its main checks and deployment passed, and there were no open PRs
when R2C began. R2C is one bounded correction; R2D/R2E and production
revision-writer activation are separate work.

Eight initial executable cases failed on that checkpoint before the source
was changed. They reproduced publication of an unconfirmed local edit, a
pending item deletion and automatic blank cleanup; stale scoped transport
replay; overlapping sends of different versions of one task; changing
deletion idempotency keys after an uncertain response; a malformed hub result
being marked accepted; and publication-history collisions when task IDs
contained the old `|` delimiter.

The cause had two parts. `rmSync()` derived outgoing content and inferred
absence from the optimistic `entries` map. Separately, automatic hub outbox
replay checked ownership but not whether the source task was confirmed.
The transport lock used a payload-dependent key, so different versions of
one address could overtake each other. Successful automatic replay also
removed transport records without durably updating Roadmap publication
history.

## Confirmed publication boundary

The outgoing `wf` → `rm` / `task.upsert` path now follows these rules:

1. Candidate item addresses come from the local board and scoped publication
   history. Since v223 planning content comes from one paged read of the
   board (see "Planning reads" below), using the captured account, board and
   bearer credential; before v223 it was one `rmRead()` per item. Local
   snapshots are never the publication payload or evidence of deletion.
2. An in-memory or durably stored ordinary task upsert/delete holds that
   item. Read-only/unsupported task formats, stale builds, source read
   failures and malformed stored evidence also hold publication. A failed
   source read is never interpreted as an absent row.
3. The transport revalidates every new send and every queued retry. It acquires
   a lane for the task's destination/kind/address before awaiting the fresh
   source read. An older queued live snapshot or deletion must still match
   the current confirmed projection to leave the device.
4. Immediately before the RPC, a synchronous guard rechecks scope, pending
   work, exact queued transport identity and the existing board-read fence.
   A local task confirmation or applied refresh during the read invalidates
   that attempt. The guard durably saves the confirmed source projection.
5. Only a recognized hub result (`pending`, `skipped` or `closed`, with a
   positive sequence) can be accepted. Persist its exact payload/hash in the
   originating scope before removing that exact transport record. A newer
   edit arriving during the RPC remains pending; the actual earlier
   acceptance is retained as history.

The validation and acceptance hooks are mandatory for this WF Roadmap path.
A new transport paired with an older app bundle holds task publications when
the hooks are missing. Cost publication keeps its existing contract.

## Planning reads (v223)

`rmSync()` used to read every task row separately on each 30-second tick,
about 100 requests, including in hidden tabs. It now works like this:

- A hidden tab does no planning. Showing the tab runs a tick at once.
- A paged list of `item_key` and `updated_at` is compared with the rows held
  in memory. Payloads are downloaded, in one paged query, only when that list
  differs, when nothing is held, or after an hour. Every key is compared
  because devices stamp `updated_at` themselves, and deletions must show.
- A read counts only when its exact row total is reached. A failed, short or
  inconsistent read holds the whole tick and never implies a deletion.
- Since v224 the kept rows are shared with the 15-second sync and the Command
  Centre bridge (`boardRows` in `js/weekly-focus-app.js`), so one change is
  normally downloaded once for all three. SQL that edits
  `weekly_focus_entries` by hand must also set `updated_at`; otherwise open
  apps may not see the edit for up to an hour.
- Planning only selects candidates. Rule 3 is unchanged: every send and every
  queued retry still reads its one task row fresh immediately beforehand.

## Durable evidence and stable deletion

The existing scoped `wf_rm_task_seen_v3:scope:<JSON [owner, board]>` cache
distinguishes two kinds of evidence:

- `source`: the exact projection verified from the authoritative task before
  an attempted send. It does not claim that Roadmap accepted the publication.
- `p` and `h`: the exact payload and hash positively accepted by the hub.

Saving `source` before the RPC preserves an address even if its first publish
reaches the hub and the response is lost. After reopening, a fresh read that
confirms the source disappeared can still produce a deletion. Saving accepted
`p`/`h` before transport dequeue covers automatic flush as well as direct sends.
Storage failure retains the original transport operation for an idempotent
retry. Each update merges fresh cache storage rather than replacing it with
a stale planner snapshot.

An explicit remote subtask tombstone publishes its confirmed projection.
For a missing item, missing subtask or now-blank title with previous scoped
evidence, the synthetic deletion derives from the latest proven source (or
older accepted history). Its clock is the previous safe integer plus one.
A prepared tombstone is reused exactly, including its clock and existing
payload-derived idempotency key, across retries and reopening. No new
`Date.now()` identity is generated on every retry. Without scoped evidence,
no synthetic deletion is invented. A live authoritative task always takes
precedence over an older queued tombstone.

New cache entries use JSON tuple keys for board/item/subtask identity. Valid
older scoped delimiter keys remain stored and readable; the tuple entry
takes precedence for the same address. This prevents separator collisions
without deleting historical records. The unqualified legacy queue and
publication cache remain untouched and are never treated as owned data.

Projection field types, flags, context arrays, safe clocks, address identity
and accepted hash/payload agreement are validated before use. Valid legacy
`t`/`title` projections remain supported. Malformed source, accepted history
or queue evidence is preserved and held for recovery rather than normalized
into a publication or replaced with empty data.

## Ordering and preservation

Within one page, an earlier publication finishes before another payload for
that address can be dispatched. The lane also covers a hub recreated after
an account/board transition. Other task addresses can proceed independently.
An old row whose scope became invalid remains in its originating queue; it
must pass the current source check on any later replay.

These changes do not alter the incoming C6 `task.done` / `task.skipped`
claim, exact-payload conditional update, commit-marker, immutable receipt or
acknowledgment protocol. R1D ordinary task coordination, R2A intent/clock
handling and recovery archives, and R2B confirmation checkpoints keep their
existing formats and writers. The publication cache contains projections,
not replacement task rows, and does not edit task history or offline drafts.

## Validation

`tests/roadmap-publication.cjs` executes the shipped publisher, validation
helpers, startup hook wiring and real scoped Akatsuki transport against
separate synthetic authoritative rows and local storage. Its 33 cases cover
the original failures and pending/durable edits, delayed source reads, newer
edits during acknowledgment, failed reads, unsupported formats, confirmation
fences, confirmed deletions, recreation, lost responses, reopening, storage
failures before/after acceptance, malformed results/evidence, scope changes,
legacy history, mixed bundles, automatic online flush and address ordering.

The Task foundation workflow includes the new suite alongside the existing
task, historical-week, C6/R1D/R2A/R2B, Focus-group and outbound ownership
regressions. Existing ownership fixtures now model the confirmation hooks
and await the actual dispatch when testing a late response. Run:

```sh
node --test tests/task-data.cjs tests/task-engine.cjs tests/week-history.cjs tests/roadmap-ack.cjs tests/roadmap-publication.cjs tests/focus-group-scope.cjs tests/outbound-ownership.cjs
node --test tests/startup.cjs tests/task-outbox.cjs tests/task-writers.cjs
node tests/task-reminders.cjs
node tests/startup-browser.cjs
```

The complete foundation suite has 157 tests; the startup/revision unit
suites have 19. All 14 local browser startup scenarios pass using the bundled
headless Chromium. This workspace's system Chromium wrapper lacks its
executable, and local screenshot capture uses
`PW_TEST_SCREENSHOT_NO_FONTS_READY=1` to avoid waiting for external fonts.
The repository browser tests and GitHub workflow retain their normal font
waits. Normal startup CI and both disposable PostgreSQL/browser/recovery
jobs must pass on the exact final PR head before manual merge.

## Remaining limits and handoff

- Fresh point reads add one request per publication attempt and retry.
  Offline task edits remain available; outward publication waits for cloud
  confirmation. At most 50 planned publications are attempted per tick.
- Source and accepted evidence use additional device storage. Stale or
  malformed queued publications remain preserved; there is no new pruning,
  dedicated recovery UI or separate publication-history export.
- The task read and hub publish are separate server operations. This client
  check does not make them an atomic cross-app transaction. Per-page lanes
  are not a server revision protocol, cross-device ordering or same-browser
  concurrent-tab protection. Old clients can still bypass these safeguards.
- Hosted cross-app integration and physical Android/iPad/desktop acceptance
  remain release gates. A passing isolated preview does not activate writers.
- After this PR is reviewed and manually merged, the next bounded phase is
  **R2D — Cost reply durability**: persist corresponding Wishlist changes
  before advancing purchase reply cursors. R2E and Review 1C follow separately.

No production data, policies, migrations, hosting settings or revision-aware
writer activation are changed by R2C. Production activation remains **NO-GO**.
