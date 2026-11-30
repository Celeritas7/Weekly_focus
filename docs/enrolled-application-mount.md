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
