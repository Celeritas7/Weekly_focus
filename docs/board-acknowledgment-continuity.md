# R3A — Ordinary board acknowledgment continuity (v187)

## Reproduced on v186
Review 1C at `a2c0bc03f3d75d2367a3f888433472d2a723b8a5` confirmed that an acknowledged Wishlist undo or
deletion disappears from the outbox before the debounced board cache can
save; offline reopening shows the old Cost completion. A board read begun
before an acknowledged rename can replace the new local title. The
authoritative cloud action remains correct. No production data was used.

## Correction boundary
- Ordinary __board writes capture a detached metadata payload, exact dirty
  keys and unique operation identity before queue dispatch. Persist the
  scoped queue successfully before sending with the captured account token.
- Fence already-started board reads at dispatch and at completion (including
  uncertain responses). Defer other board reads during that in-flight write.
- Store the confirmed ordinary metadata and target ordering in the scoped
  `wf_board_confirmed:<JSON [owner,board]>` envelope before dequeue, with
  before/after queue proofs. Preserve a later ordinary pending operation,
  including a successor whose separate outbox write failed.
- Restore the confirmed projection before HELD, pending queue overlays and
  Cost reply recovery, even without the full inventory/board cache.
  A matching queue transition can repair failed dequeue; a distinct newer
  operation is never consumed. Corrupt or wrong-scope evidence is retained.
- Later accepted remote board snapshots update this checkpoint before the
  pending overlay, without interpreting missing board rows as deletion.
  A checkpoint storage error retains the earlier view/checkpoint.
- Preserve explicit removals of metadata keys. The existing Cost journal,
  ordinary task checkpoints, immutable Roadmap receipts, historical weeks,
  Focus groups, and separate Vault/Chats record stores retain their protocols.
  The checkpoint strips legacy Vault/Chats bodies from metadata and queue
  proofs; an unsaved successor containing migration record bodies is held
  until its original queue is durable, rather than copied into the checkpoint.

## Validation
Seventeen R3A regressions are added to the shipped Cost/board fixture. They
exercise ordinary acknowledgement, undo/deletion, delayed read, pre-inventory
reopen, immutable submission, storage/dequeue failure, newer pending work,
fresh read, ownership, malformed evidence, unique identity, metadata removal
legacy record-body exclusion, reconnect after failed queue cleanup and reads during an active board send. Existing R2D tests remain.
Focused execution used the actual source and test fixture with a JavaScript
VM declaration adapter and synthetic operation IDs, not a full Node runner.
Full Task foundation, startup and isolated PostgreSQL/browser CI remain
required on the exact final head.

## Limits and next phase
This is not a new server revision or transactional multi-device board writer.
Same-browser concurrent tabs, old clients and ambiguous lost responses
remain subject to existing release/merge limitations. The checkpoint adds
localStorage usage; no pruning, dedicated export or recovery UI is added.
It covers __board metadata only, not separate inventory, Timeline, Inbox
or Vault/Chats record confirmation. Total storage outage can prevent any
new edit from becoming durable. R3B incoming Roadmap checkpoint consistency
and R3C complete board refresh are separate; this does not claim to solve
truncated board retrieval. R3D fairness can remain before F3 as reviewed.
No production database, migrations, writer activation or hosting changes.
Production revision-writer activation remains NO-GO. Manual merge only.
