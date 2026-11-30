# A2B — Enrolled completion transport

Baseline v194, PR #105 merged. Reuse the revision outbox for the narrow
activation-fence contract instead of introducing a second task engine.

`js/wf-revision-completion.mjs` is an **unmounted** reusable transport. It
requires a previously verified owner, board and enrollment epoch, a pinned
authenticated RPC client/token, and a predicate bound to the application's
current account/board/enrollment lifecycle. The endpoint namespace must be
explicitly configured by a future approved caller; the fixture uses
`read_entry` and `complete` with the exact candidate parameters.

- Separate durable owner/board/epoch queues leave the original pilot queue
  and older epochs intact. No new edit for an item with a pending/review
  operation; its original displayed revision is never silently rebased.
- Only an eligible existing flat, nonshared checklist completion is queued.
  No whole-row, batch, nested, recurring, archive or fallback operation.
- Pull the current authoritative row before attempting queued sends. Pin the
  captured token and verify the scope before and after every RPC. Unknown
  enrollment, missing endpoint, malformed responses and scope changes fail
  closed, leaving retained evidence intact.
- Confirm exact applied revision and durably observe the authoritative
  payload before dequeue. Lost commit/read or storage failures leave the
  original operation available for replay. Conflict retry needs an explicit
  review of the currently observed revision and a fresh operation ID.
- Existing unenrolled application and isolated pilot behavior are unchanged.
  No app build bump or production shell reference.

## Verification

The existing browser queue CI runs the adapter in real Chromium contexts
against the isolated PostgreSQL activation-fence functions via a synthetic
RPC shim. It checks offline enqueue and reload, two-device stale conflict,
explicit review, exact replay after lost commit or post-commit read,
changed enrollment isolation, pinned credentials and account-change
recovery. It verifies the final database payload, revision and receipt
count. This is not hosted PostgREST or actual Android/iPad acceptance.

## Remaining boundary

This is a transport module, not the production mount or installation SQL.
The ordinary app must not enable it until enrollment discovery, safe
legacy-queue handoff, all task write entry points (including create/delete,
metadata, imports and board lifecycle), review controls, Roadmap and
Command Centre authority are integrated and qualified. Do not enroll a
live board or expose the fixture functions. A1 remains open; A2 activation
remains NO-GO. No hosted writes, grants, deployment settings or personal
computer work.
