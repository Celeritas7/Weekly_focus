# R2E — Focus-group refresh completeness (v186)

## Reproduction
Starting main `f7d4ba87b45fd630561f4637fdce7d8851e01266` (merged R2D PR #94, v185). No open PRs at start.
The shipped v185 cloudPullGroups was executed with a synthetic 1,000-row
server cap against 1,201 groups and 1,201 memberships. It returned only
1,000 of each and replaced a previously complete scoped offline cache.
No production data was queried or altered.

## Correction
- Fetch both tables with the existing explicit authenticated owner and board
  filters. Order groups by id; memberships by the complete remaining primary
  key (item_key, group_id).
- Request inclusive 500-row ranges and exact counts. Advance the offset by
  the actual number of received rows, not the requested page size. A lower
  server limit cannot masquerade as the end of the result.
- Require the exact count to remain consistent and the complete unique
  identities to be received. Hold malformed counts/pages, nonprogress,
  repeated identities and memberships whose group is absent from the refresh.
- Preserve the existing read/scope/mutation fences before and after each page.
  A newer read, local mutation/acknowledgment or account/board switch cancels
  the whole older refresh without installing its partial data.
- Build the full temporary group and membership collections, overlay existing
  scoped pending operations without dequeue, and synchronously persist the
  complete v1 cache before replacing the in-memory view. A failed page or cache
  write preserves the last complete view and cache. Empty confirmed results
  remain valid; preserve collapsed navigation and legacy unassigned values.

## Acceptance
The focus-group fixture continues executing the shipped application functions.
Added cases cover >1,000 groups/memberships, deterministic composite order,
shorter server caps, exact multiples, interruption in either table, inconsistent
or malformed evidence, missing group references, first-load failure, local
edits and acknowledgment during a later page, pending overlays/reopening,
scope changes/superseded reads, storage failure/retry and empty memberships.
The scoped reproduction and focused candidate checks were run against the
actual application source in an isolated JavaScript environment; full Node,
browser and PostgreSQL regression verification is through existing CI.

## Limits and next step
Exact count requests increase read cost. Separate page queries are not a
transactional database snapshot; concurrent remote changes that preserve the
count and yield no duplicate or orphan may escape detection. Local edit and
scope fences remain intact. No database migration or production changes;
production revision-writer activation remains NO-GO.

After manual merge, perform Review 1C (R2A–R2E and previous corrections).
Include the separately reproduced ordinary Wishlist acknowledgment/cache
continuity gap in docs/cost-reply-durability.md. Do not claim R2E fixes it.
Continue application functionality (F1–F3) only after the targeted review
and its bounded required corrections. Hosted/physical acceptance and
Vercel deployment verification remain release gates.
