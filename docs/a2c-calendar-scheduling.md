# A2C — Calendar scheduling

Base: merged PR #149, `dcd9f02d9bcffa3600bc7abaf6662ce58c7f7d44`.
First-use Timeline/Inbox and transfer into an absent Timeline are merged.
This checkpoint continues [the previous phase](a2c-timeline-inbox-first-use.md).

Status: merged as PR #150. Continue with
[Target/Sphere membership and ordering](a2c-target-sphere-ordering.md).

## Original application behavior

Calendar scheduling assigns one inventory project to one civil day. The
original key is `sched:<YYYY-MM-DD>:<complete project ID>` and the initial
payload is exactly `{done:false}`. Schedule completion belongs to that
occurrence; it does not complete the project's checklist or weekly target.
Dated Special subtasks, their deadlines and times are a separate feature.

The dormant revision-aware candidate now supports creating an occurrence,
completing or reopening it, removing it from the selected day, and explicitly
scheduling it again. App, Study and Office identities are preserved,
including additional colons in project IDs. The original picker permits
inactive inventory projects, so this candidate does too. Scheduling does
not require a project entry row when the existing inventory mapping is
otherwise exact.

The chosen date is an explicit `YYYY-MM-DD` civil day. It is validated as
a real date, including leap years, and is never converted to a UTC instant
or silently moved to the server's current day. Changing the selected date
clears the visible schedule. A late result for the earlier date is discarded.
Opening, selecting a day, loading details and cancelling send no writes.

The original production Calendar, Today views, picker, mode filtering and
weekly-target duplicate suppression remain unchanged. This phase adds the
guarded data path and its candidate controls; complete original-interface
integration remains a later stage.

## Typed operations and retained data

All writes use the existing `change_ancillary` endpoint. The original
operation pins the board revision and contains the complete project ID,
selected day and exact schedule row revision.

| Command | Preconditions | Result |
| --- | --- | --- |
| `create_schedule`, row base 0 | No occurrence row exists | One plain INSERT of `{done:false}`, row revision 1 |
| `set_schedule_done` | Exact positive row revision, existing active occurrence, changed boolean value | Change only `done` |
| `remove_schedule` | Exact positive row revision and existing active occurrence | Mark the row removed while retaining its payload verbatim |
| `create_schedule`, positive row base | Explicit Schedule again for a valid removed occurrence | Restore the same row and reset only `done:false` |

No payload `u` clock is introduced. An older `u` or any other unknown
extension remains unchanged. Historical object payloads with no `done`
field are read as open; nonboolean values remain held rather than being
coerced. Existing malformed rows, including malformed removed rows, cannot
be replaced through creation.

The private receipt retains the complete prior row for edits, removal and
re-add. Physical DELETE remains fenced. Each accepted operation advances
the occurrence revision and board revision once. A separate row fence
independently validates the mapped identity and exact permitted transition.
Failed post-write confirmation raises an exception so the row, revision,
history effects and receipt cannot partially commit.

Receipt replay precedes current mapping, availability, presence, removal
and revision checks. A lost acknowledgment therefore replays the original
operation even if later legitimate actions changed the occurrence. Competing
operations are serialized by the existing board lock. A stale board or row
base retains the original intent for review; it is not silently rebound.

## Admission and unavailable targets

Previously, every `sched:` key was an unknown row kind and could hold an
otherwise supported mixed board. Admission now recognizes a real date plus
an exact unique project mapping in the original and private inventory.
The complete project suffix is preserved. Invalid dates, orphan identities,
ambiguous mappings and unknown row kinds remain held.

Recognition is separate from action eligibility. A recognized occurrence
continues to exist when it is removed, its payload needs review, or its
project becomes Special or fully archived. Those conditions do not erase
the record or disable unrelated supported checklist work.

Cost-owned projects are excluded. Special targets, projects whose assigned
groups are all archived, and logically removed source projects are unavailable
for candidate schedule writes. Fully archived targets being held is narrower
than the original picker, which can still list them; it follows the original
Calendar's archive visibility and is an explicit candidate limitation. The
legacy picker and stored schedules are preserved.

## Projection and offline recovery

The new authenticated `read_schedule(board, day)` endpoint returns the exact
owner, board, enrollment epoch, board revision and selected day. It exposes
mapped project labels, availability, occurrence revision, removal state and
completion only. Unknown payload fields and original record bodies are not
returned. This is the 25th namespaced endpoint and follows the same isolated
writer, fixed search path and authenticated-only grant pattern.

These details stay in memory and clear on refresh, date change, offline
transition, error, scope change or disposal. They do not expand durable
ancillary snapshots. The existing queue stores only the explicit typed
change, including its day and row base, before the first network refresh.
Confirmed receipts remove that queued intent through the existing recovery
path. Pending work survives disconnects, lost responses and reloads unchanged.

## Validation and release boundary

Node coverage checks exact command grammar, real dates, identity preservation,
row revisions, scoped projections and lifecycle eligibility. Disposable
PostgreSQL acceptance checks original record formats, retained extensions,
recognition versus availability, direct row fences, stale/concurrent writes,
receipt replay and rollback. Mounted Chromium exercises actual controls,
cancellation, delayed date responses, offline/reload recovery and scope cleanup.
All four required GitHub checks must pass on the final commit.

The app/cache build is v205. `REVISION_MOUNT_ENABLED` remains false and both
installation guards remain `UNQUALIFIED`. This is repository development
and synthetic acceptance only. Hosted installation, live permission changes,
enrollment, production activation and automatic merge are outside this phase.

## Remaining phases

| Work | Status at this candidate |
| --- | --- |
| Tapal compatibility #143, shared folders #144, Timeline/Inbox/standalone goal links #145 | Merged |
| Personal links and routine/place definitions #146; routine/place activity #147 | Merged |
| Saved Chat references on goals #148 | Merged |
| First-use Timeline/Inbox and transfer into an absent Timeline #149 | Merged |
| Calendar scheduling lifecycle #150 | Merged |
| Target/Sphere membership and ordering | [Next checkpoint](a2c-target-sphere-ordering.md); atomic changes across target order and project flags/ranks |
| Special Flow ordering | Pending; preserve historical sequence references and handle ambiguous task IDs |
| Other ancillary operations | Pending: Wishlist/Cost ownership, other reserved rows, held rename/delete and historical compatibility |
| Mixed-board offline editing and complete original-interface integration | Pending |
| Code sharing and Command Centre qualification | Pending |
| Recovery and enrollment retirement | Pending |
| Consolidated hosted qualification | Pending; prepare the concrete candidate before seeking installation approval |
| Controlled installation/activation and A2D Windows, Android and iPad acceptance | Separate owner-approved stage |

A1 Roadmap synchronization and cross-application acceptance continue in
parallel. Independent Weekly Focus development does not wait on those
projects. Previously held Vault/private-field and legacy-inline cases remain
held. No user PC task or additional expenditure is required for this phase.
