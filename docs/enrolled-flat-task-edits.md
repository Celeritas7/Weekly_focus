# A2B — Ordinary flat checklist edits

Baseline v194, PR #107 merged. Extend the isolated activation-fence transaction
rather than create a separate writer. Preserve the original completion RPC and
receipt representation.

The narrow edit_task endpoint accepts add, edit, remove, park, unpark and
reorder. Editable fields follow the current title and task settings:
t, when, md, urg, dl, loc, ctx, tag and rv. Validate shapes and types; assign
clocks on the server; preserve unknown fields and tombstones; refuse reused
identities and shared targets; require the full permutation for reorder.
No generic payload replacement or source/ownership change. All commands use
the same account/board/epoch, revision, receipt and row-lock boundary.

The reusable transport has explicit allowEdits opt-in, pinned credentials,
original revision, durable typed edit and fresh confirmation. A completion-only
view refuses retained edit intents rather than dispatching or misrepresenting
them. Review requires explicit action; no automatic rebasing or fallback.

PostgreSQL checks exercise the operations and malformed requests; Chromium
checks cover add, a stale rename and explicit review, reload and tombstone,
and refusal by a completion-only client. These are isolated fixtures.

Still pending: the actual app's broader editing controls, entry/project and
board lifecycle, remaining shared writers, nested/recurring operations,
enrollment/legacy-queue handoff and hosted/device qualification. No production
installation, grants, enrollment, build bump, hosted write or PC work.
Production activation remains NO-GO.
