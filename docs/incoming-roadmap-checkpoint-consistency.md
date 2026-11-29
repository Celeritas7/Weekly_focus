# R3B — Incoming Roadmap checkpoint consistency (v188)

## Reproduction
Merged v187 main `a8f3ee2e8a546f44f3f3918cb720c82beb7fe0f7` reproduced Review 1C's C6/R2B interaction:
an ordinary incomplete checkpoint was followed by a successful Roadmap
completion, immutable receipt and hub acknowledgment. Cloud, live view and
even the saved board cache contained the completion. Offline reopen then
overlaid the old checkpoint, losing both the completion and Roadmap marker.

## Correction
Every applied/already incoming receipt, including existing receipt replay,
confirms the current scoped authoritative task with the pinned account token.
The receipt remains the immutable historical outcome, not a command to
reapply. Explicit point-read absence is distinct from missing/malformed
data. A later reopen, deletion or raw newer task format wins. Unknown/stale
nonmutating outcomes retain their existing protocol.

Before acknowledging, update the existing R2B scoped checkpoint with that
raw task snapshot (or null) and preserve the exact before/after ordinary
queue proof. An unmatched durable intent is held instead of consumed.
A newer pending operation remains intact with its original rebase baseline,
including a successor whose separate outbox write failed. Existing R2B
display semantics for pending edits remain: the pending snapshot is visible
until its conditional writer rebases it. Read-only newer formats stay raw.

Confirmation is synchronous before acknowledgment or local view replacement.
Storage failure, invalid evidence, a failed/malformed point read, a changed
scope, a newer applied read/confirmation fence or an in-flight ordinary
writer on the task defers acknowledgment. The immutable receipt remains
available for idempotent retry without another task mutation. The delayed
conditional-write response no longer supplies the live view. Fresh accepted
state fences earlier board reads.

## Validation and limits
Sixteen new regressions exercise actual C6, R2B writer, checkpoint, queue
and cold loader paths against the existing synthetic atomic table.
They cover completion/skip, no full cache, storage failure, lost responses,
already/unknown/stale, later reopen/deletion, pending and failed-dequeue
proofs, stale reads, scope changes, malformed evidence, unsupported formats
and an in-flight ordinary writer. Full repository CI is required.
The initial reproduction and focused source checks use a JavaScript
VM declaration adapter with deterministic synthetic digest/UUIDs, not
cryptographic or full Node/browser validation.

A successful cloud receipt can exist while local persistence is pending;
the hub acknowledgment waits for retry. Extra current-row reads and
checkpoint storage are required. This is a same-page client fence, not a
server-wide snapshot or cross-tab lock. No new database changes, migration,
hosting change or production writer activation. R3C remains the separate
complete-board-refresh correction; R3D fairness remains deferred. Manual
merge only; production activation NO-GO.
