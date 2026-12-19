# Freestyle replaces Matchup — design (2026-12-19)

Status: written and waiting for the user's approval. It will become D-81 and change FR-FS / FR-MU / FR-INS / FR-RD in
the SRS.

## 1. Intent

Testing a play against a defense happens in one place, Freestyle. Freestyle can load saved plays (offense or
defense) onto the board, the coach edits them in place, and when saving decides whether to overwrite the play they
started from or create a new one. The Matchup page and the idea of a saved "matchup" leave the app. Install, which
is built on saved matchups, is hidden until it is redesigned.

## 2. What the user decided

- Remove the Matchup feature completely: the page, its routes, the Playbook "Matchup" tab, the matchup count on play
  cards, "Tạo matchup", and the controls only that page had (seed, noise, "Chạy 50 lần", lineups, Kém/TB/Hay per
  matchup, anticipation, perception and QB-eye overlays, Random defense).
- Freestyle gets "Chọn play có sẵn" for each side. Loading a play **replaces every player of that side**, including
  players already dragged in. The other side is untouched.
- Saving a side that was loaded from a saved play and then edited asks: **overwrite the original play** or **create a
  new play**.
- Install is **hidden for now** (nav, routes, Present, "Thêm vào Install"). Its code stays so it can come back.
- **Saved matchups and installs stay as they are**, on the device and on the server. Nothing is migrated or deleted.
  They are not shown anywhere. They keep syncing, importing and exporting as today.

## 3. Goals, non-goals, anti-goals

Goals
- Load a saved 5v5 play into either side of Freestyle in two taps.
- Edit, run ("Chạy thử"), and save back without leaving Freestyle.
- No data loss: old matchups and installs survive untouched, and JSON export still contains them.

Non-goals
- Redesigning Install (later, when Install comes back, items will point at a pair of plays).
- Bringing the Advanced matchup controls into Freestyle. Freestyle keeps its Simple sim input (D-27).
- Formats other than 5v5 in Freestyle.

Anti-goals (a failure even if it works)
- A Freestyle save that silently overwrites a saved play. Overwriting is always an explicit choice.
- Losing the coach's board when they load a play into the wrong side. Loading is one undo step.
- Any hidden matchup or install record being changed or removed by the new flows.

## 4. Approaches

1. **Delete the Matchup page code, hide Install behind a code switch, keep the data (chosen).** The sim pieces that
   Freestyle, Suggest and the hidden Install still use move out of `src/features/matchup/` into a new
   `src/features/sim/`. The rest of the matchup feature folder is deleted.
2. Only hide the Matchup page. Rejected: the user asked to remove it, and it would leave a large unused code path.
3. Delete matchup data and migrate Install. Rejected by the user: keep the data hidden.

## 5. Behaviour

### 5.1 Freestyle: loading a saved play
- Each side has a "Chọn play có sẵn" button. It sits in the Freestyle top bar next to the side switch and acts on the
  active side. It is also in the player tray header for that side.
- The button opens a dialog listing the plays of the **active space**, for that side, **format 5v5 only**. Each row
  shows the name, formation and a small thumbnail. A search box filters by name. Sorting is by `updatedAt`, newest
  first. An empty list explains why ("Chưa có play phòng thủ 5v5 nào trong không gian này").
- Picking a play replaces that side in `editorStore` (`play` or `companion`, whichever holds that side) with a deep
  copy of the saved play. It is one undo step, so Ctrl+Z brings the previous board side back. The tool resets to
  Chọn. If the trial view is open, it re-runs (the existing auto re-run, FR-FS-06).
- The board remembers, per side, the **source**: `{ playId, name, spaceId, baseline }`. `baseline` is the loaded
  play's content (without meta keys, `updatedAt` and `createdAt`). The source and the board are saved in the
  Freestyle draft (`flagbook.freestyle.v1` gains an optional `sources` field; old drafts without it still load).
- A side with a source shows its name in the side switch label ("Tấn công · Smash"). The label gets a "•" when the
  board differs from the baseline.
- "Mới" (clear board) clears both sides and both sources.
- Loading a play into a side, then dragging extra players in, is fine; that is an edit.

### 5.2 Freestyle: saving
- "Lưu thành play" becomes "Lưu". It is enabled when at least one side has players. The old rule (both sides
  needed) goes away because no matchup is created.
- "Lưu" opens a dialog with one row per side that has players:
  - **Side with a source, edited:** two radio options. "Ghi đè play gốc <tên>" and "Tạo play mới". The default is
    "Tạo play mới". Overwrite is disabled, with the reason shown, when the user cannot write the original (a team
    play by another member, FR-TEAM-05) or the original no longer exists.
  - **Side with a source, not edited:** "Không thay đổi". Nothing is written. A checkbox lets the coach still make a
    copy.
  - **Side without a source:** "Tạo play mới".
  - Every "Tạo play mới" row has a name field. Offense is prefilled with the first `suggestPlayNames` result (D-80),
    or else `freestyleName(now)` + " · Tấn công". Defense is prefilled with `freestyleName(now)` + " · Phòng thủ".
- Saving writes through `playsRepo` in the active space:
  - Overwrite keeps the original's id, name, tags and notes and replaces `players`, `formation`, `strength`,
    `strengthOverridden`, `progression`, `readPlan` and `alignTo`.
  - A new play gets a new id and the tag `freestyle`, as the save does today.
- After saving, the dialog closes and the app stays in Freestyle with a "Đã lưu" status. Each saved side's source
  becomes the play just written, with a fresh baseline. The next save then offers to overwrite that play.
- The overwrite is not guarded against the original having changed elsewhere since it was loaded. The coach chose to
  overwrite. Sync conflict handling (FR-SYNC) still applies to the write itself.

### 5.3 Other entry points to Freestyle
- Play card "Tạo matchup" becomes "Thử trong Freestyle". It opens `/freestyle?offense=<id>` or `?defense=<id>` and
  loads that play into its side, replacing it. The other side keeps the current draft.
- Suggest's "Mở matchup" becomes "Mở trong Freestyle": `/freestyle?offense=<id>&defense=<id>` loads both sides.
- The query params are read once on mount and then removed from the URL, so a reload does not load them again. A
  play id that is missing, not 5v5, or the wrong side is ignored with an inline notice.

### 5.4 Removed (Matchup)
- Routes `/matchup/new` and `/matchup/:id` redirect to `/freestyle`, so old bookmarks land somewhere useful.
- Playbook: the Matchup tab and `MatchupList` go away, `?tab=matchups` falls back to plays, and the matchup count
  badge on cards goes away.
- Delete play: the dialog no longer looks at matchups or installs. Deleting a play leaves hidden matchups that refer
  to it unchanged, so the reference dangles. Install, when it returns, skips items whose plays are missing (the public
  share viewer already does). `PlayInUseError` and the "blockedByOthers" path are removed.
- Random defense (FR-RD-01..04) goes with the Matchup page.
- Settings → Benchmark keeps working. It runs the sample offense × defense pairs through the engine and does not need
  the Matchup page. Its wording drops "matchup".

### 5.5 Hidden (Install)
- One code switch, `INSTALL_ENABLED = false` in `src/config/features.ts`. When it is false:
  - the nav entry is hidden;
  - `/install`, `/install/:id` and `/install/:id/present` redirect to `/`;
  - "Thêm vào Install" is not mounted;
  - the Install share option is not offered.
- Public share links of kind `install` that were already handed out keep working in the public viewer. The viewer is
  read-only and does not depend on the hidden pages.
- Wristband is not part of Install and stays.

### 5.6 Data and sync (unchanged)
- The Dexie tables `matchups` and `installs`, the record kinds `matchup` and `install`, the server schema,
  validation, push and pull, team copy and JSON export and import all stay as they are. No schema bump, no migration.
- The seed may still add its sample matchups and install. They are hidden.

## 6. Code layout

- New `src/features/sim/`, moved from `src/features/matchup/`: `buildSimInput` (`createMatchup` stays as a
  transient in-memory helper), `useMatchupSim`, `MatchupField`, `OpenWindows`, `QbModePanel`, `useQbMode`,
  `useMatchupShortcuts`, `bestThrow`, `overlays`, and whatever else these import. A rename to drop "Matchup" from
  these names is left to the builder.
- Deleted: `MatchupPage`, `ControlsPanel`, `PlayerPanel`, `RandomDefense`, `RunManyPanel`, `NewMatchupDialog`,
  `ResultPanel` and `ReadTimeline` unless something kept imports them, `src/store/matchupStore.ts`, the Playbook
  `MatchupList`, and their tests and strings.
- New in Freestyle: `PlayPickerDialog`, `SaveDialog` (replaces `SaveButton`'s direct save), `sources` in the draft
  and the store, and a pure `boardDiffers(baseline, play)` helper next to the draft code.
- `docs/SRS.md`:
  - FR-MU-* and FR-RD-* are marked removed (D-81);
  - FR-INS-* are marked hidden (D-81);
  - FR-FS-10 is rewritten (save, overwrite or new);
  - FR-FS-13 (start from a saved play) is now P0;
  - FR-FS-17 is new (load replaces the side);
  - FR-PB-03 loses the matchup count.
- E2E specs for the Matchup page and Install are deleted or skipped, and new Freestyle specs cover loading and saving.

## 7. Calls I made (check these)

- The picker lists plays of the active space only, 5v5 only.
- The save dialog defaults to "Tạo play mới". Overwrite is never the default.
- Overwrite keeps the original's name, tags and notes. Only the drawing changes.
- Saving no longer needs both sides, and stays in Freestyle afterwards.
- `/matchup/*` redirects to `/freestyle`, and `/install*` redirects to `/`.
- Deleting a play no longer cascades to hidden matchups or installs.
- Existing public Install share links keep working.

## 8. Settled after the builder check (my calls)

1. **Board ids.** A loaded play goes onto the board under a **fresh id**. The original id lives only in
   `sources[side].playId`. Nothing keyed by the board play's id (draft, trial, undo) can reach the saved play. Only
   the explicit overwrite writes to `playId`.
2. **Undo covers the source.** `sources` joins `play` and `companion` in the zundo-tracked slice of `editorStore`.
   Ctrl+Z after a load brings back the previous players and the previous source together. The "•" marker is derived
   from `boardDiffers` and never stored.
3. **URL entry points** (`?offense=` / `?defense=`) behave exactly like the picker. They run after the draft is
   restored, as one undoable load that replaces that side without asking (the user's rule: loading overrides the
   players already there). They do not clear history.
4. **What "edited" means.** `boardDiffers(baseline, play)` compares only the fields an overwrite writes: `players`,
   `formation`, `strength`, `strengthOverridden`, `progression`, `readPlan` and `alignTo`. It ignores id, name, tags,
   notes, timestamps and meta. The ball spot is not part of a play, so it never counts as an edit.
5. **Overwrite across spaces.** Overwrite is offered only when `sources[side].spaceId` is the active space, the
   original still exists there, and the user can write it. Otherwise the radio is disabled with its reason ("Play
   gốc ở không gian khác", "Play gốc đã bị xóa", "Play của thành viên khác"). Switching space keeps the board.
6. **Public share links.** The `/s/...` viewer routes sit outside `Layout` and are not touched. The redirects match
   only `/install`, `/install/:id` and `/install/:id/present`.
7. **Dangling references are safe.** The server's push accepts a play delete without checking which records refer to
   it (`server/sync/push.ts` `applyDelete`), and the local repos only check on the cascade being removed. A hidden
   matchup keeps the stale play id.

   **Correction (final review).** The delete is accepted, but a later *put* of the referrer is not: `push.ts` answers
   `missing-ref` when a matchup or install points at a deleted play. So a hidden matchup or install whose play was
   deleted is rejected on push. While Install is hidden (`INSTALL_ENABLED` false) the client handles that rejection
   quietly (`syncError` stays, no notice, no conflict entry). The record keeps its local data and is not synced until
   it is edited again or Install returns.
