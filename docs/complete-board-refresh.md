# R3C — Complete board refresh (v189)

## Reproduction
Merged v188 main `880cbc0359b32ee8b8c96ce8eca23e028d78f15a` reproduced Review 1C's false-deletion gap.
With a synthetic 500-row server cap and 602 existing rows, the shipped
refresh requested 0–999 once, mistook 500 rows for a complete result and
replaced the omitted existing task's R2B checkpoint with null. Offline
reopen lost that task even though it remained in the authoritative table.
No production records or settings were used.

## Correction
- Capture the current owner, board, client and bearer credential. Request
  explicit owner and board filters, all identity columns, deterministic
  item_key order (remaining scoped primary-key column), and exact counts.
- Request inclusive 500-row ranges. Advance by the number actually
  returned, including server caps below 500. Verify consistent exact
  counts, progress, unique identity, scope and object-shaped payloads
  across every page before accepting a complete result. Invalid or
  missing evidence is not absence. Preserve unknown object fields and
  unsupported newer task formats without normalizing them into writes.
- Accumulate pages in temporary memory. A rejected or interrupted page,
  a later accepted refresh/confirmation, an active board write or a
  changed account/board/client cannot replace the previous snapshot,
  checkpoints, read-only locks, pending queue, HELD or Cost journal.
- Keep the existing empty-known-board safeguard, including checkpoint-only
  cold starts with no complete cache. Valid nonempty complete reads can
  confirm genuine remote deletion. C6 journal rows are included in count
  verification but remain excluded from task merges and cached entries.
- Only after complete validation invoke the existing R2B/R3A/R3B
  confirmation and merge lifecycle. Preserve the earlier successful-read
  ordering rule (a newer failed refresh does not discard a valid older
  one). Manual Pull no longer reports success for an incomplete board read.

## Validation
Sixteen R3C regressions exercise the shipped board refresh, existing
ordinary and incoming Roadmap confirmations, cold loader and Cost fixture.
They cover >1,000 rows, lower caps/exact multiples, empty/new/known boards,
page interruption, count/identity/payload errors, true deletions,
unsupported formats, scope changes, local and incoming confirmation
fences, overlapping reads, immutable journal exclusion and Cost/Wishlist
preservation. Prior fixture assertions remain; mocks now return explicit
scope/count evidence. Full CI is required on the exact final head.

## Limits and handoff
Exact counts add query cost; multiple PostgREST requests are not a
transactional server snapshot. Count-preserving concurrent remote edits
that do not duplicate keys or otherwise contradict evidence can still
escape detection. This is a read-completeness and same-page fence, not
a new server revision protocol, cross-tab lock or replacement of the
board merge/writers. A known empty board remains conservatively held;
no new destructive reset behavior. No production database operations,
migrations, PC work, hosting changes or writer activation. Production
revision-writer activation remains NO-GO.

Next: targeted acceptance of the three reproduced data-integrity
findings (R3A–R3C), then F1 nested weekly goal references and F2
Arrow-style tree diagram. R3D publication fairness remains deferred
until before F3 cross-app reminder acceptance.
