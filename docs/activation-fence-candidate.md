# A2B — Disabled-by-default activation fence candidate

Baseline: v194, PR #104 merged. This phase implements an executable **isolated
candidate**, not an installed production migration. The public entry catalog
was read without changing the hosted database: composite primary key
(user_id UUID, board_id text, item_key text), payload JSONB, updated_at
timestamptz; owner RLS; owner-guard and history triggers. The fixture mirrors
the entry shape and owner rule, not actual authentication or trigger bodies.

## Boundary
- No enrollment by default. Unenrolled boards retain legacy write access.
  An administrator alone can enroll a fixture owner/board under a table lock.
  A distinct epoch fences an old activation observation.
- An invoker trigger refuses direct INSERT/UPDATE/DELETE of enrolled task
  entries with an explicit permission error; this avoids a silent zero-row
  acknowledgment to an old client. Identity moves in/out of the protected
  task scope are refused. Ordinary non-task entries remain writable.
- The isolated read and flat completion functions use the authenticated
  owner, exact board/item, epoch, observed revision and immutable operation ID.
  A dedicated non-login, non-bypass-RLS role can update only payload/timestamp
  through the narrow function. It cannot be selected by client roles or
  claimed in a request header. Revision is assigned by the trigger.
- The narrow operation accepts existing, explicit-ID, nonshared flat tasks
  only. It changes completion and its monotonic edit clock, not other task
  fields. Stale edits conflict; exact replays return the original receipt.
  The update and receipt share a transaction and trigger the synthetic history
  sentinel. Unsupported schemas, shared targets and malformed graphs refuse.

## Verification
`tests/task-db/check.py` invokes the new PostgreSQL tests after the existing
permission fixture. The existing queue and hosted-version-recovery CI jobs
exercise them, including two real concurrent database sessions, account
switches, old writer rejection, old operation epochs and rollback.
No production browser assets, build version, feature switches or workflow
requirements change. No additional infrastructure or personal-device work.

## Limits / gate
This is not yet a deployable migration or a complete application transport.
Do not copy the fixture SQL into Supabase. The actual JWT gateway, live owner
and history triggers, grants, FK cascade and service/administrative writer
paths still need explicit qualification. Do not enroll a live board: the
current app still has whole-row writers, board deletion spans inventory and
entries, and legacy queue handling must be integrated before the fence can
be enabled. General editing, create/delete/restore, Roadmap, CC authority,
nested/recurring operations, client review, and safe disable/re-enrollment
are not implemented by this narrow candidate. Existing isolated prototypes
remain the source for those behaviors. A1 is still pending; A2 activation
remains NO-GO and requires separate explicit approval.
