# A2B — Command Centre reflection guard (v194)

The v193 Command Centre bridge read task payloads at the beginning of a sync
pass, then wrote a copied payload when ccActive differed. If another device
changed a task or notes during that interval, this could overwrite that edit.
The existing Roadmap conditional-update pattern is used as a limited
compatibility safeguard: compare owner, board, item, observed updated_at and
exact JSONB payload in the same update. A zero-row result or incomplete
observation fails closed. The next normal sync pass rereads both task state and
Command Centre active team. No stale retry, insert or success map entry is
issued for a rejected reflection. Current priority-feed and nudge behavior
are otherwise unchanged.

Run `node --test tests/cc-reflection.cjs`. The actual shipped bridge is
executed against a synthetic Supabase query fixture to simulate a concurrent
edit, a same-timestamp payload change, an account switch, a deletion and an
incomplete observation. A subsequent pass confirms the latest payload is
preserved and an already-correct flag causes no additional task write.

Limits: the fixture models conditional update semantics; it is not a hosted
PostgREST or physical-device test. This narrows one current race but is not
the revision-aware writer, does not enforce old-client compatibility, and
does not address the independent shared Command Centre settings contract.
No migration, permission, hosted data, infrastructure or activation change.
A1 remains open; A2 production activation remains NO-GO.
