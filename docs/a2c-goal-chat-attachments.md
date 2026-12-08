# A2C — Saved Chat references on goals

Base: merged PR #147, `07f7bf5afb2b7fd835459d0793181f5c7b08ef19`.
PR #146 is also merged. This checkpoint supersedes the older handover
that stopped at #145/#146.

Merged as PR #148 at `a2f906cb637b8da715695934217bc8f285c55687`.
Continue with [first-use Timeline/Inbox and the updated pending list](a2c-timeline-inbox-first-use.md).

## Application behavior

The original application already attaches saved Chats to goals. This
candidate adds that operation to the dormant revision-aware view through
the existing `change_ancillary` endpoint. The user opens a goal's links,
loads saved Chat labels, selects an active Chat and confirms attachment.
Cancelling leaves the goal and saved Chat unchanged. No source URL is
opened by selection or confirmation.

The typed command contains the goal ID, a fresh link ID, the exact
`__c:` source key and its observed revision. The server reads the active
source from the same authenticated owner and board, then derives the
inner `cid`, title, URL and `web`/`chat`/`code` category. Link titles follow
the original trimmed 120-character convention and default labels. Claude
categories require exact host names, including the supported `www`
variants; lookalike domains remain ordinary web links. Existing source
content, private extensions, folder, ordering, clocks and revision remain
unchanged.

The writer requires the original board revision and exact source
revision. Missing, removed, trashed, malformed, inline/ambiguous or
otherwise unsupported sources are held. Unsafe or absent HTTP(S) source
URLs, reused link IDs and duplicate source IDs or URLs are also held.
No automatic source repair, URL normalization or conversion occurs.
A separate source-aware row fence verifies the exact append against the
saved Chat; the standalone-link fence is not broadened to accept an
arbitrary client-supplied `cid`.

Existing reference controls continue to activate/deactivate or detach
the resulting link. Detachment changes only the goal reference and keeps
the prior link and position in the existing private receipt. Direct URL
editing of source-linked references stays held. Later source changes do
not silently rewrite existing goal links; automatic refresh is outside
this candidate.

## Recovery and data boundaries

The existing single-operation queue retains the original operation ID,
board base revision and typed source identity/revision. A committed
receipt is resolved before rechecking the current source, so a lost
response can replay safely even after the source is subsequently changed
or moved to Trash. An uncommitted stale selection requires review; it is
not silently rebound to a newer source version.

Picker labels are fetched on demand through the existing scoped label
read, kept in memory and cleared on refresh, offline transition, error,
scope change or disposal. The pending attachment command contains no
source title, URL, notes, credentials or custom fields. The resulting
goal link intentionally saves its title and URL and appears in the
existing durable goal-link projection. Source notes and private fields
are not copied into the link or new attachment receipt.

## Validation and release boundary

Node coverage checks the typed grammar, active source selection, exact
revision and identity-only intent. Disposable PostgreSQL acceptance
checks source-derived fields, unchanged originals, stale and foreign
scope refusals, duplicate/ambiguous data, independent row fences and
receipt recovery. Mounted Chromium acceptance covers selection,
cancellation, interrupted acknowledgment, reference-only detachment and
offline/scope cleanup. Use synthetic data throughout and require all
four mandatory GitHub checks on the final commit before recommending
merge.

The original legacy interface is unchanged. Both installation guards
remain `UNQUALIFIED`, and the production revision switch remains false.
This is repository development only: no hosted SQL, live permission
changes, enrollment, deployment, activation, automatic merge, additional
expenditure or user PC task.

## Remaining phases

| Work | Status at this candidate |
| --- | --- |
| Tapal compatibility #143, shared folders #144, Timeline/Inbox/standalone goal links #145 | Merged |
| Personal links and routine/place definitions #146 | Merged |
| Routine completion and place activity #147 | Merged |
| Saved Chat references on goals #148 | Merged |
| First-use Timeline/Inbox and transfer into an absent Timeline | Next candidate; see linked checkpoint |
| Other ancillary operations | Pending: schedule/target/flow, Wishlist/Cost ownership, other reserved rows, held rename/delete and historical compatibility |
| Mixed-board offline editing and complete original-interface integration | Pending |
| Code sharing and Command Centre qualification | Pending |
| Recovery and enrollment retirement | Pending |
| Consolidated hosted qualification | Pending; prepare the concrete candidate before seeking installation approval |
| Controlled installation/activation and A2D Windows, Android and iPad acceptance | Separate owner-approved stage |

A1 Roadmap synchronization and other cross-application acceptance remain
parallel. Continue independent Weekly Focus development while those
repositories progress. All previously documented Vault/private-field,
legacy-inline and other held exceptions remain pending; this slice does
not declare the entire ancillary phase complete.
