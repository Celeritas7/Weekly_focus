# A2C shared folder management — dormant candidate

Base: PR #143 merged at 21a8d27124dee1f46730a9db574f0e5287b1bdb3. Tapal compatibility is repository-complete (all four required checks passed).

## Behaviour
- The legacy folder list now includes Vault-only folder assignments and Unsorted Vault counts; the original layout, source mapping and legacy writers otherwise remain unchanged.
- In the dormant revision-bound mixed-board view, explicit rename and remove controls appear on eligible shared folders, with active/Trash counts and confirmation.
- Rename preserves custom definition position and explicitly assigned colour. A record-derived folder becomes an explicit named definition when renamed. Remove deletes only the folder definition/colour and moves all associated records, including retained Trash, to Unsorted. It does not delete or restore a record.
- Exact case-insensitive source identity, nonempty distinct destination, no merging, no overwrite of an existing folder, reserved hue or inventory group. Project-group-derived folders and Unsorted are not lifecycle targets. Case-only renames and colon-containing new names are held.
- The typed transaction locks the board, verifies the exact reviewed revision and membership counts, preflights/locks all member records, updates the definition, changes only the folder assignment and outer revision clock, and confirms each exact payload and revision. Embedded activity time, reserved order IDs, content, secret/custom fields, source metadata, unknown extensions, and original Trash marker/age remain intact. Limit: 500 records per reviewed operation; larger or unverified sets are held.
- Same operation ID/receipt replay and stale conflict handling; receipt includes only previous definitions, hues and member assignment/clock metadata, not record contents. No new public RPC or hosted grant changes.
- The legacy route does not receive a non-atomic multi-record folder writer. Existing manual moves still work; activation and full offline mixed-board editing remain separate.

## Gates
Both installation guards remain UNQUALIFIED. Revision activation remains disabled. Synthetic browser, JS, and PostgreSQL checks are required; hosted writer boundary, retention and physical device qualification remain outstanding.

1. Tapal integration — merged #143, repository complete.
2. Shared folder management — current review candidate; mandatory CI and merge pending.
3. Remaining ancillary operations — next after accepted merge.
4. Offline mixed-board editing.
5. Code sharing and Command Centre qualification.
6. Recovery and enrollment retirement.
7. Final consolidated hosted qualification.

Parallel A1 Roadmap synchronization and separate owner-approved controlled installation, privacy review, enrollment/activation, recovery, rollback and A2D device acceptance remain required. Existing exceptions for payment cards, declassification, address/key/bank shape conversions, legacy inline migration and legacy recent-activity compatibility remain held.
