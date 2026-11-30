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
- Nine explicitly named `public.wf_rev_*` functions form the Data API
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
  dormant revision modules and uses only the nine namespaced RPCs.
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
