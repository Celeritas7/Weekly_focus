# R2B — Confirmed task offline continuity (v183)

## Reproduced defect

On reviewed main `b0190d880f078aea4eda3192d4e7c88d433751bb` (v182,
R2A PR #91 merged), the shipped ordinary task writer updated memory and
removed its durable outbox operation before the 800 ms board-cache save.
The regression executed that writer over a remotely completed Roadmap task,
then reopened from the real local storage paths with debounce timers paused.
The cloud and live view contained the completion, but offline reopen returned
`done: false` and omitted the Roadmap commit marker because the old board
cache was the only remaining local task copy.

## Confirmation boundary

R2B covers ordinary `app:`, `study:` and `office:` task writes and deletions
coordinated by the existing R1D writer. The conditional cloud writer, immutable
Roadmap claims/receipts, R2A rebasing and automatic-proposal archives retain
their existing protocols.

1. Give each newly queued intent a fresh `taskOpId`. Assign an ID to an older
   queue operation before its first dispatch. Save the queue successfully
   before sending, including no-op, deletion and lost-response retry paths.
2. After cloud confirmation, synchronously store the accepted raw payload
   (or explicit `null` for deletion) under
   `wf_task_confirmed:<JSON [owner, board]>` before changing or removing the
   confirmed operation.
3. The same checkpoint stores both task queue slots (`entry` and `del`): the
   actual durable pair before acknowledgment, and the complete in-memory
   pair after acknowledgment. This also preserves a newer pending intent
   whose separate queue write failed while its predecessor was in flight.
4. Only then update the live view, advance a newer pending edit's baseline
   using the submitted predecessor view, and persist the reduced queue.
   A checkpoint write failure retains pending intent. A queue cleanup failure
   retains the checkpoint and reports the storage error.
5. On reopen, repair a queue transition only when both slots match its exact
   recorded before/after pair. New operation IDs prevent a later identical
   delete from being mistaken for an older confirmed deletion. Overlay
   accepted state on the old board cache, then the remaining pending work.

This does not depend on the inventory pull or full board cache being ready.
Raw task fields, accepted clocks, unrelated subtasks, history and
`wfRoadmapCommits` are retained. The checkpoint contains no credentials.
Its envelope and both queued operations are validated against the current
owner, board and task. Malformed checkpoint or queue bytes remain untouched
for recovery instead of being replaced with empty data.

## Refresh and deletion

The existing read-generation fence rejects cloud reads begun before task
confirmation. A later complete accepted read refreshes the checkpoint from
raw remote task data, before local pending edits or deletions are overlaid.
Missing task rows become explicit `null`; genuinely later cloud changes can
therefore supersede a previous local confirmation. The queue transition proof
remains available if earlier queue cleanup failed.

Checkpointed tasks are excluded from legacy automatic subtask union merging:
an old local confirmed copy cannot republish a subtask removed by the later
remote state. Unsupported task formats remain raw and read-only after offline
reopen even when an older upsert or deletion is pending. Pending intent is
retained for review. If a refreshed checkpoint cannot be stored, the previous
offline confirmation remains usable and the refresh is held.

Confirmed deletion masks an older board-cache entry. Lost delete responses
are retried through the existing authoritative absence check. Retained local
queue proof prevents a failed dequeue from replaying that accepted deletion
against a later recreation. Account or board changes during an in-flight
request cannot checkpoint into the new scope.

## Validation

`tests/roadmap-ack.cjs` executes the shipped writer, localStorage persistence,
offline loader and paginated cloud pull against the existing synthetic atomic
table. Its **53 cases** include the 33 previous C6/R1D/R2A regressions and
**20 R2B cases**. The new tests cover the original reproduction and write
ordering, no board cache, storage errors, lost responses, failed cleanup,
newer/initially unsaved edits, successive confirmations, deletion/recreation,
delayed and fresh reads, scope changes, malformed evidence, unsupported
formats and removal without automatic resurrection.

The complete Task foundation suite passes **124 tests**. The revision/outbox
and startup unit suites pass **19 tests**, and the reminder and applicable
JavaScript syntax checks pass. Historical-week and Focus-group fixtures load
the new shared task helper declarations; their existing assertions remain.
All 14 local browser startup scenarios pass using the bundled headless browser.
The system Chromium wrapper has no executable in this workspace; the bundled
run initially timed out waiting for remote fonts during a screenshot. Rerunning
with Playwright's screenshot font-readiness wait disabled passed all behavioral
assertions. No test or workflow was changed to bypass that wait. Normal browser
startup and the isolated PostgreSQL/browser-queue and PostgreSQL 17.6 recovery
workflows must also pass on the exact final PR head before merge.

## Limits and scope

- The checkpoint retains one latest accepted snapshot and queue transition
  per confirmed task, using additional localStorage quota. It is not a
  dedicated backup or recovery UI and is not included in the existing board
  export as a separate recovery artifact. No automatic pruning is introduced;
  the existing explicit sign-out cleanup includes this scope's checkpoint.
- A newer pending edit remains visible according to the existing pending
  overlay behavior; its accepted predecessor is retained separately.
- If a predecessor commits while a successor is queued and checkpoint storage
  then fails completely, the successor's original baseline may conflict with
  that accepted predecessor after reopen. Its full intent remains preserved
  and automatic replay refuses the conflict; reconciliation can be necessary.
- These are client safeguards. Old-client enforcement, same-browser
  concurrent-tab protection, hosted integration acceptance and physical
  Android/iPad/desktop acceptance remain release work. A delayed read fence
  is not a server revision protocol or a cross-tab lock.
- R2C Roadmap publication consistency, R2D Cost reply durability and R2E
  pagination remain separate. R2B adds no new publication path; the existing
  publication path still requires the planned R2C review and correction.

No production database operations, migrations, revision-writer activation,
automatic merge or hosting-setting changes are part of this PR. Production
revision-writer activation remains **NO-GO**.
