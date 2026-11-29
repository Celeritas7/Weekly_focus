# F1 — Nested weekly goal references (v190)

## Scope
The accepted v189 main is `352e4bbd8be471dcccb55eed11d7ab1d62d99fd5`. F1 is application functionality, not
production revision-writer activation. Existing whole-project goal membership,
Sphere targets, task/reminder completion, historical week rows and weekly
drafts remain independent. F2 will provide the connected-line tree diagram.

## Behavior
- Week → End of Week → Weekly goal task references: choose a goal, active
  project and existing task/branch. Persist an additive `meta.weekGoalRefs`
  array using the existing scoped board queue, R3A confirmation and HELD
  lifecycle. Each record has a deterministic JSON tuple ID of canonical
  Monday week, goal ID, item key and original task ID. The same source task
  can be referenced in multiple weeks without copies or checklist writes.
- A goal with explicit references in the selected week uses those references
  for its weekly progress. Other goals retain existing whole-project totals.
  Overlapping parent/child links and duplicate leaves within a goal are
  counted once by original project/task identity. A direct leaf counts
  itself. Archived/deleted branches and inactive projects do not contribute;
  parked work stays in the count. Open parent closure is separate from the
  leaf percentage. Missing, ambiguous and unsupported sources are held as
  unresolved, never silently interpreted as another task or 100%.
- The selector accepts explicit persisted IDs, not a title-derived legacy
  guess. Link and unlink do not mutate tasks or goal memberships. Existing
  unresolved links remain visible/removable. Malformed reference storage
  blocks new edits/review capture rather than replacing original bytes.
- A saved review keeps format 1 and adds a versioned taskProgress snapshot
  only to goals that have explicit scope: counts, original addresses,
  display names, statuses and unfinished blockers. Old reviews retain their
  previous content identity and display; saved counts are never recomputed.
- Carry unfinished references explicitly from a chosen earlier saved review.
  Only still-available, still-open original references are added to the
  selected later week, once. Earlier reviews/references and drafts are
  unchanged. Carrying a branch retains its full live scope, including leaves
  already completed. No task, reminder, target, or draft is automatically
  completed, created or copied.

## Verification / limits
Pure engine and source-path fixtures exercise stable IDs, overlapping scope,
archiving, unsupported or missing sources, goal/week isolation, explicit
carry and immutable snapshots. Browser acceptance uses the shipped Week UI
at phone and desktop widths with synthetic nested tasks. Full CI required.
Reference editing uses the existing ordinary board metadata writer, including
its existing multi-device conflict limitations; no new schema or live
database operation. Nested/recurring checklist mutations stay behind the
existing revision-aware writer gate. Unknown task schemas and legacy IDs
without persisted identity cannot be newly linked. No old-client enforcement,
PC work or hosting setting changes. Production activation remains NO-GO.
