# A2C — Wishlist ownership (Batch 1)

Base: main `eb6fed3` (after #116). Installer candidate and guarded mount only. The release switch (`REVISION_MOUNT_ENABLED`) stays false, and the installer stays UNQUALIFIED and not installed. Shell build v209.

## Ownership rule

The original `meta.wish` format on `__board` is kept. Each item's owner comes from its existing `ak` link. An item is writable only where the original app keeps the change on this board. Anything the original forwards to Cost stays held.

| Owner | Original item | Writable in revision mode | Held (why) |
| --- | --- | --- | --- |
| `wf` | no `ak`, or `ak.dir:"out"` that was withdrawn or never sent (`on`/`pub` false) | add, shop, needed-by + notes, bought/reopen, remove | — |
| `cost` | `ak.dir:"in"` (requested by Cost) | shop, needed-by + notes (the original keeps these local) | bought/reopen and removal: the original sends `done`/`open`/`cancelled` replies to Cost |
| `sent` | `ak.dir:"out"` with `on` or `pub` true | needed-by + notes, bought/reopen, remove (all local in the original) | shop: the original routes it through Cost's purchase plan (`ga_wf_purchase_plan_write`, not installed — #103) |
| `review` | malformed item fields or `ak` | nothing | not projected beyond its id |

Also held: ¥ send/withdraw/retry (publishes to Cost), `meta.wishFlow` shop runs, shop rename across items, other senders' purchase-board rows, and the removed `app:cost-requests` list (still excluded everywhere).

## Writer and fence

- `wf_rev_change_ancillary` admits `create_wish`, `set_wish_shop`, `edit_wish_detail`, `set_wish_done` and `remove_wish` under the exact board revision, with receipt replay.
- New items take the original shape `{id, shop, t, at, done:false}` with a UUID id. `at` and `doneAt` use the statement clock; the caller cannot supply them. Untick sets `doneAt:null`, as the original does.
- The `__board` fence reconstructs exactly one typed transition at the same statement clock (`wish_change_ok`). Sibling items, `ak` links, unknown item fields, `wishFlow` and all other metadata must be unchanged. No-ops are blocked.
- A duplicate-id or non-array `meta.wish` holds the whole list without repair. A board without `meta.wish` can take its first item.
- The private receipt keeps the exact prior item, including its Cost link, and nothing else.
- `wf_rev_read_wishlist` gives an owner-, board- and epoch-scoped projection on demand: id, owner, title, shop, done, needed-by, notes. It never returns `ak` contents, budgets, extensions or shop runs. The client discards it when the revision or scope changes.

## Mount

A "Wishlist" panel next to the board definitions: load on demand, add an item, and per item only the controls its owner allows (`wishActionAllowed`). Edits go through the same retained ancillary outbox as other A2C slices, including replay after a lost acknowledgment. It does not replace the original Wishlist screen; that belongs to Batch 2 (original-interface integration).

## Tests

- `tests/task-writers.cjs`: intent grammar, owner permissions, strict projection validation, 28 endpoint names.
- `tests/task-db/hosted_candidate.py` `check_wishlist_ownership`: owner projection, refused/blocked cases (Cost replies, Cost plan, review items, no-ops, duplicates, malformed lists, foreign owner), stale-base conflict, applied sequence with exact final payload, clock bounds, raw-write denial, replay/id reuse, first item on a board without a Wishlist, receipts.
- `tests/task-db/activation_mount.py`: mounted panel, no Cost-forwarded controls, lost-acknowledgment replay, done/shop/details/remove.

## Pending phases

Batch 1 continues with: reserved rows, held rename/delete, older formats, first-time Sphere board; Code sharing; Command Centre scope; optional online-only Tapal import. Batches 2–4 unchanged. Shared Wishlist purchase-plan edits stay refused until Cost installs `ga_wf_purchase_plan_read/write`.
