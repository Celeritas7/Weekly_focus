# v216 — App tree opens into tasks, and one Kanban for all apps · built on v215

Upload `index.html`, `js/wf-app-tree.js`, `css/wf-app-tree.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v216`, `?v=216`). **No SQL ships with this build**, and no new reads: tasks come from the boards Weekly Focus already has open.

- Each app paired with a project on the open board gets a **+ n** fold. Open it and the app's tasks show in the tree (Left: to its right; Top: under it; List: under the card), each with its state (Open, Parked, Done). A task with subtasks has its own +/−. Tap a task to open its details. Expand all / Collapse all opens or folds tasks too; apps start folded, and folds are remembered on the device.
- **Kanban · all apps** (toolbar) opens one board with every task of the tree's apps: tabs **All apps** first, then one tab per app with counts, columns Open / Parked / Done. On All apps each card carries its app's name. An app card's **Kanban** button opens the same board on that app's tab.
- Moves on the combined board use the same actions and limits as the single-project Kanban (park, unpark, mark done; drag or buttons); a greyed-out button says why a move isn't allowed. Tapping a card title opens its details and comes back to the board.
- The tree itself stays read only.

Check: footer reads **build v216**; Sphere → App tree → + on an app shows its tasks; Kanban · all apps opens with the All apps tab.

---

# v215 — App tree, Axon-style: Akatsuki on Left or Top · built on v214

Upload `index.html`, `js/wf-app-tree.js`, `css/wf-app-tree.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v215`, `?v=215`). **No SQL ships with this build**, and no new reads.

- The App tree is now drawn like Axon's assembly tree: boxes in levels joined by curved lines, a +/− on every category (and on Akatsuki) to fold it, **Expand all / Collapse all**, zoom (−, %, +, Fit), drag to move, pinch or wheel to zoom.
- **Akatsuki on: Left / Top / List.** Left: Akatsuki on the left, categories in a column, each category's apps to its right. Top: Akatsuki on top, categories in a row under it, each category's apps stacked under it. List is the v213/v214 rail.
- It opens with only the Akatsuki category (or the first category with apps) unfolded, so the first view is short. What you fold, and the direction, are remembered on the device; an old Horizontal or Vertical choice opens as Left.
- Still read only, same data and tap-through as v214.

Check: footer reads **build v215**; Sphere → App tree opens on Left; Top turns it downwards; + / − fold a category.

---

# v214 — App tree by category, vertical or horizontal · built on v213

Upload `index.html`, `js/wf-app-tree.js`, `css/wf-app-tree.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v214`, `?v=214`). **No SQL ships with this build**, and no new reads: categories are the Week board's app groups Weekly Focus already has.

- App tree now goes **Akatsuki → category → app**. Categories are your Week board groups in their usual order (Focus group first) and colours; an app in two groups shows under both. Each app card shows its Hub status (Ongoing, Paused, Idea, Done, No status).
- Apps with no Weekly Focus app or no group sit under **No category** (the tree says how many); apps whose only groups are archived get **In an archived group**. Empty groups still show.
- **Group by: Category / Status** brings back the v213 status branches. **Layout: Vertical / Horizontal**: horizontal puts Akatsuki on the left, the categories in a column and each category's apps to its right; it scrolls sideways inside the tree on a phone. Both choices are remembered on the device.
- Still read only: groups are edited on the Week board, status and build order in Akatsuki's Hub.

Check: footer reads **build v214**; Sphere → App tree shows your groups as branches; Horizontal turns it sideways.

---

# v213 — App tree in the Sphere tab · built on v212

Upload `index.html`, `js/wf-app-tree.js` (new), `css/wf-app-tree.css` (new), `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v213`, `?v=213`). **No SQL ships with this build.** It reads what Akatsuki's R075 already created (`akatsuki_app_plan`, `akatsuki_wf_app_progress`) plus the Hub cards (`akatsuki_apps`).

- Sphere has a third button, **App tree**, beside Sphere view and Week board. Akatsuki is the root; every app hangs off it under its status branch (Ongoing, Paused, Idea, Done, Status not set). Phone: one column down a rail. Desktop: branches side by side.
- Each app shows its build order number, priority, Five place, "Contract pending" when it has no Hub card, and its Weekly Focus open/done tasks. "Next to build" lists the first three.
- **Read only.** Status, priority, build order and name pairing are set in Akatsuki's Hub; Weekly Focus never writes them.
- Tap an app (or its **Tree** / **Kanban** button) to open that project's own Tree and Kanban window.
- Details: `docs/app-tree.md`. Tests: `node --test tests/app-tree.cjs`, `node tests/startup-browser.cjs`.

Check: footer reads **build v213**; Sphere → App tree shows your apps; tap one and the Tree/Kanban window opens.

---

# v212 — Tree and Kanban views of one project · built on v211

Upload `index.html`, `js/weekly-focus-app.js`, `js/wf-task-engine.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v212`, `?v=212`). **No SQL ships with this build.**

- A full project card has **Tree diagram** and **Kanban** next to the Task tree outline. Both open one window with **Tree** and **Kanban** tabs and a shared **Branch** filter.
- Kanban columns: **Open**, **Parked**, **Done** (Weekly Focus stores no "in progress"). One card per active task, with its parent path, due date and branch progress. Tap a title for the usual task details.
- Moves use the existing actions: Mark done / Reopen, Park / Bring back, by button, keyboard or drag. Nested checklists stay read-only in production, as in the checklist.
- Details: `docs/tree-and-kanban.md`. Tests: `node --test tests/task-engine.cjs`, `node tests/startup-browser.cjs`.

Check: footer reads **build v212**; open a project card, switch Tree ↔ Kanban, mark a test task done and reopen it.

---

# v211 — Code tab: select several files and delete them together · built on v210

Upload `js/wf-code.js`, `js/weekly-focus-app.js` (build number), `index.html` and `sw.js` (cache → `weekly-focus-v211`, `?v=211`). **No SQL ships with this build.**

- A **Select** button sits on the ALL CODE row (on a phone, in the folder heading). Tap it, then tap files to tick them. On a computer, Ctrl/⌘-click or Shift-click a file also starts selecting (Shift picks a range).
- A bar at the top shows how many are ticked, with **Select all shown** (works with search, e.g. search "delete conflict" then Select all shown), **Clear**, **Delete N** and **Done**. Esc leaves selecting.
- **Delete N** asks once (lists the first five names), then shows **Undo** for 7 seconds. Undo brings the files back with their text; a file whose folder is gone comes back in All code.
- Checked on live data (read only, 2026-12-12 15:30 UTC): since v210 went live, 29 deletes went through cleanly, including 5 "delete conflict" copies, and no new conflict copies were made. 15 leftovers still sit in All code (5 conflict copies, 10 older originals); they delete normally.
- Tests: `node --test tests/code-folder-delete.cjs`.

Check: footer reads **build v211**; tick two test files, Delete, then Undo.

---

# v210 — Code tab: deleting a folder asks what to do with its files, with Undo · built on v209

Upload `js/wf-code.js`, `js/wf-revision-mount.mjs`, `js/weekly-focus-app.js` (build number), `index.html` and `sw.js` (cache → `weekly-focus-v210`, `?v=210`). **No SQL ships with this build.**

- **Delete folder** (⋯ on a folder) now opens a window with three buttons: **Delete folder and N files**, **Keep the files, move to All code**, and **Cancel** (tap outside or Esc also cancels). Subfolders go with the folder either way.
- After either choice a dark bar shows **Undo** for 7 seconds. Undo brings the folder, its subfolders and its files back where they were, text included.
- **Why deleted files came back in All code:** files saved before revision tokens existed (no `codeRevision`) and bigger than 2 KB could never be changed in the cloud. Every delete of one became a "delete conflict": the cloud copy was kept and a "(delete conflict …)" copy was made, and with the folder gone both showed up in All code. Those rows are now guarded by their timestamp, missing revision and their own `u` change stamp, so the delete really happens. (On 2026-12-12 the live data had 12 such leftover files plus 10 "delete conflict" copies sitting in All code; they can now be deleted normally.)
- Tests: `node --test tests/code-folder-delete.cjs`.

Check: footer reads **build v210**; delete a test folder with a file in it, both ways, and press Undo once.

---

# v150 — active / inactive apps and links in the goals (dimmed, still visible) · built on v149

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v150`). **No SQL ships with this build.**

Apps and links can be marked **inactive**: they stay in their goal box, faded and slightly blurred, after the active ones.
- **An app:** tap it in the Sphere Draft. The Goals row of its details window has **● Active** / **◌ Inactive**; tap to switch. One setting per app (`entries[id].gdim`), so it is dimmed in every goal it serves.
- **A link:** **+ Add** on the goal. Each link in the list has **● Active** / **◌ Inactive** next to its **×**. Per link on that goal (`links[i].off`).
- Order in a goal box: the **Lead** app (never dimmed), then active apps, then inactive ones; links active first, then inactive (dashed, faded).
- The board does the same: inactive apps (moons) and links on the goal tiles below the Five and on the Five cards are faded and listed last.
- Being inactive changes nothing else: the app keeps its rank, sphere place, goals and tasks.

Check: footer reads **build v150 · opens offline · active / inactive**.

---

# v149 — mark a goal's lead app in the Sphere Draft · built on v148

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v149`). **No SQL ships with this build.**

Each goal can now have a **lead app**: the one to develop first for that goal.
- **Set it:** tap an app in the Sphere Draft. Its goal chips in the details window are now buttons: tap a goal to make this app its lead (★ goal · lead), tap again to clear. A hint under the chips says so. Picking a new lead replaces the old one (the toast names both).
- **See it:** in **By goal** the lead app comes first in its goal box, with a gold ring and a **Lead** badge on the bottom edge of the bubble.
- It is the same setting as the board's **⇄ lead** button (`meta.fgLead[goalId]`), so the goal's tile below the Five shows that app as its main card. It syncs with the board.
- Taking an app off a goal also clears it as that goal's lead. **Debate the Five** lists each goal's lead ("Room finder tool (lead: Setu app) — …").

Check: footer reads **build v149 · opens offline · goal leads**.

---

# v148 — goal links on the board tiles · built on v147

Upload `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v148`). **No SQL ships with this build.**

The links put on a goal in v146 (Claude chats, Claude Code sessions, web pages) now show on the board too, not only in the Sphere Draft:
- **Goal tiles below the Five** (lead app + moons): a row of link chips under the moons, up to 4 (💬 chat, `</>` code, 🔗 web, then **+N**).
- **A Five card** whose app serves a goal: the goal row (◎ goal name · moons) also carries that goal's links, up to 3, de-duplicated across the app's goals.
- Tap opens the link in a new tab; it does not open or drag the card. All links stay listed in the Sphere Draft, By goal.

Check: footer reads **build v148 · opens offline · links on tiles**.

---

# v147 — full card over the Sphere Draft · goals view on the app card · built on v146

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v147`). **No SQL ships with this build.**

- **Open the full card to edit** (Sphere Draft details window, and **+ Task** in Debate the Five) used to close the Sphere Draft and drop you on the board, because the card sat under the draft. The card now opens **on top of the draft**. Closing it (×, tap outside, Esc) returns to the draft, refreshed with what you changed. Esc closes only the card.
- The Sphere Draft toast ("… now serves …", "Link added") sat over the window's **Done** button for a few seconds and swallowed taps. Taps now pass through it (its **Undo** still works).
- The details window listed **every goal** as a chip. It now shows only **the app's own goals** and a **✎ Change** button (**+ Add goal** when it has none). That opens a **Goals** view in the same window: every goal as a tick row (with its app and link count), **+ New goal** (made and ticked for this app), **Done** / **← Back** to the app. The review cards keep the full chip row.

Check: footer reads **build v147 · opens offline · card over draft**.

---

# v146 — links on a goal (Claude chats, Claude Code, web) · built on v145

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v146`). **No SQL ships with this build.**

A goal can now hold links next to its apps: a Claude chat, a Claude Code session, or any web page that serves the goal.
- **+ Add** on a goal card (Sphere Draft, By goal) has a new top row: paste a link, give it a name (optional), **Add link**. The kind comes from the address: `claude.ai/code/…` or `code.claude.com` → **Code** (`</>`), any other `claude.ai/…` → **Chat** (💬), anything else → **Link** (🔗, named after the site if left blank). The goal's links are listed under it with **×** to remove.
- The search in the same sheet also finds chats saved in the **Chats** tab (those with a claude.ai link); tick one to put it on the goal, tick again to take it off.
- Links show as small tiles under the goal's apps; tap opens them in a new tab. A goal with only links no longer says "No apps yet".
- Stored on the goal itself (`meta.goals[i].links = [{id, kind, t, url, cid?}]`), so they sync with the board like the rest of the goals. **Debate the Five** lists each goal's links in the GOALS section.

Check: footer reads **build v146 · opens offline · goal links**.

---

# v145 — the core bar always shows (dimmed when all clear) · built on v144

Upload `js/weekly-focus-app.js`, `css/wf-sphere-draft.css` and `sw.js` (cache → `weekly-focus-v145`). **No SQL ships with this build.**

The **Core · Akatsuki** bar above the Five (and on Today) disappeared whenever Akatsuki had no open subtasks. It now stays: with open tasks it is red as before ("Next: …", "N open"); with none it is grey and faded, reads "Nothing open — tap to add the next phase" with an **All clear** badge, and still opens Akatsuki's card when tapped.

Check: footer reads **build v145 · opens offline · core bar**.

---

# v144 — logos offline · built on v143

Upload `js/wf-logos.js`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v144`). **No SQL ships with this build.**

Offline (on the train) the sphere showed names instead of logos: the logo list from Akatsuki's store was only kept in memory, and the service worker sent logo images straight to the network.
- `wf-logos.js` keeps the last logo list it read (`localStorage` **wf_logo_store_v1**) and uses it until the next successful read, so uploads and emoji show offline too.
- `sw.js` caches logo images (Akatsuki's logo store in Supabase storage, and sibling apps' icons on GitHub Pages) in their own cache **wf-logos-v1**, which survives build updates. A cached logo shows at once and is refreshed in the background, so a changed logo appears on the next open. At most 300 images are kept.
- The logos are cached the first time they are seen online after this build.

Check: footer reads **build v144 · opens offline · logos offline**. Open the Sphere Draft once online, then in airplane mode: the logos are still there.

---

# v143 — goals on the app card · built on v142

Upload `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v143`). **No SQL ships with this build.**

The full app card (and an app opened in the Week columns) now has a **◎ Goals** row under the Objective: every goal as a chip, ✓ and coloured when the app serves it. Tap a chip to switch it; **+ New goal** makes a goal and gives it to this app. Same goals as the Sphere Draft, the board packages and the Debate message.

Check: footer reads **build v143 · opens offline · goals on cards**.

---

# v142 — compact goal cards in the Sphere Draft · built on v141

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v142`). **No SQL ships with this build.**

By goal used one full-width section per goal, so a goal with two apps took a whole row.
- Goals are now **cards in a grid** (two or three across on a computer, one compact column on a phone) with a one-line header: name, count, **✎**, **+ Add**, **Orbit all** (was "+ Add apps" / "All to orbit"). The count's tooltip says how many are in the sphere.
- Bubbles inside goal cards are smaller (48 px instead of 64 px). **No goal yet** and **+ New goal** stay full width below. Dragging onto a card still files the app into that goal.

Check: footer reads **build v142 · opens offline · compact goals**.

---

# v141 — file apps into a goal: drag, or search and tick · built on v140

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v141`). **No SQL ships with this build.**

Filing an app meant opening it and tapping a goal chip; dragging onto a goal did nothing, and there was no search.
- **Drag onto a goal**: in Sphere Draft → By goal, drag any bubble onto a goal section (the section outlines while you're over it); the app now serves that goal. On a phone: press and hold, then drag. The app keeps its other goals.
- **+ Add apps** on every goal section opens a list of all apps with a **search box**. Tick or untick; apps already serving the goal are at the top; each row says whether the app is in the Five (#N) or in orbit. Done closes it.

Check: footer reads **build v141 · opens offline · goal add apps**.

---

# v140 — goals show the apps already in the sphere · built on v139

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v140`). **No SQL ships with this build.**

Found right after v139: tagging Chatak app (#5) with "Shopping assistence" showed nowhere — its goal section said "already in the sphere" and the target card only showed goals that had other apps.
- **Sphere Draft → By goal**: each goal section now lists every app serving it — the ones in the Five (gold **#N** badge) and in orbit (**orbit** badge) first, then those on the table. The header counts them ("3 · 2 in the sphere"). Tapping a marked bubble opens its details; Tap → Orbit / Tap → ★ don't move it.
- **Week board**: a target card always shows its goals (**◎ Shopping assistence**), with moons when other sphere apps serve the same goal.

Check: footer reads **build v140 · opens offline · goals shown**.

---

# v139 — goals are their own groups · built on v138

Upload `js/weekly-focus-app.js`, `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css` and `sw.js` (cache → `weekly-focus-v139`). **No SQL ships with this build.** Goals live on the board row as `meta.goals = [{id, name, ord}]`; an app's goals are `entries[id].goals = [goalId, …]`. Both sync like the rest of the board.

v137–v138 used the Week tab's groups (Commonplace, Finance, …) as "purposes" with an optional goal line, which read like a category with a note. Now a **goal** is what apps are built for ("Pass JLPT N2", "Grow at Persol"), and goals group the apps the way categories do.
- **Sphere Draft → By goal** (the default; By category and No groups remain): one section per goal with its apps, **✎** to rename (clear the name to delete), **All to orbit**; **No goal yet** last; **+ New goal** at the end. An app serving several goals appears in each.
- **Tagging**: the details window and each review card list every goal as a chip; tap to switch it on or off for that app; **+ New goal** creates one and tags the app.
- **Week board**: the packages below the Five (lead app + moons) and the moons on the Five's cards are built from goals now. The Week tab's groups are unchanged and no longer carry goal lines (the v137 Goal button is gone).
- **Debate message**: each app lists its **Goals** (or "none set"); a **GOALS** section lists each goal with its apps in the sphere and those serving it outside; Claude is asked to weigh apps against their goals, pick a lead per goal and question apps that serve no goal.
- Group notes written in v137–v138 stay on the groups; they are just not shown as goals.

Check: footer reads **build v139 · opens offline · goals**.

---

# v138 — purposes and goals in the Sphere Draft · built on v137

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v138`). **No SQL ships with this build.**

v137 packed apps by purpose on the Week board and in the Debate message only; the Sphere Draft still grouped its table by each app's category.
- **By purpose** is now the table's default grouping (the select next to Find: By purpose / By category / No groups). Each purpose is a section with its **goal** under the name, **+ goal / ✎** to write it, and **All to orbit** for that purpose. An app in several purposes appears in each; apps in none are last under **No purpose**.
- The **details window** and the **swipe-review card** show the app's purposes with their goals (✎ edits the goal there too).
- **Orbit chips** are sorted by purpose and carry the purpose's colour; hovering one shows the purpose and its goal.
- Goals written in the draft are the same goals as on the board (the focus group's note) and in the Debate message.

Check: footer reads **build v138 · opens offline · draft purposes**.

---

# v137 — purposes: apps packed by purpose, 10 on screen · built on v136

Upload `js/weekly-focus-app.js`, `js/wf-sphere-draft.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v137`). **No SQL ships with this build.** The purposes are the existing focus groups (`weekly_focus_groups`); a purpose's goal is the group's `note`; the chosen lead of a package is `meta.fgLead[groupId]` on the board row.

- **Packages.** Under the Five, apps in the sphere are packed by purpose: one tile per purpose with its **lead app** and the purpose's other sphere apps as **moons** (tap a moon to open its card). An app in several purposes appears in each package. **⇄ lead** makes the next app the lead (saved). Apps in no purpose keep their own tile.
- **Moons ride on the Five.** When a purpose has an app in the Five, its other sphere apps show as moons on that target card (under the purpose's name) instead of a separate tile.
- **10 on screen.** Below the Five at most **5 tiles** show; the rest fold into **+N more · names…** (tap to open, **Show less** to fold).
- **Goals.** **+ goal / ✎ goal** on a package, and **Goal** in each group header on the Week columns, sets the purpose's one-line goal.
- **Debate message.** Each app lists its **Purpose**; a **PURPOSES** section gives each goal (or "goal not written yet") and its apps; Claude is asked to weigh each app against its purpose's goal and to say which app should lead a package.

Check: footer reads **build v137 · opens offline · purposes**.

---

# v136 — orbit limit 8 · built on v135

Upload `js/wf-sphere-draft.js`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v136`). **No SQL ships with this build.**

Week load in the Sphere Draft warned above 3 apps in orbit; the orbit usually holds about 10, so the bar was always red. It now warns above **8**: 8 or fewer reads "Balanced · N in orbit", 11 reads "Heavy · 11 in orbit, drop 3". The swipe review's end screen uses the same number.

Check: footer reads **build v136 · opens offline · orbit 8**.

---

# v135 — fuller Debate message, apps with no tasks flagged · built on v134

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v135`). **No SQL ships with this build.**

Found in the first real debate: tasks were cut at 80 characters mid-word ("review the app for iss..."), and an app with no tasks read like a finished one.
- **Open tasks up to 200 characters**, always cut at a word. If the whole message is too long for the claude.ai link, the link version shortens the tasks (140 → 100 → 80 characters) before giving up; the clipboard always gets the full text.
- An app with no tasks says **NO TASKS WRITTEN YET (nothing defined to do, not finished)**; one with every task done says **(all done)**. "last activity no activity yet" is no longer printed.
- **Debate sheet**: such apps show **no tasks yet** and a **+ Task** button that opens the app's card to write a first step; a line above the buttons counts them.

Check: footer reads **build v135 · opens offline · fuller debate**.

---

# v134 — one-tap star, and apps not started yet · built on v133

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v134`). **No SQL ships with this build.**

Nominating meant opening an app and scrolling to the bottom of its window.
- **Orbit chips** (Week load) are now **☆ | name | ×**: tap ☆ to star it for the Five (★ = nominated, tap again to remove), tap the name for its details, × sends it back to the table as before. Before, tapping anywhere on a chip sent it back.
- **Tap → ★** switch next to Tap → Orbit: while on, each bubble on the table you tap is starred (or un-starred), with no window. Only one of the two switches is on at a time.
- In the details window, **Nominate for the Five** is now right under the name.
- **Debate the Five → + Add an app not started yet**: name, optional category and a one-line note. It becomes a normal app on the board (category “Not started yet” unless you pick one), tagged as not started, and starred for the Five. If the name already exists, that app is starred instead. In the Claude message it reads “(not started yet: no code)”.

Check: footer reads **build v134 · opens offline · one-tap star**.

---

# v133 — Five debate: nominate apps, argue it out in Claude · built on v132

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v133`). **No SQL ships with this build.** Nominees are a per-item flag (`entries[id].nom`), synced like the orbit flag.

- **Nominate for the Five**: in the Sphere Draft, tap a bubble or an orbit planet → **☆ Nominate for the Five** (tap again to remove). In **Review one by one** there is the same button, or press **N**. Nominees carry a gold ★ on their bubble, planet and orbit chip. Members of the Five can't be nominated (they already hold a place).
- **★ Debate the Five · N** (next to Review one by one) opens a sheet with the current Five and the nominees (× removes a nominee). **Open the debate in Claude** opens claude.ai with a ready message: the current Five and each nominee with priority, progress, last activity, up to 5 open tasks and notes, plus the rest of the orbit by name. It asks Claude to argue for and against each, point out conflicts, ask up to 3 questions, then suggest a ranked Five. The message is also copied; if it is very long, claude.ai opens empty and you paste.
- **You place the winners** in the Sphere Draft as usual. A nominee placed in the Five loses its ★ (it won).
- Career (Belay) and Apperse are not built yet. The message says so and asks you directly when career goals matter.

Check: footer reads **build v133 · opens offline · five debate**.

---

# v132 — Review one by one: swipe each app in or out of orbit · built on v131

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v132`). **No SQL ships with this build.**

Sphere Draft → **Review one by one** (next to Undo) shows every app, topic and office task outside The Five as a card, one at a time, in the table's order (Priority first by default; the All / Apps / Study / Office filter applies).
- Each card: name, category, priority, **Now: in orbit / not in orbit**, last activity (green "Updated …" for the last 3 days, orange after 14), progress, the first open tasks and the start of the notes.
- **Swipe right / In orbit →** puts it in orbit. **Swipe left / ← Not in orbit** takes it out (back to the table). **Skip** leaves it as it is. Keys: → ← and ↓ skip.
- Each decision is saved at once and is one step of the draft's **Undo**. **← Back** (or Backspace) returns to the previous card and puts its decision back.
- The end screen counts in orbit / not in orbit / skipped and names what changed. Esc closes the review only.
- The Five are not in the review (they are chosen on purpose).

Check: footer reads **build v132 · opens offline · review mode**.

---

# v131 — quick orbit in the Sphere Draft · built on v130

Upload `js/wf-sphere-draft.js`, `css/wf-sphere-draft.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v131`). **No SQL ships with this build.**

Putting apps in orbit took three taps each (bubble → details → Orbit), and a new item sent to orbit landed in The Five whenever a slot was free.
- **Orbit means orbit.** The Orbit button, the `O` key and dropping on the dashed ring now put a new item in orbit even while The Five has free slots. **Add as #N** still fills The Five.
- **Tap → Orbit** switch next to All / Apps / Study / Office: while it is on, each bubble you tap goes straight to orbit, with no details window. Tap the switch again for details. The choice is remembered on this device.
- **All to orbit** on each category header (By category view) sends every bubble shown in that category to orbit in one move; one **Undo** takes it back. It respects the Apps / Study / Office filter and the search.
- Orbit chips under Week load are sorted by category and carry the category colour.

Check: footer reads **build v131 · opens offline · quick orbit**.

---

# v130 — review fix: a Tapal update keeps your notes · built on v129

Upload `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v130`). **No SQL ships with this build.**

Found in the review of v118–v129: when Import from Tapal updated an existing copy, it kept only the fields shown on the review card, so a note, romaji line or katakana name you had added to that copy was dropped. They now stay.

---

# v129 — "Split building & room out" in the Edit form · built on v128

Upload `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v129`). **No SQL ships with this build.**

Vault → Addresses → **Edit** on a Japanese address: under 住所(番地) there is a **Split building & room out** button. It moves the building and room (e.g. アーバンテラス南浦和 201号室) into 建物名 + 部屋番号, keeps the street part (文蔵二丁目11番15号) in 番地, and, if the line starts with 都道府県 / 市区町村 and those fields are empty, fills them too. Nothing is saved until you press **Save**. Works on any Japanese address, imported or typed.

---

# v128 — Japanese lines that start with 都道府県 / 市区町村 · built on v127

Upload `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v128`). **No SQL ships with this build.**

Import from Tapal: a Japanese address line such as `埼玉県さいたま市南区文蔵2丁目11番15号 アーバンテラス南浦和 201号` now fills 都道府県 (埼玉県) and 住所(市区町村) (さいたま市南区) when Tapal's own fields are empty or in romaji ("Saitama"), then splits the rest into 番地 (文蔵2丁目11番15号) and 建物名 (アーバンテラス南浦和 201号).

**Already-saved copies change only when you run Import from Tapal again and press Save.** The review must be on this build: footer **build v128 · opens offline · jp address split**.

---

# v127 — Import from Tapal shows a review first · built on v126

Upload `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v127`). **No SQL ships with this build.**

## What changed
- **Review before saving.** Import from Tapal opens a window listing every Tapal address: on the left exactly as typed in Tapal, on the right the Vault fields it will become. Edit any field, switch India / Japan, tick or untick each one. Nothing reaches the Vault until **Save N to the Vault**; Cancel changes nothing.
- **Japanese addresses split properly.** Tapal keeps street and building in one line. The part with 丁目 / 番 / 1-1-22 goes to 住所(番地), the rest (building, 号室) to 建物名+部屋番号. City and ward join without a space; an English state name (e.g. "Chiba") is not put in 都道府県.
- **Copies imported by v126** show as "Will update the copy", ticked, so the first review corrects them in place (no duplicates).
- **Your fixes stay fixed.** The Vault remembers what Tapal's data looked like at import. Next time, an address is offered for update only if it changed in Tapal; if you had fixed it in the review, it is offered unticked ("tick to replace your fixed copy"). Your own sender addresses start unticked.

---

# v126 — Import from Tapal (via Akatsuki) · built on v125

Upload `js/weekly-focus-app.js`, `css/weekly-focus.css` and `sw.js` (cache → `weekly-focus-v126`). **No SQL ships with this build.** It needs Akatsuki's shared address view (`akatsuki_addresses`, requested 2026-11-01); until that exists the button says so and changes nothing.

## What changed
Vault → Addresses has an **Import from Tapal** button next to + Add address.
- Copies every active address Tapal keeps (recipients and senders) into the Vault. Indian addresses use the India shape (name, house, city, district, state, PIN, phone); Japanese ones (country JP or a prefecture ending in 都/道/府/県) use the Japan shape.
- Each copy is tagged **from Tapal**. Press Import again to pick up changes made in Tapal: a copy is updated only if you haven't edited it in WF since the last import; edited copies are kept and counted.
- Archived Tapal addresses are skipped. WF never writes back to Tapal.
- Your own **sender** addresses are imported only if you say yes when asked. Tapal's notes stay in Tapal (Akatsuki keeps them out of the view).
- Akatsuki's view: `akatsuki_addresses` (R057). Tapal stores no country for recipients, so WF treats an address as Japanese when the PIN looks like `NNN-NNNN` or the state is a 都道府県. A Japanese name that can't be split safely goes whole into 姓.

---

# v125 — Cloud sync footer stays on one line on phones · built on v124

Upload `css/weekly-focus.css`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v125`). **No SQL ships with this build.**

On phones 360 px wide or narrower, the build line at the bottom of the Cloud sync window broke onto two lines. It now stays on one line and ends with "…" when space runs out; the build number always shows, and the full text appears on hover / long-press.

Check: footer reads **build v125 · opens offline · phone footer** (on a narrow phone: "BUILD V125 · OPENS OFFLINE …").

---

# v124 — sign-in text brought up to date · built on v123

Upload `index.html`, `js/weekly-focus-app.js` and `sw.js` (cache → `weekly-focus-v124`). **No SQL ships with this build.**

- Sign-in banner: "nothing is stored locally" removed. It was no longer true (unsent edits, settings and Code tab files are kept on the device).
- Cloud sync window and its status lines: "magic link" replaced by the real flow, your email plus the 6-digit code from the email.

Check: footer reads **build v124 · opens offline · sign-in text**.

---

# v123 — share links on snippet-room.vercel.app · built on v122

Upload `js/config.js` (`shareBase` → `https://snippet-room.vercel.app/code`), `js/weekly-focus-app.js` (build number) and `sw.js` (cache → `weekly-focus-v123`). **No SQL ships with this build.**

The Share window now gives links like `https://snippet-room.vercel.app/code#<token>`. The token is unchanged, so a folder's link keeps working; only the address in front of it is new. Old `…/Weekly_focus/share.html#…` links keep working too.

**Before merging:** the domain `snippet-room.vercel.app` must be added to the Vercel project (Settings → Domains). Check `https://snippet-room.vercel.app/code#test` shows "Link not available".

---

# v122 — cleaner share page, neutral share address · built on v121

Upload: `share.html`, `js/wf-share.js`, `js/wf-code.js`, `js/config.js`, `vercel.json` (new), `js/weekly-focus-app.js` (build number), `sw.js` (cache → `weekly-focus-v122`). **No SQL ships with this build.**

## What changed
1. **A link that doesn't work shows one message** ("Link not available" + why) and nothing else: no empty file list, no Refresh / Download buttons.
2. **Neutral tab icon** (`</>`) on the share page instead of the Weekly Focus icon.
3. **Share links can live on a neutral address.** `js/config.js` → `shareBase`. Empty (default) keeps today's links (`…github.io/Weekly_focus/share.html#…`). Set it to a Vercel address of your choice and every link the Share window shows uses it.
4. **`vercel.json`:** Vercel serves the share page at `/code` too, so a link can be `https://<name>.vercel.app/code#<token>`. GitHub Pages ignores this file.

Links already sent keep working; only newly copied links use the new address.

---

# v121 — share Code folders by link · built on v120

**SQL ships with this build:** run `migrations/20261029_01_wf_code_shares.sql` in Supabase → SQL Editor (all at once), then its VERIFY block. Until then the Share window says the database update is needed; nothing else changes.

Upload these files, then reload twice on every device:
- `share.html` (new) and `js/wf-share.js` (new): the read-only page your friend opens
- `js/wf-zip.js` (new): the zip writer, now shared by the Code tab and the share page
- `js/wf-code.js`, `index.html` (loads wf-zip.js), `js/weekly-focus-app.js` (build number, footer)
- `sw.js` (cache → `weekly-focus-v121`; only the app's own page is cached as the offline shell now)

## What changed
- **Share by link.** Code → ⋯ on a folder → **Share by link…**, or ⋯ on **All code** → **Share all code by link…**. Switch **Link is on**, then **Copy** and send it.
- **The link is fixed and live.** Your friend can keep it and open it any time; each open (and **Refresh**, and coming back to the tab) shows the current files. They can read, copy, download a file, or **Download all (.zip)**. No sign-in, no editing, nothing outside that folder.
- **Off / on / new.** Switching it off stops the link at once; switching it on again brings back the same link. **New link** retires the old one for good.
- **🔗** next to a folder (or All code) means it is shared.
- **All code ⋯** also gets **Download all as .zip**.

## How it is kept private
`weekly_focus_entries` keeps its RLS unchanged. The share page reads only through `wf_code_shared_list` / `wf_code_shared_file`, which return files inside the shared folder for a valid, switched-on token and nothing else. The token is 32 random characters and sits after `#`, so it is not sent to servers in the request or the referrer.

## Check after upload
1. Footer reads **build v121 · opens offline · share code**.
2. Share a folder → open the link in a private window → its files show; other folders don't.
3. Switch the link off → Refresh in the private window → "This link is switched off".

---

# v120 — download a Code folder as .zip · built on v119

Upload these three files, then reload twice on every device:
- `js/wf-code.js`
- `js/weekly-focus-app.js` (build number and footer only)
- `sw.js` (cache → `weekly-focus-v120`)

**No SQL ships with this build.**

## What changed
Code tab → a folder's **⋯** menu → **Download as .zip · N**. One `<folder>.zip` with every file in that folder and its subfolders, names and folder structure kept (empty subfolders too). The zip is built in the browser, so it also works offline. Characters a computer won't allow in a file name (`/ \ : * ? " < > |`) become `_`.

## Check after upload
1. Footer reads **build v120 · opens offline · folder zip**.
2. Code → ⋯ on a folder → Download as .zip → the zip opens in Explorer / Finder with every file.

---

# v119 — Open all quick links · built on v118

Upload these three files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `css/weekly-focus.css`
- `sw.js` (cache → `weekly-focus-v119`)

**No SQL ships with this build.**

## What changed
Under a card's **Quick links** there is now an **Open all · N** button and one chip per kind of link the card has:
Claude design · Claude AI · Claude Code · Live app · GitHub · PC folder · Other.
- **Open all** opens every link whose kind is ticked, each in its own tab. PC folders go to the launcher (or the path is copied, as before).
- **Tap a chip** to skip or include that kind. The choice applies to every card and syncs across devices (`meta.lkOff`). Everything is ticked to start with.
- The kind comes from the address, not the label, so "Cladue AI" and "Claude AI" count the same. Placeholder links such as `https://111` never open.

**One-time browser step:** the first time, the browser lets only one tab through and blocks the rest. A message says so. Click the pop-up icon in the address bar, choose **Always allow pop-ups** for this site, and tap Open all again. Phones usually open only the first link.

## Check after upload
1. Footer reads **build v119 · opens offline · open all links**.
2. Open a card with several links → **Open all** → allow pop-ups once → all ticked links open.

---

# v118 — Vault copy helpers for Japanese addresses (Phase 5) · built on v117

Upload these three files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `css/weekly-focus.css`
- `sw.js` (cache → `weekly-focus-v118`)

**No SQL ships with this build.** Nothing about how records are stored changes.

## What changed (Vault → Addresses, records with the Japan country only)
1. **日本語 / EN switch** on each record's header. It switches the field labels, how 番地 is shown and the phone format. The choice is remembered per record on this device (`wf_vlang`); records start in 日本語.
2. **番地:** a stored `1-1-22` shows and copies as `1丁目1番22号` in 日本語, and as `1-1-22` in EN. A button copies the other form. Only a final block of three numbers is converted, so a town name or `1-1-22-305` is left alone.
3. **Postal code halves:** buttons `336` and `0025` copy each half, for forms with two boxes.
4. **Phone:** shown and copied as `090-1234-5678` (日本語) or `+81 90-1234-5678` (EN). Typed as `+81…`, full-width or without hyphens, it is still recognised. A button copies the digits only (`09012345678`). Numbers that aren't Japanese are left as typed.
5. **Copy all** and **全角** use the same forms as the record shows.
6. Phones: the record header wraps its buttons below the title instead of squeezing it.

## Check after upload
1. Footer reads **build v118 · opens offline · vault copy helpers**.
2. Open a Japan address. Tap **336** → paste gives `336`. Tap **EN** → 番地 shows `1-1-22` and the phone `+81 …`.

---

# v117 — Set logo · built on v116

Upload these five files, then reload twice on every device:
- `js/wf-logos.js`
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `js/weekly-focus-app.js` (the logo hook for the draft, build number, footer)
- `sw.js` (cache → `weekly-focus-v117`)

**No SQL ships with this build.** It writes through Akatsuki's R038 store: bucket `akatsuki-logos` and RPC `akatsuki_app_identity_upsert`.

## What changed
1. **Set logo.** Tap any app bubble or planet in the Sphere Draft. The details window has a **Logo** section:
   - **Upload image:** any image the browser can read (PNG, JPEG, WebP, GIF, SVG). WF turns it into one square 256 px PNG or WebP under 64 KB, names it by its hash and stores it in Akatsuki's store. Every app that reads the store shows it.
   - **Use an emoji:** one emoji instead of an image.
   - **Use the site's icon:** only for apps with a live site that currently use an upload or emoji. It goes back to the site's icon and asks the sync to fetch it.
   - A line says where the current logo comes from, or why the store has none (no PNG icon on the site, icon file missing, page too big).
   Study and office items have no Logo section.
2. **Names behind logos stay hidden.** Long names (ScreenToll, Astrocyte, Calender_app…) showed clipped text under the logo, because the "hide" class was never applied to names with a size class.
3. **Long names fit their circle.** Names wrap after `_` or `-`, and each one is measured and shrunk until it fits. A word breaks mid-way only if it still doesn't fit at the smallest size.

## Check after upload
1. Footer reads **build v117 · opens offline · set logo**.
2. Tap Hypnos → Upload image → pick any picture → "Logo saved". The bubble shows it, and so do your other devices after a reload.
3. Command_centre_advanced and "Commonplace - C++" sit inside their circles.

---

# v116 — logo registration fix · built on v115

Upload these three files, then reload twice on every device:
- `js/wf-logos.js`
- `js/weekly-focus-app.js` (build number only)
- `sw.js` (cache → `weekly-focus-v116`)

**No SQL ships with this build.**

## What changed
When two cards map to the same app in the logo store, WF now registers the one that links to the live site. Before, the first card won, so "Food_department_advanced" (no links) hid the address of "Food department". On the next load WF updates that row and asks the sync for its logo.

## Known issue (hub side, reported to Akatsuki)
The `akatsuki-logo-sync` function rejects the browser's CORS preflight (OPTIONS → 405), so WF's call to it is blocked. Akatsuki's daily sync and its one full sync still fill the logos. Until then WF shows icons from the live sites.

## Check after upload
1. Footer reads **build v116 · opens offline · shared logos**.

---

# v115 — shared logos live (Akatsuki R038) · built on v114

Upload these three files, then reload twice on every device:
- `js/wf-logos.js`
- `js/weekly-focus-app.js` (build number and footer only)
- `sw.js` (cache → `weekly-focus-v115`)

**No SQL ships with this build.** The logo store (bucket `akatsuki-logos`, view `akatsuki_app_logos`, RPC `akatsuki_app_identity_upsert`, edge function `akatsuki-logo-sync`) was built and applied by Akatsuki as hub migration R038.

## What changed
- The logo sync accepts at most 40 apps per call. WF now sends the apps it registers in calls of 40.
- Nothing else: v109 was already built against R038's names. On the first signed-in load WF registers every app in the store, asks the sync to copy the hosted apps' icons, and shows them.

## Notes
- An app's site icon is stored only if it is a square PNG or WebP of 64 KB or less. Otherwise the store has no logo for it and WF keeps reading the icon from the live site.
- All "Commonplace …" cards link into the one Commonplace site, so they share its logo. "KG chart" and "Mechanical - GD&T" both link to KG_chart_new and share that logo too.

## Check after upload
1. Footer reads **build v115 · opens offline · shared logos**.
2. Open WF once while signed in, then wait a minute and reload: planets and bubbles show logos, and the red core shows Akatsuki's.

---

# v114 — compact filters on phones · built on v113

Upload these four files, then reload twice on every device:
- `js/weekly-focus-app.js` (build number only)
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `sw.js` (cache → `weekly-focus-v114`)

**No SQL ships with this build.**

## What changed (phones only, 600 px wide or less; desktop unchanged)
In the Sphere Draft the block between the sphere and the bubbles is one row: **All / Apps / Study / Office** plus a 🔍 button. Search, **By category** and the sort open when you tap 🔍 (the cursor goes to search); tap again to fold them away. A dot on 🔍 shows while a search, the flat list or a non-default sort is in effect. The priority legend is one short line. About 70 px instead of about 200 px.

## Check after upload
1. Footer reads **build v114 · opens offline · compact filters**.
2. Phone: the bubbles start right under the type row. Tap 🔍 → search, group, sort appear.

---

# v113 — review fixes · built on v112

Upload these three files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `js/wf-logos.js`
- `sw.js` (cache → `weekly-focus-v113`)

Everything else is unchanged from v112. **No SQL ships with this build.**

## What changed (a review of v107–v112, nothing new to use)
1. **Service worker:** pages and icons of the *other* apps on celeritas7.github.io are no longer cached by Weekly Focus. The logo fallback reads them, and the old rule cached them for good, so a changed logo on a sibling site would not have shown until the next Weekly Focus deploy.
2. **Logo store:** a failed read of Akatsuki's store (network error) is retried after a minute, not on every redraw.
3. **Today · Build:** "Will · next in line" only ever shows an orbit app; with an empty orbit it is hidden instead of showing an app outside the sphere.
4. The Akatsuki lookup is cached per app-list change (it ran inside every rank sort).

## Check after upload
1. Footer reads **build v113 · opens offline · review fixes**.
2. Today tab with nothing in orbit: no "Will" row.

---

# v112 — Akatsuki always at the centre · built on v111

Upload these four files, then reload twice on every device:
- `js/weekly-focus-app.js` (build number only)
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `sw.js` (cache → `weekly-focus-v112`)

**No SQL ships with this build.**

## What changed
In the Sphere Draft, Akatsuki now stays at the centre all the time. While it has open tasks it is the bright red moon (open count + next task); with none it is **dimmed** and reads **All clear**. Tap it either way to open the Akatsuki card. The Five count stays in the header (The Five n/5). The red core bar on Today and Week still shows only while Akatsuki has open tasks.

## Check after upload
1. Footer reads **build v112 · opens offline · core always shown**.
2. Tick off all Akatsuki subtasks → the draft's centre stays, dimmed, "All clear". Add one → bright red again.

---

# v111 — an emptied slot stays empty · built on v110

Upload these two files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `sw.js` (cache → `weekly-focus-v111`)

Everything else is unchanged from v110. **No SQL ships with this build.**

## What changed
- Taking an app out of the Five (send back, ◎, ×, drag to orbit) **leaves its slot empty**. Nothing moves up from orbit by itself any more; you fill the slot when you choose. The Five stay in order, so the free slot is the last one.
- **Ranks**: the Five are 1–5 with gaps allowed; orbit apps follow from 6; apps outside the sphere come after them. An app outside the Five never shows a target rank.
- **Rank picker**: ranking an app 1–5 puts it in the Five at that place (a full Five drops its last app to orbit); it never pulls other apps in. Ranking a target 6+ takes it out and leaves the slot empty.
- **Today · Build**: Must / Can show only real targets; **Will · next in line** is the first orbit app.

## Check after upload
1. Footer reads **build v111 · opens offline · slots stay empty**.
2. Send a target back → the Five show 4 and an empty slot; orbit is unchanged.
3. Rank an orbit app #2 → it lands at #2; nothing else joins the Five.

---

# v110 — sphere bubbles · built on v109

Upload these four files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `sw.js` (cache → `weekly-focus-v110`)

`index.html` and `js/wf-logos.js` are unchanged from v109. **No SQL ships with this build.**

## What changed (Sphere Draft)
- The table is **just bubbles**: logo (or the name) inside, the ring colour is the priority (red High, amber Medium, green Low), grouped by category. A legend sits under the filters.
- **Tap a bubble** → a details window (bottom sheet on a phone): name, category, priority, progress, last touched, every open task, notes. One big button **Add as #n** (or **Add to orbit** when the Five are full), plus **1–5 / Orbit** to place it exactly, and **Open the full card to edit**.
- **Tap a planet** in the sphere → the same window with **Send back to the table** and **Move it to 1–5 / Orbit**.
- **Esc** closes the window first, then the draft. Dragging and the 1–5 / O keys still work.

## Check after upload
1. Footer reads **build v110 · opens offline · sphere bubbles**.
2. **+ Add to sphere** → bubbles only. Tap one → its tasks and notes are readable; **Add as #1** puts it in the sphere and closes the window.
3. Tap a planet → **Send back to the table** returns it.

---

# v109 — app logos · built on v108

Upload these six files, then reload twice on every device:
- `index.html` (loads `js/wf-logos.js`)
- `js/wf-logos.js` (new)
- `js/weekly-focus-app.js`
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `sw.js` (cache → `weekly-focus-v109`)

**No SQL ships with this build.** The logo store is Akatsuki's (hub migration **R038**); WF only reads it and seeds it through Akatsuki's RPC.

## What changed
- Planets in the Sphere Draft show the app's **logo**; an app without one shows its **name** inside the planet (no label underneath, so the sphere is more compact). Orbit planets: logo or a short name. Cards on the table get a small logo. The Akatsuki core shows its logo in the red moon and in the core bar.
- **Where logos come from**, in order: Akatsuki's shared store (`akatsuki_app_logos`: uploaded, emoji or synced from the app's site) → the app's own GitHub Pages site (home-screen icon, else the largest manifest icon ≤ 512 px, else its browser icon), remembered on this device for a week → no logo.
- **Until R038 is live**, the store isn't there and WF quietly uses the live sites. No errors, nothing to do.
- **Once R038 is live**, WF sends each app (name + live link) to Akatsuki once, using Akatsuki's key rule (Pages repo name, or a slug of the name), then only apps that are new or renamed. New hosted apps trigger Akatsuki's logo sync.

## Check after upload
1. Footer reads **build v109 · opens offline · app logos**.
2. Open **+ Add to sphere**: apps with a github.io link in Quick links show their logo within a few seconds; others show their name.
3. After R038 lands: reload once; Akatsuki's `akatsuki_app_identity` gets one row per app; a day later (or after the sync runs) the hosted apps' logos come from the store.

---

# v108 — Akatsuki is the core of the sphere · built on v107

Upload these four files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `js/wf-sphere-draft.js`
- `css/wf-sphere-draft.css`
- `sw.js` (cache → `weekly-focus-v108`)

`index.html` is unchanged from v107. **No SQL ships with this build.** `wf_keep_history()` is owned by `migrations/`.

## What changed
The app card named **Akatsuki** is the core of the sphere: always in it, never one of the Five, never in orbit, never on the Sphere Draft's table, and it has no rank.
- While Akatsuki has **open subtasks**, a red **Core · Akatsuki** bar shows on **Today** (above Build) and on the **Week** tab (above the Five), with the next task and the open count. Tap it to open the Akatsuki card. With no open subtasks the bar is hidden.
- In the **Sphere Draft**, the centre becomes Akatsuki's red moon while it has open subtasks; tap it to open the card. Otherwise the centre shows the n/5 count.
- If Akatsuki was one of the Five, it leaves its slot on first load and the next sphere item moves up.
- Its ◎ button and the rank picker say it is the core and change nothing.

## Check after upload
1. Footer reads **build v108 · opens offline · Akatsuki core**.
2. Akatsuki is no longer in the Five; the Five are refilled.
3. Add a subtask to Akatsuki → the red bar appears on Today and Week. Tick it done → the bar disappears.
4. Open **+ Add to sphere** → the red moon is in the centre; Akatsuki is not on the table.

---

# v107 — Sphere Draft · built on v106 (v106 was never deployed, so this upload carries both)

Upload these five files, then reload twice on every device:
- `index.html` (loads the two new files)
- `js/weekly-focus-app.js` (v106 changes + the Sphere Draft hook)
- `js/wf-sphere-draft.js` (new)
- `css/wf-sphere-draft.css` (new)
- `sw.js` (cache → `weekly-focus-v107`, caches the new files for offline)

**No SQL ships with this build.** The history function `wf_keep_history()` is owned by the repo (`migrations/`). Never paste SQL that redefines it.

## What changed
**+ Add to sphere** (the empty slot in The Five, and the tile under "Also in the sphere") now opens the **Sphere Draft**: every active app, study topic and office task on one table, grouped by category; tap to pull one in, drag onto a number to rank it, onto the ring for orbit; week-load meter; Auto-fill; Undo. A picked card leaves the table. Moves go through the existing sphere functions, so storage and sync are unchanged. If `wf-sphere-draft.js` is missing, the old list opens instead.

## Check after upload
1. Footer reads **build v107 · opens offline · sphere draft**.
2. Tap **+ Add to sphere** → the draft opens. Tap 2 cards → they become targets #1 and #2 on the board behind it (close with **Done** or **Esc** to see).
3. Fill The Five, tap a 6th → it shows under "Also in the sphere" on the board.
4. On a second device, the same Five appear after sync.
5. Then run the v106 checks below (they were never run on a deployed build).

---

# v106 — empty-read guard · local only, not deployed

Built on v105 (live 18 Oct). Upload only these two files, then reload twice on every device:
- `js/weekly-focus-app.js`
- `sw.js` (cache → `weekly-focus-v106`)

`js/wf-login.js`, `index.html` and the CSS are unchanged from v105.

**No SQL ships with this build.** The history function `wf_keep_history()` is owned by the repo (`migrations/`). Never paste SQL that redefines it.

## Why
v105 test, 18 Oct: offline with 3 unsent changes → back online → pill showed **⚠ 99 not synced**, the sphere briefly emptied, then **Syncing 31…** → **Synced**. The first read after reconnecting most likely went out before the sign-in had refreshed. A read without a valid sign-in gets **no rows and no error** (row-level security), and v105 treated that as a new, empty board: it re-uploaded every row from this device's copy and merged the unsent app-list edit against an empty list. The copy was minutes old, so the result matched the cloud. With a days-old copy it would have overwritten newer edits from other devices.

## What changed
1. **An empty answer for a known board is never trusted.** If this device has seen the board before (local copy or an earlier pull) and the cloud answers with no rows, nothing is uploaded, nothing is merged, the sign-in is refreshed, and the next pull decides. A toast says so at most once a minute. The old "empty cloud + data here → seed the cloud" path is gone. That also closes the v105 limit where a board deleted on one device could be revived by another.
2. **A fresh token before every read.** Before the first sync, the 15-second poll, tab return and coming back online, the session is refreshed if it expires within a minute.
3. **Update bar, for real.** v105 devices will show **Update** for this build. That is test 7 from v105.

## Check after upload
1. Footer reads **build v106 · opens offline · empty-read guard**. A v105 device shows the Update bar first.
2. Repeat the v105 sequence: online reload → DevTools **Offline** → reload → add a Vault record + an app card → reload → **No throttling**. The pill should go **☁ Offline · 3 → ☁ Syncing 3… → ☁ Synced**. No 99, the sphere never empties.
3. Console: no `[wf] v106: the cloud answered an empty …` line. If you do see one, the guard worked. Send me the lines around it.

## Read-only probe (Claude Code, optional)
Confirms what v105 wrote at ~10:30 UTC on 18 Oct. Read-only, nothing changes:
```sql
select item_key, saved_at from weekly_focus_history where saved_at > '2026-10-18 09:30+00' order by saved_at desc limit 120;
```
Many `app:` / `study:` rows within one second = the re-upload. Since the copy was fresh, each should match its previous snapshot.
