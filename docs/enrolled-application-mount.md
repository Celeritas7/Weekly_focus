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


## A2C — Candidate ordinary-board lifecycle

The disabled-by-default candidate adds two authenticated RPCs,
`wf_rev_ordinary_lifecycle` and `wf_rev_list_inventory_boards`, to the
unqualified installation draft. Creation requires a fresh exact-owner
ordinary disposition, an unused permitted name, and no retained local
evidence. No raw inventory upsert is used as a fallback.

The candidate's ordinary removal is **logical retirement, not physical
deletion**. Only a board created by this lifecycle, still empty of inventory,
entries, groups, history and known enrolled receipt/inbox evidence, is
eligible. Existing ordinary boards are not automatically adopted.
The inventory row and lifecycle identity remain; a retired scope is held
and excluded from the candidate board list. Legacy writer fences reject
subsequent changes to the retired scope. The original local cache and
pending/recovery evidence are not cleared. Nonempty or uncertain scopes
are held; the browser never retries an uncertain mutation automatically.

The candidate's selected-board menu uses the exact RPC outcome before
switching boards. No mutation is dispatched offline or over known local
recovery evidence; the local writer is suspended during retirement and
fresh admission is required after refusal. Disposable SQL and mounted
browser tests cover creation, duplicate names, scope isolation, retained
records and refused retirement. The ordinary lifecycle RPC requires
READ COMMITTED and takes short-lived NOWAIT relation locks; broader hosted
concurrency and administrator/other-transaction qualification is still
required. This does not qualify existing populated-board deletion or
complete cross-app retirement. Code and Command Centre transport
admission, mixed-board ancillary editing, cross-app qualification and
hosted recovery remain separate work.

The release switch remains false and the installation fingerprint remains
UNQUALIFIED. No production database, permissions, hosted service, or
existing board data is changed by this repository preparation.


## A2C — Ancillary Code and Command Centre scope boundary

The Code library belongs to the fixed reserved `wf-code` board and the
authenticated account, not the selected Weekly Focus board. The candidate
opens its existing owner-specific device store and obtains a narrow transport
only with the current Auth owner/token. Each network operation independently
checks the reserved board's disposition. An unavailable, held, retired or
enrolled Code scope never falls back to an ordinary writer. The adapter
permits only Code file/folder metadata listing, exact record reads,
insert-if-absent and compare-and-swap replacement (including tombstones).
Original Code revision tokens, exact legacy predicates, local conflict copies,
and offline queues remain in use. Account/token transitions and abort signals
invalidate the old transport; no general table client is exposed. Existing
Code share links and sharing permissions are not changed. Share creation,
rotation and other sharing mutations are held in the candidate; the separate
share-data access contract still needs qualification.

The configured Command Centre board is checked independently of the selected
board through an explicit read-only `WF_CC_SYNC.reviewScope()` diagnostic.
Even an ordinary disposition does not authorize writes to shared Command
Centre settings, alerts or singleton team state. The enabled candidate's
browser sync stays held, and the existing trusted revision reflector remains
isolated. No browser service credential or shared-table fallback is introduced.

Repository tests exercise exact scoped Code predicates, admission refusal,
offline/account transitions, and the ancillary broker in the actual mounted
Auth shell with a synthetic Code table response. These are not hosted Code
acceptance or full candidate Code UI/physical-device qualification. The
held-board view can still make the Code screen inert; independent navigation
from held boards and Code sharing remain pending. Hosted CC authority and
actual cross-app writer qualification remain prerequisites. No SQL changes,
production enrollment, activation, new hosting or permission changes are
made. The release switch remains false and the existing disabled production
paths continue using their existing transports.


## A2C — Limited mixed-board checklist editing

The unqualified candidate recognizes a fourth explicit disposition,
`mixed`, only for an enrolled, created, open board with at least one
independent ordinary entry that passes the existing exact inventory mapping
and mixed-completion predicate. Unknown non-project records, shared or
occurrence markers, missing inventory and nonmatching mappings retain their
existing hold behavior. The new `wf_rev_read_mixed` endpoint returns only
the mapped checklist entries, bound to the verified subject, board and epoch;
the separate full lifecycle snapshot is not used as a mixed editor.

The limited candidate pane can complete or reopen eligible flat tasks using
the existing revision-bound completion RPC, durable operation identity and
read-before-confirmation flow. It rechecks mixed admission and the target
projection before sending; it cannot invoke flat task editing, advanced
checklist editing, lifecycle, Roadmap, CC or ordinary table writers. Prior
legacy evidence and incompatible queued operations remain held for review.
No automatic rebasing or discarding of an incompatible operation is added.
The full board UI is held rather than populated with an incomplete snapshot.
Offline edits in this pane are held; any already-durable operation is kept
for subsequent verified online reconciliation. A mixed protection marker
cannot authorize a full offline mount or legacy fallback.

The actual candidate SQL is exercised against disposable PostgreSQL for
projection scope, flat completion and preservation of co-resident records.
The mounted browser fixture uses the isolated activation writer with a
synthetic mixed disposition/projection to exercise the real UI route.
This is not full mixed-board editing, deployed device or hosted acceptance.
Metadata, focus groups, Vault, Code, Cost, shared/occurrence tasks and
other unsupported operations still require compatible writers or explicit
qualification. The original two UNQUALIFIED installation guards and
production revision switch remain unchanged.


## A2C — Mixed-board typed flat checklist writers

The restricted mixed-board pane now extends its existing completion/reopen
route to adding, renaming, parking/returning, reordering and tombstoning
ordinary mapped flat tasks. The existing typed flat-edit RPC and field
validator are reused, with the same owner, board, epoch, mapping, receipt
and revision checks. Other supported flat-edit fields retain their existing
server validation; their full settings UI is not part of this pane.
Reorder includes all identities, including hidden tombstones. No raw
whole-row writer, project lifecycle command, advanced nested/recurring
writer, Roadmap handler or CC handler is admitted to this pane.

Before submission the displayed revision must still match the authoritative
mixed projection. The durable queue retains the original identity and base.
A newer observed revision permits replay of an already queued exact
operation through the typed RPC, which can return its receipt or a stale
conflict but cannot apply it at a new base. This specifically covers lost
replies after add or remove, when current eligibility alone would reject
the already committed operation. No automatic rebase is introduced.

Disposable PostgreSQL assertions cover flat edit application, receipt
replay, reused IDs, stale conflicts, tombstones, sibling preservation and
unchanged ancillary/inventory records, with shared, unknown, missing and
mismapped scopes still held. Mounted Chromium assertions exercise the
controls and synthetic lost add/remove replies using the isolated writer.
These are repository tests, not hosted or physical-device acceptance.

Offline mixed edits, the full mixed board UI, ancillary record writers,
nested/recurring operations, Code sharing and CC qualification remain
pending. Both installation guards remain UNQUALIFIED and the production
revision switch remains false. No hosted data or permissions are changed.


## A2C — Mixed-board nested and recurring checklist writers

This candidate supersedes the flat-only restriction for exact mapped mixed
checklist targets. It reuses the existing advanced command grammar, pure task
engine, graph validation and revision-bound transaction. No new public RPC,
role grant or legacy mutation authority is added. The server still excludes
Cost requests, unknown/shared/occurrence scopes, missing or mismapped
inventory, and Roadmap dispatch on mixed boards.

The limited mixed pane now supports nested task creation, eligible parent
selection, sibling reordering, parent completion only after its active
descendants are complete, archive/restore and retained task identities.
Branch tombstoning is deliberately disabled in this pane; branch archive is
the supported reversible action. Malformed or cyclic checklist graphs hold
editing rather than being normalized into replacement records.

Repeat, weekly schedule enable/disable, next completed run and explicit due
weekly run use the existing server transaction. Completed-run history and
inactive/tombstoned tasks are preserved. The due-time decision remains
server-authoritative with its existing Japan-time weekly boundary. A weekly
run uses the existing deterministic operation identity. The mixed pane does
not start a new automatic scheduler; a user must explicitly request the due
rollover online. Receipt recovery resends only the original durable identity,
intent and base; newer observations never turn it into a fresh edit.

Disposable PostgreSQL assertions exercise nested graph guards, archive/restore,
repeat and due run history, original receipt replay, stale conflicts,
foreign epochs and unchanged sibling/ancillary/inventory rows. Mounted
Chromium assertions cover actual mixed controls with the isolated writer,
including lost child-add and next-run acknowledgments. These are candidate
tests, not hosted or physical-device acceptance.

The full mixed board editor, ancillary record writers, full settings UI,
offline mixed edits, automatic mixed weekly rollover, Code sharing and
trusted CC qualification remain pending. Both UNQUALIFIED guards and
the disabled production revision switch remain unchanged. No hosted SQL,
permissions, enrollment or production records are changed.


## A2C — Mixed-board existing goal and focus-group names

The candidate adds two namespaced endpoints for a narrow ancillary
projection and typed rename command. Only existing, independently admitted
mixed scopes may use them. The projection contains stable goal/group IDs
and names, not goal links, notes or other ancillary payloads. Malformed
goal metadata is held rather than converted.

The command uses the existing owner, board, epoch, board revision,
maintenance/advisory lock and durable receipt model. Goal renames change
one existing name in the original board document; the fence requires the
same ordered goal identities and all other fields. Focus-group renames
change only the name and update timestamp on the original group row. The
candidate adds a scoped writer policy and column-limited group update
grant, not a new browser role or general group writer. Group creation,
membership changes, archive, removal and whole-document edits remain held.
Goal links, references, target order, group membership, notes, focus,
archive state, and unrelated records remain intact.

The mounted mixed pane uses the shared single-operation revision queue.
A stale operation is never rebased automatically; lost acknowledgments
are recovered with the original operation ID, base and intent. Exact
PostgreSQL assertions exercise existing rows and retention, while Chromium
uses a synthetic ancillary transport in the mounted Auth fixture.
No full metadata UI or hosted acceptance is claimed. Offline mixed editing,
remaining ancillary writers, sharing, trusted CC and recovery/retirement
remain separate gates.

Both UNQUALIFIED installation guards and the false release switch stay
unchanged. No hosted permissions, data, enrollment or activation are
authorized by this PR.


## A2C — Mixed-board goal/group creation and associations

This candidate extends the existing rename endpoints without adding any
public RPC or browser role. Goal creation appends one newly identified
definition to an existing valid board metadata row; group creation adds
one empty, active group with the next ordering value. Existing names,
IDs, links, notes, ordering and definitions are retained. A missing or
malformed board metadata row is not reconstructed. The expanded projection
contains only definition names, IDs, mapped project association IDs,
lead-goal IDs and live group IDs.

The same board revision serializes checklist and ancillary commands.
An association command addresses one exact mapped project, one existing
goal or live group and a boolean desired membership. The goal writer
changes only the original entry's goals array; a group membership writer
changes only the exact relationship row. Explicit removal retains the
prior association evidence in the private operation receipt. Goal removal
that would unset a lead remains held; group removal that would leave
only archived memberships remains held, as do archived-group edits and
membership removal with unreviewed incoming foreign keys. Goal/group
definition deletion, group archive/restore, lead changes and goal links
remain separate dependency-sensitive commands, not raw table writes.
Existing malformed association arrays and unknown IDs are preserved.

The mounted candidate shares the existing one-operation queue and original
receipt recovery. The earlier name-only snapshot can be read with the
expanded projection at an unchanged revision only when its two original
lists still match exactly. The original snapshot remains until a newer
revision is confirmed. There is no automatic rebase or replay across
accounts, boards or epochs.

Disposable PostgreSQL tests exercise creation, exact associations,
lead/visibility holds, row retention, stale conflicts and original receipt
replay. Mounted Chromium tests use the synthetic ancillary transport
to exercise the actual controls, including lost creation acknowledgment.
Hosted catalog dependencies, triggers, and physical-device behavior remain
unqualified. No production change is authorized: both installation guards
remain UNQUALIFIED and the revision release switch remains false.


## A2C — Mixed-board goal links, lead projects and group archive/restore

The candidate extends the existing typed ancillary endpoints without
adding a public RPC. A goal link can be appended with a fresh identity,
title and standalone HTTP(S) URL, or toggled inactive/active. Existing
link order, IDs, attached chat/Code references, unknown fields and source
records remain intact. Malformed link lists are held. Link removal,
changing existing destinations, saved-chat attachment creation and
broader Vault/Chats operations remain separate work.

A lead command sets one existing goal's lead to an exactly mapped project
already assigned to that goal, or explicitly clears its lead. It does
not implicitly add or remove a goal membership. Prior lead/link state
is retained in the private receipt, and the row fence checks that only
one lead key or one goal's link list changes.

Group archive/restore is reversible and retains group fields, IDs,
membership and the prior group row in the operation receipt. Archiving
is allowed only when every member is mapped and has another live group
(or the group is empty), so no project is hidden and target order is not
silently pruned. Restore permits mapped members only. Archiving groups
that would hide a project, definition deletion, and broader visibility
and target-order transitions remain held.

All operations use the same board revision, exact actor/epoch scope,
durable operation ID and original receipt replay. Expanded projection
compatibility accepts an older retained projection at the same revision
only when its previously observed fields match. Disposable PostgreSQL,
Node and mounted Chromium regression tests cover these boundaries.
Browser ancillary responses are synthetic; hosted and physical-device
acceptance are not established.

The release switch remains false and both installation guards remain
UNQUALIFIED. No hosted installation, enrollment, permission changes,
activation or record modifications are authorized.


## A2C — Existing Vault/Chats record recovery and chat favourites

The mixed-board candidate now admits two additional typed ancillary
commands: restore an existing retained Vault/Chats tombstone, and set
or clear the star flag of an active Chat. Both require an independently
verified mixed board, its exact current board revision and a valid
separate record row whose embedded ID matches the row identity. A
malformed row, ambiguous legacy inline copy, foreign scope or stale
operation is held. No new record is fabricated or migrated.

Restoration removes only the trash marker and advances the outer row
clock; the embedded record, private fields, extensions, original source
links, folder and ordering fields remain unchanged. Chat favourites
change only the star flag and outer row clock. The row fence enforces
these exact transitions. Original deletion/star markers are retained in
private receipts. The existing history trigger remains unchanged.
There is no automatic purge or new deletion command.

The durable ancillary projection includes only record IDs, revisions,
trash/star flags and a held-row count. The separate label endpoint is
called only when the user requests labels online, with the exact verified
owner, board, epoch and board revision. The UI keeps labels in memory,
clears them on refresh, offline transition or scope disposal, and never
adds them or record bodies to the new durable snapshots or operation
intents. The full original Vault record is never returned by this
projection. Existing legacy recovery evidence remains untouched.

Disposable PostgreSQL assertions exercise exact candidate restoration,
favourite transitions, original receipts, inline-copy holds and
projection privacy. Mounted Chromium uses synthetic record labels and
state, verifies no label is written to localStorage and exercises
lost-reply recovery. This is not hosted or physical-device acceptance.

Full Vault/Chats content editing, creation, folder/link management,
deletion, migration of inline records and Tapal import compatibility
remain pending, alongside Timeline and Inbox writers. No hosted
installation, permissions, enrollment or production data are changed.
Both UNQUALIFIED guards and the false production release switch remain.


## A2C — Mixed-board Timeline and Inbox compatibility

The candidate adds typed operations for appending a Timeline note or
Inbox item, completing/reopening a Timeline note, assigning or clearing
an Inbox day/place, and moving an Inbox item to Timeline. Existing
reserved rows must be present and contain valid, distinct record
identities. Missing or malformed documents are held, not replaced with
empty lists. No automatic repair, bulk paste, deletion, or new reserved
row initialization is introduced.

Each operation uses the original board revision, actor, epoch and
durable operation identity. Existing document extension fields and
unaffected records are preserved. The Inbox-to-Timeline transfer
removes exactly one source item and appends its destination note
within the same database transaction. The destination ID is the
original operation ID; replay cannot create a second note. The
private receipt retains the original Inbox record, including its
unknown fields and destination identity. Existing timestamps, days
and places are preserved on unaffected records; a new undated note
uses the server's Japan-time local timestamp.

The durable ancillary projection contains only record IDs, document
revisions and completion flags. A separate explicitly requested
online projection returns note text and dates/places for display in
memory, not in the durable snapshot. Explicitly entered new text or
day/place changes are stored as typed pending intents until confirmed;
existing note content is not copied into the new client queue when
completing or moving a note. Details are cleared on refresh, offline
transition, and scope disposal. Existing legacy recovery evidence
remains unchanged.

The exact candidate PostgreSQL tests cover appends, date validation,
completion, atomic transfer and replay, retained source/sibling data,
and account/scope isolation. Node and mounted Chromium tests cover
strict projection validation, UI operations and synthetic interrupted
transfer recovery. Hosted and physical-device acceptance remain
unverified. Both UNQUALIFIED installation guards and the false
production release switch remain unchanged.

Full mixed-board Timeline/Inbox editing, including multi-line paste,
deletion, missing-row initialization, and integrated original views,
remains pending alongside broader Vault/Chats and offline editing.
No hosted database operations, permissions, enrollment or activation
are authorized by this change.


## A2C — Selected existing Vault and Chats field editing

The dormant mixed-board mount adds a separately requested editor for
one verified active separated record. The online projection is bound
to the exact owner, board, epoch, board revision and record revision;
old values are displayed in memory only. It never includes arbitrary
record bodies, credentials, custom secret fields, imported source
data or other extensions. Vault title/folder, Chat title/folder/link,
Vault link/notes for the link and discussion categories, and Vault
prompt text/notes are the admitted fields. Unknown categories retain
only title/folder support. Blank folder clears to the original null
convention. Existing malformed values, malformed clocks, trash,
inline duplicates, stale revisions, invalid values and scope changes
are held, not repaired.

Each typed field replacement advances the outer and embedded record
edit clocks and changes exactly the selected JSON path. The protected
row fence independently checks the exact transition. A private receipt
retains the previous field (including presence) and clocks. Siblings,
record identity, ordering, custom fields, secrets, source references
and unknown extensions are unchanged. Existing history remains intact.
Only explicitly submitted new values use the existing durable queue;
the UI warns not to enter credentials or secrets. Old values are not
inserted into new snapshots or intents, and private pending edit text
is not echoed in the general status message. The editor clears on
refresh, offline transition or scope disposal. Unsubmitted input is
not an offline draft; submitted intents retain their original identity
for replay and conflict review.

The candidate adds exact disposable database, Node and synthetic
mounted Chromium tests. Credential/structured address/bank/card
editing, category/shape changes, custom fields, record creation,
tag/colour and folder-definition management, deletion, legacy inline
migration, Tapal compatibility and full offline editing are deferred.
Both UNQUALIFIED guards and the false production release switch remain.
No hosted SQL, permission changes, enrollment or activation are authorized.


## A2C — Existing record management: reversible Trash and Chat appearance

The candidate admits a one-record Trash command, using the existing
per-record row, exact board revision and durable operation identity.
The SQL writer adds a positive numeric deletion timestamp equal to
the new outer record clock. The protected row fence independently
requires that every other field (including the complete embedded
record, its clock, source references, private fields, ordering
and extensions) remain byte-for-byte equivalent as JSON. Existing
restoration removes the marker without replacing the record.
Previous marker presence and clock are retained in private receipts.
The selected editor and further mutations are held while trashed.
There is no permanent deletion, purge, batch deletion, or migration
of inline records in this candidate. Legacy expiry behavior is not
changed; enrollment retirement and compatibility with legacy trash
handling require separate qualification before activation.

Chat appearance editing uses the original application's four tag
codes and nine colour values. The selected editor returns the current
allowed tag/colour as strings for display only. Typed inputs are
converted to the original storage representation: a cleared tag
becomes JSON null, a chosen hue is numeric, and folder colour removes
only the hue key. Unexpected old tag/colour values are held for that
field, not rewritten. Other Vault categories do not receive Chat
appearance commands. The field-level fence checks both edit clocks
and permits exactly the designated path.

Disposable PostgreSQL, Node and synthetic mounted Chromium tests
cover the allowed grammar, no-op/stale/foreign/inline holds, original
field preservation, a cancelled Trash confirmation and lost-response
replay with restoration. The existing durable projection is unchanged.
Creation of new separated records, custom folder definitions and
ordering, credential/structured Vault edits, Tapal compatibility
and full mixed-board offline editing remain separate pending work.
Both UNQUALIFIED guards and the false production revision release
switch remain. No hosted SQL, permissions, enrollment, activation
or additional expenditure is authorized.


## A2C — New separated Chat and ordinary Vault record creation

The candidate adds explicitly typed creation for a Chat and the
existing Vault link, important-link, discussion-link and prompt
templates. The original storage shapes are used, with a fresh UUID
under the existing row-key namespace and server-supplied edit clocks.
The client cannot supply arbitrary record JSON, credentials, custom
secret fields, source references, deletion flags or clocks. The
protected row fence independently reconstructs and compares the exact
allowed shape.

The existing board's record-order array must be valid, unique and
contain every live separated record of the selected category.
Existing stale/reserved order IDs are preserved and cannot be reused.
Inline records, malformed rows, malformed ordering or unknown order
hold creation for that category. An absent order can be initialized
only if there is no live record of that category. The new row and
single append to the original order are committed atomically, with
an independently checked order-only board fence, existing board
revision and durable operation ID. Original rows, the rest of board
metadata and the history trigger are unchanged. The receipt retains
the prior order and its presence flag. No ordering repair or
migration is attempted.

The ancillary projection adds only Chat/Vault creation-readiness
booleans; existing record identity snapshots remain content-free.
The mounted editor validates explicit template input, keeps unsubmitted
values in memory and retains the typed new-record draft before its
first network refresh. A stale or interrupted submission keeps its
original operation and record IDs; replay cannot append twice.
A successful receipt must be followed by a verified projection
containing the new record. Existing content and prior pending
operations remain untouched. New submitted content is retained on
device until resolved; this is not a credential store.

Disposable PostgreSQL, Node and mounted Chromium tests cover
template validation, collision and reserved-ID refusal, old order and
sibling preservation, private projection, scope, replay and held
creation. Folder definitions and ordering changes, structured Vault
and credential entry, custom fields, Tapal compatibility, legacy
inline migration and offline mixed editing remain separate.
Legacy board-clock/order compatibility and physical-device tests
remain activation gates. Both UNQUALIFIED installation guards and
the false production release switch remain; no hosted installation,
enrollment, activation or additional expenditure is authorized.


## A2C — Shared custom folder definitions and stored record order

The existing shared `meta.cfolders` and `meta.cfoldHue` formats are
retained. The typed candidate can append one new custom folder, set
one existing folder's colour using the original palette, or clear its
override to return to automatic colour. Names from inventory cards,
custom folders and retained records are checked together, with
case-insensitive collision and reserved-name holds. Old definitions,
stale colour keys, assignments and all record bodies remain unchanged.
Malformed metadata or ambiguous record namespaces hold folder edits.

For `meta.cord` and `meta.vord`, only a swap of two adjacent live
records in the verified order is admitted. The complete original
array is retained, including all reserved and Trash positions; the
two live IDs exchange their slots without changing any other slot.
The original record rows, inner and outer record clocks and other
board metadata are untouched. A separate server-side row fence
reconstructs the exact allowed change. Each receipt retains the
previous affected metadata and its presence flag, with existing
board revision, owner and epoch checks and original operation ID.

The mounted editor loads the layout and record labels explicitly
online; folder names and the layout do not expand the durable
ancillary projection. Submitted layout changes use the same
local-first typed draft retention as creation. Node, disposable
PostgreSQL and mounted Chromium tests cover invalid input,
collisions, reserved positions, Trash and restoration, stale and
foreign scopes, private projection and lost-response replay.

The stored order controls do not change the legacy Chats view's
recent-activity sorting, which remains as originally implemented.
Renaming/deleting shared folders across existing records, structured
Vault and credential editing, Tapal compatibility, inline migration
and full offline mixed editing remain separate. Both UNQUALIFIED
guards and the disabled production release switch remain. No hosted
SQL, permissions, enrollment, activation or additional expenditure
is authorized.


## A2C — Existing structured Vault address editing

The selected-record editor now admits the original Japan, India and
legacy one-box address fields. Explicit Japan/India country values and
the original legacy indicators choose the field set. Ambiguous or
unrecognized country values hold the structured fields rather than
assuming a new shape. The existing title/folder edit contract remains
compatible. An old Japanese one-box name is available only when it
already exists; surname/given-name edits never delete it.

New address-field inputs follow the original NFKC half-width and kana
conventions and Japanese postal-code formatting. Optional Japanese
postal codes must be seven digits in 3-4 form, and Indian PINs six
digits; invalid old values are not silently repaired. Multiline legacy
street, romaji and notes fields retain internal line breaks. Server
validation requires the canonical typed value and the independent
record fence permits only the exact field plus the original inner and
outer edit clocks. Country changes, shape conversion, arbitrary JSON,
custom/secret fields, old address references and source links are not
admitted. Wrong-typed existing fields are held individually.

Address fields and the verified shape are returned only for an explicitly
selected active record, not in the durable ancillary snapshot. Existing
address content, custom secrets and Tapal source evidence are not added
to the device cache. A newly submitted single field is retained locally
before network refresh and until acknowledgment or explicit resolution,
using the existing typed queue; the editor warns to submit on a trusted
device. Previous values remain in private recovery receipts. The editor
clears on refresh, offline transition or scope disposal.

Disposable PostgreSQL, Node and mounted Chromium tests cover all three
shapes, wrong-shape and malformed fields, canonical input, owner/epoch
and revision boundaries, exact retained source and custom data, privacy
and lost-response replay. New structured address creation, country/shape
conversion, credential editing, custom-field editing, Tapal integration
and full offline editing remain separate work. Both UNQUALIFIED guards
and the disabled production switch remain. No hosted SQL, enrollment,
permission changes, activation or additional expenditure is authorized.


## A2C — New structured Vault address creation

New Vault addresses now use the original Japan and India templates
with an explicitly selected country. The candidate stores the legacy
`cat: "addr"` record format, `f.ctry` and the corresponding exact
country-specific fields, with the same title, folder, record identity
and server-supplied clocks as other separated Vault records. Every
field in the chosen template is a string; optional values may be
blank. New Japanese addresses use separate surname and given-name
fields, not the retained legacy one-box name. No older address shape,
country guessing, custom/secret fields, source references or arbitrary
record JSON are admitted by creation.

The client applies the original NFKC normalization, kana conversion,
seven-digit Japanese postal-code formatting and six-digit Indian PIN
validation. The server requires canonical typed values and independently
reconstructs the exact payload in the protected record fence. Only the
chosen country's fields are submitted. Other template inputs remain
in memory while switching choices; hidden country-specific fields are
not included in the creation intent. Existing structured and legacy
address records are not changed or converted.

The original record creation transaction inserts one fresh separated
row and appends its ID to the verified Vault order. Existing reserved
and Trash IDs, record rows, metadata and history remain unchanged.
Submitted address drafts are retained before network refresh and until
confirmed or explicitly resolved, with the existing trusted-device
warning. An interrupted acknowledgment replays the original operation
identity rather than creating another address. Existing private data
does not expand the durable projection.

Node, disposable PostgreSQL and mounted Chromium tests cover both
templates, explicit country, canonical values, hidden and wrong-shape
fields, malformed input, order preservation, collisions, stale and
foreign scopes, successful reopening and interrupted replay. Country
conversion, legacy inline migration, credential/custom-field editing,
Tapal import and full offline editing remain separate. Both UNQUALIFIED
installation guards and the disabled production release switch remain.
No hosted SQL, enrollment, permission changes, activation or additional
expenditure is authorized.


## A2C — Online-only private field replacement and existing custom fields

A separate one-time writer admits existing Login, recognized Keys and
Bank template fields and existing custom field labels/values in non-card
Vault records. It does not change category/country/key type, custom field
identity or secret classification, and does not create or remove custom
fields. Unexpected shapes or wrong-typed fields are held. Card records,
including card numbers and CVV, are not admitted to this writer. Other
ordinary record editing remains unchanged.

The selected private-field projection contains only exact scope, record
identity/revision, field references, filled flags and bounded custom
labels. No existing private values are returned. The UI uses blank
masked single-line inputs and explicitly warns that multiline input is
visible while typing. Replacement and clearing are separately confirmed.
Typed private values are submitted only while online; they are not placed
in ordinary local draft storage, snapshots, operation logs or new receipt
payloads. The original database record storage and history trigger remain
unchanged; this is not a new encrypted credential store.

Before sending a private replacement, the mounted client records only a
value-free receipt marker in the existing scoped outbox. The same send
lock is used across tabs. The server accepts at most one value-bearing
write for that operation identity, bound to owner, board, epoch, board
revision, record and slot. A value-free resolution checks the receipt
under the same board lock. If the write did not commit, resolution seals
the operation as cancelled so a delayed request cannot apply later. The
user explicitly acknowledges cancellation and re-enters the replacement
if necessary. No raw value or digest is retained in new private receipts.
The independent row fence checks the exact field and clocks. Existing
history preserves original data under the existing history policy.

Node, disposable PostgreSQL and mounted Chromium tests cover scope,
private-field grammar, shape and card holds, exact custom field and
sibling preservation, absence of values in projections/markers/receipts,
lost committed and uncommitted responses, sealed cancellation and
re-entry. Existing credential storage, transport/logging configuration
and physical-device privacy require explicit qualification before
activation. Credential creation, custom-field addition/removal and
secret classification changes, card storage policy, Tapal integration,
legacy inline migration and offline mixed editing remain separate.
Both UNQUALIFIED guards and the disabled production release switch
remain. No hosted SQL, permissions, enrollment, activation or additional
expenditure is authorized.


## A2C — New private records and custom-field management

The existing one-time private writer also admits fresh Login, Keys
and Bank records in their original templates. Login uses its existing
four fields, Keys requires a recognized explicit type (including the
multi-field integration shape), and Bank requires Japan or India.
The exact selected field set is reconstructed by an independent
record fence. The existing atomic separated-row creation and Vault
order append are reused. No record identity is replaced. New values,
titles, and custom labels are not persisted in local recovery markers
or new receipts. The only durable marker is the operation and record
identity plus a typed slot. Interrupted creation resolves or seals
the same operation without retransmitting the value.

Existing known non-card Vault templates with verified custom arrays
can append one explicitly typed custom field, mark an existing
non-secret field secret, or remove one confirmed field. New custom
fields default to secret; existing secret flags cannot be downgraded.
Malformed arrays and unknown categories hold structural changes.
The exact transition preserves every other custom row, field and
extension. Removal is captured by the existing history trigger, subject to its
unchanged 30-day retention and 100-snapshot-per-record cap. No new raw
values are stored in receipts. Existing
history/storage behavior remains unchanged.

The UI is online-only for these operations, with blank masked
single-line private inputs, visible multiline input warnings and
explicit confirmation. Template switching clears unsubmitted template
fields. No new card records, payment-card value handling, existing
country/key-type conversion, or secret declassification is introduced.
The candidate does not introduce an encrypted credential store.
Existing transport/log configuration, history and physical-device
privacy remain qualification gates. Tests use synthetic values only.

Both UNQUALIFIED installation guards and the disabled production
release switch remain. No hosted SQL, enrollment, permission changes,
activation, automatic merge or additional expenditure is authorized.

### A2C — Tapal source-linked address creation (candidate)

- Inspect original `vImportTapal`, `tapalToVault`, `tpStatus`, `tpSave` and Akatsuki R057. The legacy review is intentionally unchanged in this candidate; it can collapse duplicate source references and retain a stale record object. Do not treat that path as qualified for concurrent imports.
- The dormant mixed-board mount reads only the existing owner-filtered `akatsuki_addresses` view with the pinned authenticated token. A missing/incomplete/ambiguous list is held. Review one new sender/address at a time, with the original JP/IN mapping and explicit review of editable fields. No write to Tapal.
- New copies have the existing `src {app,kind,id,at,imp,base}` shape and an atomic append of a fresh record ID. Under the board lock, a source match in any separated Vault row (including Trash and ambiguous older kind-less references) holds creation. The row fence independently checks this. Old inline rows remain held by the existing creation gate. The one-time private receipt transport retains only the operation identity and slot, not the address fields or source reference; interrupted writes resolve or seal the same identity.
- Existing copied records are not replaced; use the selected record editor for exact individual fields. Automated re-import/merge of upstream changes, source freshness/authenticity independent of the authenticated client, legacy concurrent import and expired Trash evidence, live shared-view coverage/RLS, and physical-device acceptance remain explicit holds. No new hosted grants, SQL execution, installation, enrollment, production activation, or cost. Both installation guards remain UNQUALIFIED.
