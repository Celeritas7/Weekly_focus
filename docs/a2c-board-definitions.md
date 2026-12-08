# A2C — personal links, routine and place definitions

Base: merged PR #145 / e7e54eab2fe67f237d2a625aa434456b5c42bf5e, all four required checks passed.

- Keep the original meta.links, meta.routines and meta.places formats. Typed addition, individual field edit, and personal-link removal. Existing routine links admit exact positional add/edit/remove; place checklist admits add or same-ID text edit.
- Personal link creation/edit accepts safe HTTP(S) or Windows drive/UNC paths. Retained older destinations are displayed as text; no automatic local launcher invocation. Existing routine schedule, category, mode and links are editable; place coordinates and weekly check-in are editable.
- The exact selected definition and position are preserved in the private receipt. Unknown fields, nested link extensions, place radius, checklist identity, unrelated metadata and routine/place state rows are retained. Clearing a check-in with unknown extension keys is held rather than discarding them.
- A separate owner/board/epoch/revision-scoped read endpoint projects only recognized definition fields on demand; coordinates, paths and names are not newly inserted into durable snapshots. Explicit new field values can be retained in pending typed intents. Details clear on refresh, scope disposal or offline transition.
- No automatic legacy metadata repair. Place names are referenced by Wishlist and Timeline/Inbox; existing place renames/deletion and checklist removal are held. Routine definition deletion, streak/completion and place plan/checkmark/nudge writers are held. No history or state reset. The candidate's definition editor is not a replacement of the original UI. Synthetic tests only.

## Pending phases

1. Tapal integration — merged #143.
2. Shared folders — merged #144.
3. Timeline, Inbox and goal-link operations — merged #145.
4. Board definitions — current candidate / CI and review pending.
5. Remaining ancillary state and ordering: routine streaks, place state, schedule/target/flow, Wishlist/Cost ownership, source-chat attachments, missing reserved rows and remaining held metadata operations.
6. Offline mixed-board editing.
7. Code sharing and Command Centre qualification.
8. Recovery and enrollment retirement.
9. Final consolidated hosted qualification.

A1 Roadmap runs independently; A2D device acceptance and hosted installation/activation require separate approval. Both guards remain UNQUALIFIED; release switch remains false. No hosted changes, new paid service, automatic merge or live migration.

## Admission correction
The PostgreSQL 17.6 rehearsal exposed that routine/place state fixtures were classified as unknown mixed-board rows. Admit only nonremoved object state records whose exact ID resolves uniquely in the corresponding same-owner, same-board definition array. Other unknown row kinds, missing/duplicate definitions, malformed state and shared tasks remain held. State payloads remain opaque; existing writer fence and full-lifecycle restrictions are unchanged. Added positive scope/projection, state-write denial and orphan/ambiguous/malformed scope tests. No live qualification performed.
