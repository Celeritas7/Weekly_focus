# R1B — Outbound integration ownership (v178)

## Reproduced on v177
The global Roadmap seen cache can generate deletions for a prior account's task IDs. The global Akatsuki publish queue can be replayed under a different account's credentials. Cost reply queue and reply cursor were also global. Both original defects were executed with synthetic owners before the correction.

## Scope and recovery
- New outbound transport records are durable before sending and are scoped by authenticated owner and board; the captured credential is pinned on RPCs. A late response never drains another scope. Unconfirmed, mismatched and refused replay records remain retained.
- Roadmap sent-task hashes and tombstone candidates are scoped by owner and board. On upgrade, backfill only live tasks from the authenticated board; never generate deletion candidates from legacy unowned hashes. Existing C6 incoming journals, conditional update, receipt and acknowledgment protocol are unchanged.
- Cost reply outbox, purchase-reply cursor, suggestion answers and related live purchase UI are scoped. Account/board transitions dispose old integration listeners and clear live purchase state; late callbacks cannot mutate another scope. New outgoing wish intent carries explicit owner/board; existing intent in a verified owner/board board document can retry using that ownership.
- The original unqualified `akatsuki_outbox_wf`, `wf_ak_reply_outbox`, `wf_rm_task_seen_v3`, `wf_ak_pr_cursor`, `akatsuki_banner_wf` and `wf_purchase_hidden` values remain unchanged. No automatic migration, purge or upload from these keys. Manual recovery must establish actual ownership before replay. Legacy-only deletions cannot be inferred; review them separately.
- Existing request addresses, idempotency keys, payloads and route contract are preserved; no database installation or production revision writer activation. Same-browser concurrent-tab coordination and physical device acceptance remain later phases.

## Tests
Run `node --test tests/outbound-ownership.cjs` and the existing Task foundation, Startup recovery and revision prototype workflows. Synthetic RPC tests pin credentials, verify owner/board separation, legacy preservation, delayed responses and queue replay. Existing C6 tests remain in place.
