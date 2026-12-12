# A2C — Target and Sphere membership and ordering

Base: merged PR #150, `5bd53ffd8bbc1be252d1a3eca63d003a3c8f8abc`.
Calendar scheduling is merged. This checkpoint continues
[the Calendar phase](a2c-calendar-scheduling.md).

## Original application behavior

The Five is the ordered `__board.payload.targetOrder` list. Sphere membership,
App rank, target completion and nomination remain on each original project
entry as `sph`, `rank`, `targetDone` and `nom`. Moving one project can change
several of these entries and the board order together. The guarded revision
candidate now performs those changes in one transaction.

This phase follows the executable functions in `js/weekly-focus-app.js`.
It preserves the original production interface and Sphere Draft. Its new
controls belong to the existing dormant revision candidate; complete original
interface integration remains a later phase.

| Action | Original behavior preserved |
| --- | --- |
| Add to Sphere | Fill a free Five slot; otherwise join orbit. An incoming nominee that wins a Five slot loses its nomination. |
| Place in the Five | Move an existing target or insert another project at the chosen slot. A full Five sends its last target to orbit, preserving Sphere membership. Reordering an existing target preserves nomination. |
| Move to orbit | A new project goes directly to orbit even when a target slot is free. Demoting a target leaves the slot empty and clears that target's completion. |
| Return to table | Remove the project from the Five and Sphere, preserving its original checklist, notes, references and custom fields. Removing a target sets its target completion to false. |
| Nominate or remove nomination | Change only nomination; membership and target order remain unchanged. |
| Complete or reopen target | Change only the selected target's completion, independently of its checklist. |
| Set App rank | Use the original rank editor's promotion, displacement and ordering rules. App targets precede Study/Office targets in the resulting Five; non-target App completion is cleared. Nomination is preserved. |

The original rank editor's comment says that it does not promote an outside
App, but its implementation does so for ranks 1–5. This candidate follows
the implementation. Study and Office targets do not consume numeric App
ranks: App targets are numbered 1 through the number of App targets, while
other active Apps start at 6.

Adding an existing Sphere member, sending an existing orbit member to orbit,
removing a project already on the table, and placing a target at its current
slot are no-ops. They do not trigger unrelated rank normalization.

## Availability and historical holds

Sphere eligibility follows the original active list. A project needs an
existing, nonremoved entry with `active:true`, and either no focus-group
membership or at least one nonarchived group. Inactive projects are not
implicitly activated. The first App inventory card whose ECMAScript-trimmed,
lowercased name is `akatsuki` is the core; inventory order determines that
identity. The core is outside editable target and orbit membership.

Special projects cannot receive these direct Sphere actions. Active Special
Apps do participate in original App rank normalization, so their rank may
change as part of an atomic move. Explicit App rank changes also retain the
original rule that clears target completion on resulting non-target Apps.
Other source fields remain intact. An active Cost-owned App holds Sphere
editing rather than authorizing an unrelated Cost write.

An existing valid `__board` with no `targetOrder` field is treated as having
an empty order. Missing, removed or malformed board rows remain held in this
phase. A null/non-array target order, duplicate IDs, stale or orphan project
references, inactive/archived targets, Special targets and core references
are preserved for review. They are never pruned automatically. Ambiguous or
malformed inventory mappings also hold the candidate.

Nonboolean Sphere flags, unsafe numeric values, exhausted revisions and
oversized projections remain held. A truthy, unrecognized priority on a
rankable App also holds editing: the original JavaScript comparator is not
transitive for that legacy state, so deriving a replacement order could
change unrelated positions. The original value is preserved.

## Explicit ordering and exact revisions

`read_sphere(board)` is the 26th namespaced endpoint. Its read result is
scoped to owner, board, enrollment epoch and private board revision. The
payload contains:

- The existing `__board` row revision, readiness and target order.
- Original project identities and labels in inventory order.
- Core, action availability and App rank participation.
- Relevant entry revisions and normalized Sphere/rank/priority/order flags.

It exposes no checklist bodies, notes, custom fields or full original rows.
These details stay in memory and clear on refresh, disconnect, error, scope
change or disposal. They do not expand the durable ancillary snapshot.

Each typed command retains `kind`, full project `id`, `base` for the board
row, `rows` containing every projected valid project row's exact revision,
and an explicit App fallback `order`. Placement adds `at` (0–4); nomination
and completion add a boolean `on`; App ranking adds an integer `rank`
(1–1,000,000). The existing `p_base` pins the private board revision.

The fallback order comes from the original browser comparator: update flag,
priority, lowercased-name `localeCompare`, manual order, then stable inventory
order. This avoids replacing browser locale behavior with database collation.
The server validates the exact complete App permutation and reconstructs
Sphere membership, numeric-rank sorting, displacement and all action-specific
transitions itself. It does not accept a replacement board or arbitrary
project payload from the client.

Numeric ranks and manual order are compared using the same effective
floating-point values as the browser. An original numeric value remains
verbatim when its effective value does not change; the candidate does not
rewrite historical numeric precision merely by reading or moving another item.

The client retains this explicit intention before its first network refresh.
Retries keep its operation ID, board revision, board-row revision, project-row
revisions and fallback order. A stale observation remains for review rather
than becoming a newly based edit. Receipt lookup precedes current membership
and availability checks, allowing an original successful operation to replay
after a lost acknowledgment or later legitimate edits.

## Atomicity and preservation

The writer locks the existing private board row and verifies the complete
dependency set. It reconstructs the exact before/after plan and retains it
inside the existing private receipt before changing public rows. No new
context table or caller-controlled session setting is introduced.

The independent row fence accepts a Sphere or target-order mutation only
when the identity, original payload, row revision, removal state and exact
new payload match that pending private plan, and the private board revision
still equals the original base. After the transaction advances
the board revision, that receipt can no longer authorize a write. Retained
original payloads remain private; RPC results contain status and revision.

Only `targetOrder` and the owned `sph`, `rank`, `targetDone`, `nom` fields can
change. Original clocks, build markers, metadata, goals, links, checklist
content, custom fields, inventory and unrelated rows are preserved. Each
actually changed entry advances once. The board entry advances only when
its target order changes; the private board revision advances once for an
accepted action. Every mutation is confirmed. A missing write or failed
revision advance raises, rolling back all entries, history and receipt data.

## Acceptance and release boundary

Node coverage includes strict projection/command validation, pinned dependency
sets, scope rejection, no-op behavior and differential execution against the
actual original application functions. Disposable PostgreSQL acceptance
covers all actions, independent row fences, concurrent saves, stale revisions,
retained receipt replay and failures after both project and board writes.
Mounted Chromium covers actual controls, queue persistence before the first
RPC, cancellation, lost acknowledgments, offline/reload recovery, stale review
and scope cleanup. All four required GitHub checks must pass on the final
commit.

The app/cache build is v206, including the new same-origin Sphere module in
the offline shell. `REVISION_MOUNT_ENABLED` remains false and both installation
guards remain `UNQUALIFIED`. This phase is repository development and synthetic
acceptance. Hosted installation, production activation and merging remain
separate actions.

## Remaining phases

| Work | Status at this candidate |
| --- | --- |
| Tapal compatibility #143, shared folders #144, Timeline/Inbox/standalone goal links #145 | Merged |
| Personal links and routine/place definitions #146; routine/place activity #147 | Merged |
| Saved Chat references on goals #148; first-use Timeline/Inbox #149 | Merged |
| Calendar scheduling lifecycle #150 | Merged |
| Target/Sphere single-item membership, ordering, nomination and completion | This candidate; review and required checks |
| Special Flow ordering | Next; preserve historical sequence references and handle ambiguous task IDs |
| Other ancillary operations | Pending: Wishlist/Cost ownership, other reserved rows, held rename/delete and historical compatibility, including first-use Sphere board creation |
| Mixed-board offline editing and complete original-interface integration | Pending; includes Sphere Draft bulk moves and undo integration |
| Code sharing and Command Centre qualification | Pending |
| Recovery and enrollment retirement | Pending |
| Consolidated hosted qualification | Pending; prepare the concrete candidate before seeking installation approval |
| Controlled installation/activation and A2D Windows, Android and iPad acceptance | Separate owner-approved stage |

A1 Roadmap synchronization and cross-application acceptance continue in
parallel. Independent Weekly Focus development does not wait on those
projects. Earlier held Vault/private-field and legacy-inline cases remain
held. This phase requires no user PC task or additional expenditure.
