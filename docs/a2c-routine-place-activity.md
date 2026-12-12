# A2C — routine completion and place activity

Base: merged PR #146, 152ef5e45800aff498c290a8c987cb71a928047a (all mandatory checks passed).

- The original routine:<id> and place:<id> rows remain authoritative. Completion/reopen uses the original scheduled-day streak calculation and recorded previous state; explicitly requested off-schedule completion remains permitted. Old history is not truncated. Undo removes only the current day's mark and restores the recorded prior date/streak; incomplete or ambiguous undo evidence is held.
- A typed desired action pins the current server Japan date, board revision and state row revision. Midnight-crossing requests are held, not silently shifted to another day. Exact committed operations replay before date and base checks. Missing rows may be initialized only by explicit valid activity for an existing unique definition, not by replacing old data.
- Existing place checklist IDs are preserved. Single check/uncheck and confirmed reset clear only current true marks; stale/retired IDs and false marks remain. Plan/cancel today and due weekly yes/no check-in update exact fields; future plans are not overwritten, and an already answered check-in cannot be repeated. Server uses Asia/Tokyo day and time, not device geolocation. Automatic proximity triggering and future dated visit editing are not included.
- Exact row fence reconstructs typed operations from old/new payloads and verified board definition. No raw state replacement, history/definition removal, or legacy writer bypass. The private receipt retains previous selected state (including unknown extensions), and history trigger remains unchanged.
- On-demand scoped activity projection contains current completion/streak, recent dates, plan/checklist flags and action eligibility. It is not added to durable snapshots; only typed pending intents are persisted. Details clear on refresh/offline/scope disposal. The original ordinary/legacy UI and writes remain unchanged.
- Both installation guards remain UNQUALIFIED; revision mount remains disabled. Synthetic database, browser and Node tests only. No hosted writes, live grants, enrollment, activation, paid services or automatic merge.

## Pending phases
1. Tapal #143, shared folder #144, Timeline/Inbox/goal links #145 and board definitions #146 — merged.
2. Routine/place state — merged #147 at `07f7bf5afb2b7fd835459d0793181f5c7b08ef19`.
3. Saved Chat references on goals — next candidate; see [scope and updated pending phases](a2c-goal-chat-attachments.md).
4. Remaining ancillary ordering and integrations: schedule/target/flow, Wishlist/Cost ownership, missing reserved rows, held deletion/rename and historical compatibility.
5. Offline mixed-board editing.
6. Code sharing and Command Centre.
7. Recovery and enrollment retirement.
8. Final consolidated hosted qualification and owner-approved A2D physical-device acceptance.

A1 Roadmap synchronization remains independent. The final controlled installation/activation and privacy/recovery qualification gates remain separate. No PC task.
