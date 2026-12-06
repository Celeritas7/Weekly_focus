# A2B-11 — Hosted-compatible installation candidate and readiness

Baseline: v195, PR #114 merged. This PR adds a review-only candidate and
the dormant browser's namespaced endpoint/cache contract. The runtime
mount switch remains false. **Do not execute the SQL on General_apps.**

## Candidate

- `migrations/candidates/20261130_01_wf_revision_installation.sql` reuses
  the tested narrow command bodies with the original public entry table,
  additive revision/tombstone columns, private enrollment, receipts and
  board-inventory metadata. It preserves the existing owner/history
  trigger definitions. It mirrors project definition changes to the
  existing arrays transactionally (existing order is retained; restored
  or new cards append). No second authoritative checklist copy.
- Ten explicitly named `public.wf_rev_*` functions form the Data API
  contract. Functions use a non-login, non-bypass-RLS writer, pinned
  search paths, verified gateway actor and narrow grants. No public
  enrollment API, browser CC credential or live inbox population.
  Old direct entry/inventory/group writers are fenced only for enrolled
  scopes; table-wide truncation is refused if any enrollment exists.
- The literal UNQUALIFIED guard refuses even an administrator until a
  separately approved, freshly fingerprinted migration is prepared.
  A second catalog check catches drift under target locks. The candidate
  installs with zero enrollments. No existing function is replaced.
- `docs/wf-revision-hosted-preflight.sql` provides catalog/trigger
  fingerprints and aggregate coverage, without returning private board
  names or payloads. The project-only count is an upper bound, not a
  compatibility decision. The exact live fingerprint is not captured here.
- Application build v196 refreshes the cache manifest for all seven
  dormant revision modules and uses only the namespaced RPCs.
  No activation, credential changes, enrollment or live SQL.

## Verification boundaries

The connected read-only catalog listing on 30 November 2026 confirmed the
General_apps entry/inventory column shapes, composite keys and enabled RLS;
it also showed the existing group, hub request and Command Centre tables.
Catalog row estimates are not exact coverage counts. No live SQL statement
was executed and no user data was copied into the test environment.
Supabase's API guidance distinguishes explicit grants and RLS and warns
that existing projects can automatically grant new public functions.
The candidate explicitly revokes those grants before commit.

The existing CI runs this candidate in disposable PostgreSQL 16/17 with
synthetic Auth gateway roles, original-table shapes and the repository
history function body. Tests prove the installation guard, drift refusal,
unchanged legacy rows/history, scoped endpoint access, direct legacy
write refusal for enrolled scopes, inventory mirroring and receipts.
This is not actual PostgREST/JWT, the current live trigger definitions, or
hosted role installation acceptance.

## Activation gate — NO-GO

A2C must not proceed until the owner separately approves a specific plan
and the following prerequisites have evidence:

| Gate | Current status |
| --- | --- |
| Actual live fingerprint, all existing trigger/role/default-grant definitions, function owner authority, FK/cascade and API gateway contract | Unqualified |
| Target board inventory/entry exact mapping and stable task graph coverage; non-project rows, focus groups, Code, shared records, Cost and reminders preserved | Unqualified |
| Live Roadmap publication carries original revision/epoch and trusted inbox admission; trusted CC connection without browser secret | Unqualified |
| Scope-specific rollout/retirement; global mount switch is still disabled and must not be flipped for unenrolled accounts | Unqualified |
| Actual desktop/Android/iPad offline and cross-app behavior (A1) | Pending |
| Explicit owner approval for hosted installation, enrollment and controlled activation (A2C) | Not given |

The candidate handles the project/checklist scope, not conversion of an
arbitrary existing board. An unsupported board stays blocked rather than
dropping data. No automatic legacy replay, user-account enrollment,
rollback/un-enrollment operation, broad database backup, new hosting
service or personal PC work is included. Do not treat a passing isolated
test or an upper-bound coverage count as activation approval.

## A2C — qualification preparation (v197 baseline)

The review-only preflight and unapproved candidate's locked catalog guard now
include public/auth schema ACL and owner, global and public/auth default ACL
entries, and incoming foreign keys from any schema into the seven existing
fingerprinted relations. Previously these dependencies could change without
changing the digest. The disposable PostgreSQL fixture exercises each drift
and checks the actual guard refuses it before installation, then verifies
rollback restores the original digest and legacy snapshots. Previous
fingerprints are not interchangeable with this expanded definition.

This is a drift-detection correction, not proof of compatibility or a
production security audit. Review actual grants (including inherited and
platform-added grants), inbound/outbound dependencies and trigger authority;
the digest is not a substitute for that review. The installed project must
also qualify the real installer role's CREATE ROLE, schema, table, ownership
transfer and grant authority. The existing lock covers the five WF tables,
not every related catalog object or cross-app writer; a separately approved
installation would require a coordinated no-concurrent-DDL window and a fresh
matching fingerprint. No claim of global catalog atomicity is made.

A1 evidence retained: 39 physical-device checks; purchase rejection; reminder
delivery, acknowledgment and history; Akatsuki connection registry; Tapal
read-only address preview; signed-out UI. No live second-account test because
the owner uses one account. Cross-account hosted enforcement, Roadmap
reconciliation/completion and actual purchase logging are not marked passed.
No duplicate reminders or test purchases are needed.

Remaining independent readiness work is deliberately bounded:
- Obtain separate approval for the source-pinned read-only hosted preflight
  and catalog/privilege review. No production rows or private payloads may be
  returned; aggregate board counts are not a board admission decision.
- Verify owner/board inventory-to-entry mapping, supported task graph and
  shared/recurring records under a separately approved scoped evidence plan.
  Existing non-project data, Vault, Code, groups, reminders and Cost must
  remain available; the candidate currently blocks unsupported boards.
- Qualify scope-specific mounting and rollback before enrollment. The current
  global mount switch must stay false: it also stops legacy access for
  unenrolled boards. A proven retirement path must preserve pending edits,
  retained receipts/epochs and tombstones, reconcile legacy/revision views,
  and reject stale writes. Do not simply delete enrollment or turn the
  global switch off as a rollback.
- Keep Roadmap's trusted inbox/revision publication and CC's server-side
  bridge dependent on their reviewed live contracts; no new hosting or
  browser credential is assumed.
- Require A1 closure and separate explicit approval for any install,
  enrollment or activation; complete A2D only after controlled activation.

No live SQL execution, release version bump, active app changes, or approval
is implied by this correction. Existing exact-head CI gates remain mandatory.

### A2C — Existing board structural screen

The former project-only count treated a board with missing/orphan project
entries, duplicate inventory cards or invalid checklist references as a
potential candidate. The existing read-only preflight now returns additional
aggregate counts for malformed inventory arrays/cards (including wrong
category prefixes and missing display fields), duplicate card IDs, missing
entries, unmatched entries, malformed project payload/task shape, duplicate
task IDs and tasks unreachable from a root. Scope is always owner + board,
and task identity additionally includes item key. A recursive UNION over
distinct reachable identities terminates even for cycles. Malformed arrays
are not expanded. Tests mutate disposable synthetic records and roll every
case back, including duplicate/cycle and valid nested/empty controls.

The original six counts remain, with consistent project key matching; the
new structural_screen_upper_bound excludes every flagged board. These
counts overlap and are not additive. The query returns no board IDs, item
keys, task text, or raw payloads. A bounded repeatable-read, read-only
transaction keeps catalog and coverage evidence consistent; timeout or
unexpected shape is HOLD, not an empty/pass report. Obtain separate
explicit approval before hosted execution. No enrollment is inferred from
any count. Legacy inventory normalization, complete engine/command
compatibility, private per-scope mapping, referenced integrations, existing
local queues and safe mount/retirement still require separate qualification.
The screen is intentionally conservative; no data is automatically
normalized, repaired, moved or deleted. No candidate installation or
runtime switch change is part of this PR.


### A2C — Narrow mixed-board completion boundary and permission correction

PR #119 and the subsequent owner-approved preflight remain historical evidence:
two scopes, no project-only eligible scope, non-project rows in both,
focus groups in one, missing inventory in one, no reported malformed task
graph or project mapping. Those aggregate counts are not an admission decision.

Source review identifies the actual broad runtime predicate: any non-project
row or group makes `unsupported` true. The browser also relies on this flag to
hold all editing in its incomplete mixed-board view. Do not remove the flag
or relax the existing direct-write fences to get a passing result.
The legacy source uses `__board`, `__timeline`, `__inbox`, `__v:`,
`__c:`, `__week_review:` and the reserved project-looking `app:cost-requests`.
Focus group membership is stored separately from the project inventory.

This bounded, unqualified candidate supports **ordinary flat completion only**
on a synthetically enrolled mixed scope: the target must have a single exact
retained card in its correct inventory array matching its private project
definition; the board must not contain unknown non-project keys or shared /
occurrence task markers. Existing actor, epoch, base revision, task shape,
receipt and write fences remain mandatory. Cost requests are not ordinary
revision project targets. No legacy data is converted. Task-only revision
advancement no longer invokes the inventory mirror; lifecycle writes still
do. This preserves existing inventory order, unknown fields and timestamps.
The full lifecycle and mount remain held on mixed scopes. Missing inventory
is a hold, not an instruction to create or infer an inventory. Scope-specific
mounting, safe coexistence of legacy ancillary *writers*, shared/occurrence
records, remaining task operations, recovery and real integration qualification
are not established by this change. No production board eligibility is claimed.

The review-only candidate also revokes only authenticated TRUNCATE on the
five existing Weekly Focus tables (four observed grants, inventory already
absent). TRUNCATE is not mediated by RLS. Effective privilege after the direct
revocation causes a transactional installation refusal, including a PUBLIC
grant. No other app ACL, role membership, default ACL, service role privilege
or ordinary DML is changed. Actual grantor/inherited privilege and live
trigger authority still need separate authorized review.

Disposable PostgreSQL tests exercise actual completion, replay, conflict,
retained-row/inventory/group equality, unknown/missing/mismatched/shared
scope holds, reserved Cost refusal, lifecycle refusal, and narrow permission
change including inherited/PUBLIC grant refusal and unrelated privilege
preservation. Neither the existing aggregate screen nor its catalog
fingerprint expression is modified. Both UNQUALIFIED guards stay in place,
the production switch stays false, and no hosted SQL or new enrollment is
authorized. No application release change is needed for this review-only
candidate.


### A2C — Scope disposition prerequisite

See `docs/enrolled-application-mount.md`. The unqualified candidate now
includes the read-only explicit owner/board disposition endpoint, and the
dormant revision mount uses it for live admission. The original structural
screen and installation fingerprint are unchanged. No server result is
inferred from an absent row or cache. The existing production switch remains
false; a verified legacy result is exposed to the subsequent application
route integration, not silently used as a fallback in the old global mode.
