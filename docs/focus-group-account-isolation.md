# R1A — Focus-group account/board isolation (v177)

## Reproduction and correction
v176 read the unqualified `wf_fg_cache` and `wf_fg_collapsed` at script evaluation, before authentication. A cached archived group for one account could hide a same-ID app belonging to another account. `resetBoardState` also did not clear group state or the assignment sheet.

- Scope group records, memberships and collapsed state to `wf_fg_scope:` + JSON.stringify([auth user ID, board ID]). Only the current authenticated user or the stored authenticated offline session establishes ownership; the last-user preference alone does not.
- Clear group state, open chip, archive expansion, temporary sphere peeks, assignment selection/search/filter and sheet contents on account or board changes.
- Restore the scoped cache after the scoped outbox is loaded and before the first board render. Overlay existing pending group writes/deletes without consuming them. Keep other account/board caches intact during ordinary switching.
- Fetch both group tables with explicit user and board filters; reject late reads, incomplete reads and reads superseded by a local group edit or acknowledgment.
- New group writes use explicit user/board identity. A mismatched queued group operation remains unsent, rather than being reassigned. Existing explicit sign-out/discard behavior is unchanged.
- Global Flat / Categories / Focus layout preference remains device-wide; it contains no group identifiers. Per-group navigation is scoped or reset.

## Upgrade and recovery
The two legacy, unassigned localStorage values are preserved byte-for-byte and are never displayed, uploaded, deleted or automatically assigned. Existing account/board-qualified pending operations remain in their original outboxes. On first upgrade, reconnect once with each account/board to obtain its authoritative group snapshot; before that, group edits are disabled unless a scoped cache already exists. A legacy-only offline device cannot recover group visibility until that first sync (its tasks and other board caches are untouched). If legacy-only group data needs manual recovery, retain/export the original storage values and establish ownership separately; do not import by guessing from names or last UID.

## Validation
`node --test tests/focus-group-scope.cjs` exercises the real app's group functions, board reset and transport with synthetic data: signed-out/legacy boot, colliding IDs across accounts and boards, offline authentication, pending group/membership replay, explicit owner filters/writes, wrong-scope writes, late reads, and incomplete pulls. Full existing CI remains applicable as configured. Physical-device offline acceptance remains separate. No SQL, migrations, production writer activation or production database changes.
