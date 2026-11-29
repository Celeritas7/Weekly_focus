# R1E — Preserve available Code history (v181)

Reproduction on v180: shipped remoteRecord returned an empty vers array for a newer metadata-only row when the synced device had two versions. The pull path stored that replacement directly in IndexedDB.

- Remote refresh retains distinct available versions of the same owner, file ID and kind, including history omitted by the 8 MB projection. Preserve prior current text when remote content/language changes, not on metadata-only changes. Keep version extensions and deduplicate exact snapshots. Remote current content, metadata, tombstone and revision evidence remain authoritative. Fingerprint the exact remote baseline before enrichment; refresh does not trigger a history upload.
- Retained versions use the existing account-specific IndexedDB record and History viewer. Replace and Make this current no longer silently trim retained history. No automatic device-history pruning. New file intents retain the previous five-version cloud projection and 8 MB byte limit; old pending intents keep their prior projection for lost-response matching. historyProjection is local only.
- C7 conflict creation retains the full pending draft atomically; subsequent refresh of a conflict copy retains its history. A remote tombstone retains available history in its hidden device record without resurrecting the file. Explicit locally confirmed deletion still clears text/history. Hidden tombstone recovery remains separate.
- Large current files remain device-only; replacing with a small body can upload the permitted projection without discarding the large local version. C7 conditional updates, scoped credentials, account boundaries and legacy recovery remain intact.

Limits: no automatic device-history pruning; storage quota and recovery require rehearsal. A failed device transaction does not replace the in-memory file. History omitted from the cloud is not guaranteed on another device; previously lost versions cannot be reconstructed. Existing tail trimming may omit small older versions after a large version. Board JSON and Code ZIP are not full history backups. Old-client enforcement, concurrent tabs, hosted/physical acceptance and production activation are separate.

Verification: shipped pull, pure merge tests and real IndexedDB browser scenario using synthetic cloud, alongside C7 and standard tests. No production database changes.
