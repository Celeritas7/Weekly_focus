# A2C — Tapal source compatibility (candidate, not installed)

Base: PR #141, a2ea7a15f54b8fe930cbe9a32fc466f8c3e51232.

- Existing R057 owner-scoped `akatsuki_addresses` is the only source transport. No Tapal writes, source grants, or source-table access added.
- Distinct `tapal_address` and `tapal_sender` namespaces; recognize historical prefixed IDs and hold ambiguous/malformed links and retained Trash. No heuristic merge of manual addresses without source tags.
- Original JP/IN mapping and legacy review modal retained. Existing country conversion held. Three-way refresh applies nonempty changed source fields only when saved values still match their prior source baseline. Unknown fields, local edits, folder, custom fields and source extensions are retained. A malformed/missing baseline is held.
- Legacy review is account/board-bound, requires online clean Vault state and holds reserved order mismatches rather than rebuilding the order. The legacy transport does not provide a cross-device atomic source uniqueness guarantee.
- Dormant mixed-board candidate uses a scoped metadata-only reference endpoint and exact import/refresh intents; creates the record and order append atomically; checks duplicates including Trash, revision, operation identity, source grammar and exact change independently at the writer fence. No change to ordinary credential grammar or existing history retention.
- Tapal source content is an owner-supplied address copy, not server-verified provenance. Source read and destination writer compatibility still require hosted qualification. New address input may remain in the existing durable draft/receipt mechanism; no old custom secret values enter source projections or new drafts. No encryption claim.
- Mixed-board review confirms one address at a time. No automatic updates, bulk import into enrolled boards, historical source repair, or inferred country conversion.
- Both installation guards remain UNQUALIFIED. Production revision activation remains disabled. Tests use synthetic records only.

## Remaining gates

1. Tapal integration: repository candidate / mandatory checks and review pending.
2. Remaining Vault and shared folder management (rename/delete and retained references).
3. Remaining ancillary operations.
4. Offline mixed-board editing.
5. Code sharing and Command Centre qualification.
6. Recovery and enrollment retirement.
7. Final consolidated hosted qualification.

A1 Roadmap synchronization remains parallel. All controlled installation, credential/privacy qualification, enrollment, activation, recovery, rollback and A2D device acceptance remain approval-gated. Payment cards, secret declassification, country/key-type conversions, inline migration and legacy recent-activity compatibility remain held.
