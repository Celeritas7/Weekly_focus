# A2C — First-use Timeline and Inbox

Base: merged PR #148, `a2f906cb637b8da715695934217bc8f285c55687`.
Saved Chat references on goals are merged. This checkpoint continues
[the previous phase and pending list](a2c-goal-chat-attachments.md).

Merged as PR #149 at `dcd9f02d9bcffa3600bc7abaf6662ce58c7f7d44`.
Continue with [Calendar scheduling and the updated pending phases](a2c-calendar-scheduling.md).

## Application behavior

The original application creates its Timeline or Inbox document when
the user first saves a note or item. The dormant revision-aware view
previously held those actions whenever the document was absent. This
candidate enables the existing Add Timeline note, Add Inbox item and
multiline Inbox paste controls for an empty section. Reading, loading
details and cancelling an action do not create an empty document.

The same typed `append_timeline`, `append_inbox` and `append_inbox_batch`
commands now create a truly absent reserved row. A first Timeline note
uses the original `{id,t,ts,done:false,loc:""}` shape inside `{notes,u}`;
an Inbox item uses `{id,t}` inside `{items,u}`. The first paste creates
all accepted items in one operation. Existing batch limits remain 50
items, 4,000 characters per item and 32,000 characters in total.

Moving an existing Inbox item into an absent Timeline is also supported
through the existing `move_inbox_to_timeline` command. Its text, optional
day and place become a Timeline note, whose ID comes from the original
operation UUID. The source is removed only in the same transaction that
creates the destination. The private receipt retains the complete
original source item, its position and the destination ID. Historical
source text is preserved without truncation or a new length limit.

## Absence and existing records

The scoped projection distinguishes three cases:

| Stored state | Projection | Allowed behavior |
| --- | --- | --- |
| No reserved row exists | `{revision:0,items:[]}` | Explicit first append, first paste, or transfer into Timeline |
| Existing supported row | Positive row revision and existing item identities | Existing exact editing behavior |
| Existing removed or malformed row | `null` | Held for review; no replacement or repair |

Removed rows remain visible to classification and cannot be mistaken for
absence. Revision zero is valid only with an empty item list. Editing,
completion, removal and transfer from Inbox still require an existing
item. An absent source cannot create a destination.

The writer selects the exact authenticated owner, board and reserved
key, including removed rows. Creation uses a plain INSERT of the final
populated payload. It never upserts over an existing row or writes an
empty placeholder. The new row starts at revision 1 and the board
revision advances once. A separate row fence validates the original
document shape and permitted append grammar.

Both sides of a transfer, their clocks and all preconditions are checked
before the first mutation. Every failed post-write confirmation raises
an exception so the complete transaction rolls back. Existing document
extensions, other items, histories, permissions and unrelated rows stay
intact. This is explicit initialization of an absent row, not a claim
that the row never existed historically. Historical recovery remains a
separate stage.

## Cached data and interrupted work

Earlier candidates represented an absent reserved row as `null`. The
fresh authenticated projection can therefore refine that value to the
exact revision-zero empty representation without a board write. The
client permits only this refinement and previously supported projection
expansions. Every other retained field and list must still match at the
same board revision. A positive row becoming absent, an absent row
becoming held, a nonempty revision-zero list, unknown fields and other
same-revision changes remain blocked.

The original persisted snapshot is retained at the same revision. No
pending operation is rewritten, rebound to a newer base or replaced by
a newly generated ID. A newer observed revision can update the snapshot
while retaining the original operation until its receipt is confirmed.
Receipt replay precedes presence and stale-base checks, so a lost
acknowledgment cannot duplicate first-use records or a transfer. Competing
first-use operations are serialized by the existing board lock and
revision precondition.

Existing note contents, dates and places remain on-demand details held
in memory. Durable projections contain identities, revisions and
completion flags; the existing queue stores explicitly submitted typed
changes needed for recovery.

## Validation and release boundary

Node tests cover the zero-revision contract, exact edit eligibility,
narrow projection compatibility and unchanged pending work across process
restarts and interrupted acknowledgments. Disposable PostgreSQL coverage
checks first note/item/paste, atomic transfers, removed and malformed
rows, concurrency, stale operations, replay, independent insert fences
and rollback after a failed source update. Mounted Chromium exercises
the existing controls, cancellation, cache upgrades and interrupted
first-use saves. All four mandatory GitHub checks must pass on the final
commit before the candidate is ready for review.

The app/cache build is v204. The original legacy interface remains in
place, `REVISION_MOUNT_ENABLED` remains false and both SQL installation
guards remain `UNQUALIFIED`. This phase changes repository code and
synthetic acceptance fixtures only. Hosted installation, live permission
changes, enrollment, activation and automatic merge are outside it.

## Remaining phases

| Work | Status at this candidate |
| --- | --- |
| Tapal compatibility #143, shared folders #144, Timeline/Inbox/standalone goal links #145 | Merged |
| Personal links and routine/place definitions #146 | Merged |
| Routine completion and place activity #147 | Merged |
| Saved Chat references on goals #148 | Merged |
| First-use Timeline/Inbox and transfer into an absent Timeline #149 | Merged |
| Calendar scheduling lifecycle | Next candidate; see linked checkpoint |
| Other ancillary operations | Pending: target/Sphere ordering, Special Flow, Wishlist/Cost ownership, other reserved rows, held rename/delete and historical compatibility |
| Mixed-board offline editing and complete original-interface integration | Pending |
| Code sharing and Command Centre qualification | Pending |
| Recovery and enrollment retirement | Pending |
| Consolidated hosted qualification | Pending; prepare the concrete candidate before seeking installation approval |
| Controlled installation/activation and A2D Windows, Android and iPad acceptance | Separate owner-approved stage |

A1 Roadmap synchronization and cross-application acceptance continue in
parallel. Independent Weekly Focus work does not wait on those projects.
Previously held Vault/private-field and legacy-inline cases remain held;
this slice does not complete the entire ancillary phase. No user PC task
is required for this repository phase.
