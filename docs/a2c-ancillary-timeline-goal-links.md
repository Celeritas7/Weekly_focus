# A2C ancillary operations — Timeline, Inbox and goal links

Base: PR #144 merged at c66569412568f2d170ce2cda3b3ef7613eef483b; all four mandatory checks passed.

## Candidate
- Existing Timeline and Inbox identities, document extension fields, sibling ordering, dates and completion flags are preserved. Explicit same-ID text changes, Timeline place changes and confirmed single-item removals are admitted.
- Inbox multi-line paste appends 2–50 items atomically, with distinct IDs and a total text limit of 32,000 characters (4,000 per item). Single-line paste reuses the existing append command. Invalid batches do not partially apply. Duplicate text with distinct IDs is allowed; repeat operation IDs cannot duplicate a committed batch.
- Removed notes retain original payload and position in the existing private operation receipt. This is retained recovery evidence, not a user-facing undo feature. No old note bodies are newly copied into the durable ancillary projection.
- Existing standalone web goal links can change title and URL without changing IDs, order, flags or unknown extensions. Duplicate destinations, unsafe URLs and source-linked URL edits are held. Explicit goal-link removal detaches only the reference, retaining its previous position and exact link in the receipt; the underlying Chat/Code record is not changed.
- Same actor, epoch, board revision, original operation ID and exact writer fence; no new public RPC. Synthetic browser and PostgreSQL cases cover invalid input, replay, stale conflicts, original field and sibling retention.
- Existing ordinary/legacy UI and writers are unchanged. These controls are in the disabled revision-mount candidate. Explicit new note text and URLs may be kept in a pending local operation; no additional credential persistence is introduced.

## Still pending
The broad ancillary phase is not fully complete: missing reserved-row initialization, saved-chat attachment creation, other board metadata (personal links, routines, places, wishlist/Cost, target/flow ordering and historical compatibility) require their own bounded review. No automatic repair of ambiguous original documents. Full integrated original mixed-board UI and offline editing are separate. All retained card/secret declassification, country conversion, inline migration and other exceptions remain held.

1. Tapal integration — merged #143.
2. Shared folder management — merged #144.
3. Ancillary operations — Timeline/Inbox and goal-link candidate; other coverage pending.
4. Offline mixed-board editing.
5. Code sharing and Command Centre qualification.
6. Recovery and enrollment retirement.
7. Final consolidated hosted qualification.

A1 Roadmap remains parallel. Both installation guards remain UNQUALIFIED; revision activation is false. Hosted SQL, permission changes, enrollment, activation and A2D device acceptance require separate approval. No paid services or automatic merge.
