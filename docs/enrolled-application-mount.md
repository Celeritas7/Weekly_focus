# A2B-10 — Enrollment, retained legacy evidence and combined application mount

Baseline v195, PR #112 plus SEC1-C. The release-owned switch in the main
application remains literally false. No URL, storage setting, client request,
or discovered enrollment changes it. No production enrollment or hosted SQL.

- Read-only admission checks bind the authenticated owner, named board,
  registered enrollment epoch and protocol. A previously verified binding
  may load an exact epoch's saved board offline while the matching Auth
  session is available. A changed/unavailable enrollment never enables a
  legacy fallback.
- The real Auth startup path, board menu, project/card controls and logout
  lifetime mount one combined controller. The existing lifecycle, flat and
  advanced transports use the same durable epoch-scoped queue. A combined
  board permits one pending edit at a time; dispatch selects only its
  compatible writer. Board observations carry each saved entry revision.
- Original scoped legacy queues, held edits, confirmation records, reply
  journals and prior-epoch pending operations are retained verbatim in
  review evidence. No legacy payload is automatically translated, replayed
  or deleted; ownerless queues are not adopted. Review keeps the saved
  board and preserves evidence. A changed source invalidates approval.
  Current typed conflicts remain explicit; old recurring runs are not rebased.
- Actual hub consumption can be explicitly requested; unknown and
  unqualified requests are deferred, not acknowledged. Hosted Roadmap
  revision publication/inbox qualification and trusted CC authority are
  still required. CC's browser legacy writer and legacy Code transport do
  not receive the enrolled client. The existing isolated trusted CC adapter
  remains injectable by a trusted host; no browser service credential.
- Unregistered boards and unsupported non-project board records are held.
  The mount does not convert real board metadata, Code, groups, Cost,
  reminders, or unsupported shared records. These are explicit readiness
  blockers, not silent data loss. The shipped disabled branch retains
  existing application behavior, including SEC1-C.
- Chromium exercises the actual Auth shell with only the switch changed in
  the served fixture, against disposable PostgreSQL. This is not live
  PostgREST, production activation, physical-device or deployed service-worker
  acceptance. A2B-11 must package the supported hosted installation and
  verify endpoint/record coverage, authorization, cached-module availability
  and remaining cross-app compatibility. A1/A2C/A2D remain separate.

No build bump, new hosted scheduler, PC work, automatic merge or production
permission changes. Production revision-aware activation remains NO-GO.


## A2C — Authoritative scope disposition prerequisite

The prior read_mount join returned zero rows for both unenrolled and
incomplete registrations. That is not sufficient to select a legacy
writer. The unapproved hosted candidate adds a tenth, read-only,
authenticated `wf_rev_read_scope(board)` endpoint, returning the verified
owner, exact board, protocol, epoch and explicit legacy/revision/held
disposition. It does not accept an owner or create enrollment. Missing
sidecar/inventory, mixed-board incompatibility and residual private
receipt/inbox evidence are held; no active enrollment plus no retained
private evidence is an explicit legacy result, not target qualification.

The actual dormant revision mount now requests this disposition and refuses
anything except a verified revision response. The shared resolver exposes
the explicit legacy result for subsequent legacy route wiring. An absent,
wrong-scope, malformed, stale, offline or failed response is never a
legacy route. Retained binding, outbox, handoff or protection evidence may
only block legacy fallback; no local key authorizes a live route. A server
hold is remembered without discarding any binding or queue. A previously
verified offline saved view can still retain a draft under its original
epoch, unless a known hold prevents reopening; its live route is always
rechecked. Account/board/token changes cannot authorize a late response.

Existing active legacy startup remains unchanged because the release switch
is false. This PR supplies the server and client route-selection prerequisite,
not full scope-specific application dispatch: the existing fixture still
uses its isolated global mount switch and only serves explicitly registered
bindings. Integrating the real legacy startup, board menu, other transports,
offline continuation and retirement is still required before any rollout.
Do not flip the switch. Mixed boards remain held for the full view; the
narrow completion correction does not change that. No live SQL, production
activation, new service or permission change is authorized.


## A2C — Selected-board application dispatch

The existing release-owned switch still remains false. In the candidate
branch, actual application startup and board switching use the authenticated
scope disposition before selecting either editing path. A verified ordinary
board enters the existing inventory, entry, group and outbox synchronization
path; an admitted revision board enters the existing mounted writer. Discovery
of legacy board names is a pinned, read-only inventory query; each chosen
name is independently classified. The shared external data client remains
Auth-only while this release candidate is enabled.

Legacy requests and confirmations are bound to the selected owner, board,
token and route permit. Going offline pauses network operations; an already
verified ordinary scope can retain its local edits during the same running
session. Reconnect needs a new explicit disposition. Unknown, unavailable or
held access does not start a writer. An ordinary view which loses access
is held without discarding its original local queues, rather than being
converted automatically into a revision view. Account and board transitions
invalidate old permits. Ordinary pending storage is retained on candidate
sign-out. The synthetic browser fixture exercises the real selected-board
dispatch, with enrolled RPCs backed by disposable PostgreSQL and ordinary
board reads simulated through the existing query interface.

**Remaining limitations:** cold offline ordinary-board reopening with the
candidate enabled, separate account-wide Code and fixed-board Command Centre
transport admission, ordinary board creation/deletion in the enabled
candidate, full mixed-board ancillary editing, recovery/retirement and hosted
qualification remain unresolved. The disabled production path is unchanged
in authorization policy. This is not a reason to enable the release switch,
enroll any scope or change hosted permissions. No new hosting service or
live SQL execution is authorized.
