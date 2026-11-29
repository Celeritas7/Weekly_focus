# R2D — Cost reply durability (v185)

## Checkpoint and reproduction

R2C PR #93 was merged into main
`46e727839b910af0dd1ad365fde2f149f59569dc` (v184). There were no open PRs
when R2D began. Main's application and Pages checks passed. Its Vercel build
reported the build rate limit; the R2D PR's exact-head deployment result is
reported separately in the PR.

Before changing source, three executable regressions failed on that main:

1. All Wishlist persistence writes failed, but `akPollReplies()` still moved
   the scoped scalar cursor to reply 10. Cold reopening retained the old
   unchecked/sent wish, so the reply was skipped by later normal polls.
2. Replaying an already applied `logged` reply checked a wish that the user
   had manually reopened, despite its existing `ak.rseq` marker.
3. An earlier `akPush()` response arrived after an `approved` reply and
   replaced the newer decision with `sent` while retaining the reply marker.

`saveWish()` is not a durability acknowledgment: `save()` is a no-op, and
the board writer can retain changes in memory when local storage fails.
A successful board upload can also drain its queue before the debounced
cache save. R2D therefore preserves received replies independently of that
queue and cache.

## Durable reply boundary

Each authenticated owner/board has a new local journal:
`wf_ak_pr_replies_v1:scope:<JSON [owner, board]>`.
Its versioned envelope contains the scope, validated events and the cursor
covered by those events. One synchronous localStorage write persists the
complete next batch and its cursor before applying new Wishlist effects.

An event retains the exact source address, request identity, reply sequence,
reply payload, status, reply time and intended completion timestamp/field
absence. A repeated sequence must have the same immutable identity/content;
it reuses its original completion data. Invalid or conflicting batches do
not partially apply new events or advance the checkpoint.

Only after this write can the app apply the reply and mirror the cursor in
the existing scoped `wf_ak_pr_cursor`. The journal cursor is authoritative
for subsequent polls. A failed scalar-mirror write does not lose the reply
or restart from an unproven higher scalar value. A failed journal write
leaves the earlier checkpoint and scalar cursor intact.

On first upgrade, a scope with no journal reads retained hub replies from
zero. An older scalar cursor alone cannot prove that its Wishlist effects
survived. Existing per-request `ak.rseq` markers suppress already incorporated
decisions; replies previously skipped after a storage failure can be recovered.
The old scalar value is retained until the durable cursor catches up or
passes it. Unqualified legacy keys remain untouched.

Malformed, unreadable, empty or newer-format journal/cursor evidence remains
unchanged and holds processing for recovery. Valid but unrecognized status
payloads are retained in the journal without changing Wishlist fields,
preserving the existing route behavior and the source information needed
for later handling.

## Replay and request ownership

Replay runs after local cache, HELD and outbox overlays, and after the complete
cloud board merge. A reply applies only to one uniquely matching outgoing
request in the same owner/board. Its `akReqId()` includes the resend revision.
Missing/deleted wishes, replacement requests, ambiguous imported identities,
explicit ownership mismatches and malformed per-wish sequence markers are
held without selecting or recreating a wish.

Events apply in sequence order. A wish with an equal or newer `ak.rseq` keeps
its state, including a later manual undo. Applied fields are limited to the
Cost decision/delivery markers and, for `logged`, completion and its recorded
timestamp. Title, shop, notes, extensions, other wishes and other board keys
are preserved. An already completed wish retains its existing completion
timestamp. Reply incorporation fences already-started board reads.

Cold opening uses the verified signed-in account or stored authenticated
offline identity, not a last-UID hint alone. It starts with `boardPulled=false`;
recovered effects use the existing HELD/first-pull merge before upload. The
existing board writer then persists the resolved Wishlist normally.

A recognized reply proves that the request reached Cost. An earlier
publication's later success, queued result or failure cannot replace that
decision with a transport label. Resending a new request retains the existing
revision and ownership guards.

## Validation

`tests/cost-reply-durability.cjs` runs the shipped poller, outgoing sender,
Wishlist saving, local outbox/HELD/cache, cold loader, board upload and cloud
refresh against synthetic scoped storage and cloud responses. Its **34 cases**
cover the three original failures and:

- Journal, cursor, queue, HELD and cache storage failures.
- Immediate cold reopening before cache debounce, successful/lost/interrupted
  board uploads, and retry from durable evidence.
- Duplicate and unordered replies, fixed completion timestamps and legacy
  cursor replay.
- Newer local text, manual undo, request revision changes, deletion and
  ambiguous identities.
- Delayed/fresh cloud reads, account/board changes, expired offline sessions,
  malformed evidence, unknown statuses and late send responses.
- Actual cold flags and the first-pull merge preserving a later authoritative
  undo/deletion from the separately documented cache-continuity window.

Task foundation now includes **191 tests**. The startup/revision unit suites
contain **19 tests**. The reminder and JavaScript syntax checks and all
**14 local browser startup scenarios** pass. The local browser uses bundled
headless Chromium and `PW_TEST_SCREENSHOT_NO_FONTS_READY=1` because this
workspace's system wrapper lacks its executable and external font waits can
stall screenshots. Repository browser tests and CI retain normal font waits.
All applicable normal CI and isolated PostgreSQL/browser/recovery jobs must
be checked on the exact final PR head.

The existing outbound ownership fixture loads the new reply helpers. The
task and historical-week fixtures explicitly have no Cost receipts; their
existing assertions remain intact. No C6, R1D, R2A, R2B or R2C protocol is
replaced.

## Review 1C follow-up: ordinary Wishlist confirmation/cache continuity

One separate continuity gap was reproduced on both the v184 baseline and
the v185 correction:

1. Save a board cache before a Cost reply, then apply and upload `logged`.
2. Manually reopen the wish or delete it, and successfully upload that action.
3. Close and reopen offline before the debounced board cache has saved.

The ordinary board outbox is empty while the cache still predates the later
manual action. R2D can recover the Cost reply, but the later manual undo or
deletion is no longer represented in either that queue or cache. The offline
view can therefore show completion again or temporarily show a deleted wish.

The authoritative cloud undo/deletion is preserved. With actual cold-start
flags, the first complete cloud read and existing HELD three-way merge retain
that newer action; the regression verifies every subsequent write and final
local/cloud state. An initial review experiment that left `boardPulled=true`
on cold reopening was corrected; its apparent destructive overwrite was a
fixture error, not the production lifecycle.

**Review 1C must include a separate bounded ordinary Wishlist
acknowledgment/cache continuity correction before release acceptance.**
Its boundary is board acknowledgment/dequeue versus cache preservation, not
purchase reply consumption. R2D does not claim to close that later-edit gap.

## Limits and next phase

The reply journal uses additional local storage and retains unresolved events.
No pruning, dedicated recovery UI or separate journal export is introduced.
First upgrade may replay a larger retained reply history. Unsupported or
ambiguous records remain held for review.

Old-client enforcement, concurrent-tab protection, hosted cross-app acceptance,
physical Android/iPad/desktop acceptance and deployment readiness remain
release work. The next planned phase after manual merge is **R2E — Focus-group
refresh completeness**, followed by **Review 1C**, including the named finding
above. No additional phase is implemented in this PR.

No production database operations, migrations, hosting-setting changes or
revision-aware writer activation are part of R2D. Production activation
remains **NO-GO**.
