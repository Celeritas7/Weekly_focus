# OL-3C: retained Japanese source compatibility

Repository preparation only, in the consolidated OL-3C shared-access correction. This candidate does not authorize deployment, account enrollment, activation, General_apps changes, or additional expenditure. Keep this PR in draft until the coordinated boundary and owner compatibility review is complete.

## Source finding and scope

The reviewed source baseline is `7b942851df6598c474d84a45f99666d6a18036f6`. `js/japanese_source.js` is retained source: neither `index.html` nor `sw.js` imports or caches it. This change does not mount it, add it to the live app worker, or activate a Japanese integration. The existing Weekly Focus authentication, app initialization, data model, records, offline cache and outbound queues remain unchanged.

The dormant source previously made bare-key Technical REST reads and could fall back to the host application's unrelated key. Its replacement uses a separate Technical session, server verification through Auth, a user bearer, and one identity lease for each complete read workflow. The same lease covers nested direction/progress/count reads and the final publication check. It accepts only the explicit GET resources below; it adds no database writes, RPC, Storage operations or generic endpoints.

| Observed source dependency | Candidate operation |
| --- | --- |
| `japanese_user_reviews` | Read review direction, due counts and streak input |
| `japanese_unified_words` | Read words and exact counts |
| `japanese_unified_word_books` | Read books and chapters |
| `japanese_self_study_topics`, `japanese_self_study_words` | Read topics and words |
| `japanese_unified_user_progress` | Read existing progress using the retained legacy filter |
| `japanese_v_words_per_day` | Read day summary view |
| `japanese_vocabulary`, `japanese_v_vocabulary_full` | Read retained vocabulary paths |

These names are checked-in source dependencies, not a production catalog inventory or public-content approval. View grants, underlying RLS, trust predicates and the meaning of legacy progress owner identifiers still require the exact private boundary review. No owner identifier is rewritten or inferred from a different project's session.

## Session and pending-work behavior

`js/ol3c/verified-rest.mjs` is the shared OL-3C adapter copied from KG. `japanese-source.mjs` restricts it to the observed read resources. Sign-out, account change, token rotation, failed verification, a rejected read or a stale lease clears rendered Japanese caches. A currently active Japanese sheet becomes an empty held sheet; its original items, marks and strokes remain in the in-memory suspended collection under the original Technical owner, or an explicitly unattributed legacy slot. Repeated invalidation cannot replace this retained work with the empty held sheet. It is not automatically restored for another account. Unrelated Hub and imported local sheets remain active. This is a read-source guard, not a new durable offline storage system; existing app persistence and queues are not modified.

`technical-connect.html` is an isolated, unlinked candidate connection page. It reuses the existing pinned Supabase 2.119.0 vendor file, saves only the supplied public application key in a separate key slot, and has a separate Technical session namespace. Only this page handles its PKCE callback. It neither imports the Weekly Focus auth client nor copies a General_apps token. Redirect allowlisting and actual same-origin sign-in/reload behavior require separately authorized hosted acceptance. No sign-in was performed during this preparation.

## Combined implementation and validation

Run:

```sh
node --check js/japanese_source.js
node --check js/ol3c/connect.mjs
node --test tests/ol3c-japanese-source.test.mjs tests/startup.cjs tests/task-data.cjs tests/outbound-ownership.cjs
```

The local run passed **49 tests**: 11 tests execute the actual retained source with fictional Auth and HTTP, and 38 existing regressions exercise startup, task preservation and outbound ownership. Cases include no dispatch while signed out, failed verification, exact counts, rotation between nested reads, delayed account switch, a server denial without an Auth event, preserving held handwriting, unrelated sheets and queues, restricted endpoints, and the source remaining unmounted. CI repeats this combined suite against the proposed head. No test calls Technical or writes hosted records.

The branch disables its own Vercel Git deployments; its publication commits carry the Cloudflare Pages skip prefix. These guards do not authorize a merge or change any existing deployed app. Repository tests do not establish deployed-client coverage, OAuth callback acceptance, actual Storage byte confidentiality, Android/iPad behavior, or owner account mapping. Those remain in the existing OL-3C hosted-acceptance workstream, with private identity and public-content classification kept as separate owner decisions.
