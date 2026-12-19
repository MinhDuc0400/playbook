# Freestyle Replaces Matchup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the Matchup page and hide Install. Freestyle becomes the place to test plays: it loads saved plays
into either side and saves back by overwriting the original play or creating a new one.

**Architecture:**
- The sim pieces still in use move from `src/features/matchup/` to `src/features/sim/`, and the rest of that folder is
  deleted.
- Install is hidden by one constant. Matchup and install data, sync and import/export are untouched.
- Freestyle keeps per-side "sources" (which saved play a side came from, plus its content at load time) in the
  undo-tracked slice of `editorStore`, persists them in the draft, and uses them in a save dialog.

**Tech Stack:** React 18, TypeScript strict, Zustand + zundo, Dexie repos, Vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-freestyle-replaces-matchup-design.md` (sections 1–8; §8 settles the builder's
questions).

## Global Constraints

- Work on `master`, one commit per task. Never push. Commit messages end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- UI text in Vietnamese, from `src/i18n/vi/*`. Code and comments in English.
- NFR-ARC: `domain/` stays pure (no React, Dexie or DOM). Features read data only through `src/db` repos and hooks,
  never `@/db/schema`. Tests that need a fresh DB use `@/db/__tests__/spaceFixtures` (`freshDb`,
  `freshDbWithSpaces`).
- No change to the Dexie schema, the `matchups` / `installs` tables, `RecordKind`, the server, sync, team copy or
  JSON import/export (spec §5.6).
- Freestyle stays 5v5 and keeps the Simple sim input (D-27).
- A loaded play goes on the board under a fresh id. Only the explicit overwrite writes to `sources[side].playId`
  (spec §8.1).
- `boardDiffers` compares only `players`, `formation`, `strength`, `strengthOverridden`, `progression`, `readPlan`
  and `alignTo` (spec §8.4).
- Overwrite is offered only when the source's `spaceId` is the active space, the play still exists there, and the
  user can write it. Otherwise the reason is shown: "Play gốc ở không gian khác", "Play gốc đã bị xóa" or "Play của
  thành viên khác" (spec §8.5).
- The save dialog's default choice is always "Tạo play mới" (spec §5.2).
- Every task ends with `pnpm typecheck`, `pnpm lint` and the touched test files green. The final task runs the full
  `pnpm test` and the affected E2E specs.

## Review Focus

1. **Loading a play, then undoing.** Ctrl+Z after "Chọn play có sẵn" must restore both the previous players and the
   previous source, so overwrite is never offered for a play no longer on the board. Covered in Task 5.
2. **A draft saved before this change**, with no `sources`, or with a malformed `sources`, must still restore the
   board, dropping only the bad source. Covered in Task 5.
3. **The source play is deleted, or the user switches space, between load and save.** Overwrite must be disabled with
   its reason and must never write into another space. Covered in Task 8.
4. **`/freestyle?offense=<id>` with an id that is a defense play, a 7v7 play, or missing.** It must not touch the board
   and must show a notice. A reload must not load it again. Covered in Task 7.
5. **Deleting a play that hidden matchups still reference** must succeed and leave those matchups unchanged. Covered
   in Task 3.

---

### Task 1: Move the shared sim pieces to `src/features/sim/`

**Files:**
- Move (`git mv`, keep names and exports) from `src/features/matchup/` to `src/features/sim/`: `buildSimInput.ts`,
  `useMatchupSim.ts`, `MatchupField.tsx`, `OpenWindows.tsx`, `QbModePanel.tsx`, `useQbMode.ts`,
  `useMatchupShortcuts.ts`, `bestThrow.ts`, `overlays.tsx`, plus any file in `src/features/matchup/` that these
  import, and their `__tests__` files.
- Modify imports in: `src/features/freestyle/*`, `src/features/install/PlayView.tsx`,
  `src/features/suggest/SuggestPage.tsx`, `src/features/share/*`, `src/features/matchup/*` (whatever remains).
- `src/store/matchupStore.ts` stays where it is. `MatchupField` and `overlays` use it.

**Interfaces:**
- Produces: the same exports under `@/features/sim/<file>`: `createMatchup`, `buildSimInput`, `levelOf`,
  `useMatchupSim`, `MatchupField`, `OpenWindows`, `QbModePanel`, `useQbModeState`, `useQbKeys`, `buildQbKeyMap`,
  `qbFeedback`, `useMatchupShortcuts`, `bestThrowTime`.

- [ ] **Step 1:** Run `git grep -l "@/features/matchup/" -- src` and list, for each importer outside
  `src/features/matchup/`, the modules it uses. Add any module those modules import from `src/features/matchup/` to
  the move list.
- [ ] **Step 2:** `git mv` the files and their tests. Rewrite every import to `@/features/sim/...`. Relative imports
  inside moved files are fixed the same way.
- [ ] **Step 3:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/features/sim src/features/freestyle src/features/install src/features/suggest src/features/share src/features/matchup`
  Expected: all green, with the same test count as before the move.
- [ ] **Step 4:** Commit `refactor(sim): move shared sim pieces out of features/matchup [D-81]`.

### Task 2: Remove the Matchup page; redirect its routes; Freestyle entry links

**Files:**
- Delete: `src/features/matchup/` (everything left after Task 1, with its tests), and any `src/i18n/vi/*` strings only
  they used (`matchup.ts` keys, `result.ts` if unused afterwards, the `vi.ts` re-exports).
- Modify: `src/app/router.tsx`. Replace both `matchup/*` routes with `{ path: 'matchup/*', element: <Navigate to="/freestyle" replace /> }`.
- Modify: `src/features/playbook/PlayCard.tsx`. Replace "Tạo matchup" (`card-matchup-<id>`) with a link "Thử trong
  Freestyle" (`card-freestyle-<id>`) to `/freestyle?offense=<id>` or `/freestyle?defense=<id>` by `play.side`.
- Modify: `src/features/suggest/SuggestPage.tsx`. The "open matchup" action navigates to
  `/freestyle?offense=<o>&defense=<d>`, with the label "Mở trong Freestyle".
- Modify: `src/features/freestyle/SaveButton.tsx`. Stop creating a matchup and stop navigating. Keep saving the two
  plays and show "Đã lưu". `saveTitle` becomes "Lưu 2 play vào Playbook". Task 8 replaces this button.
- Modify: `src/features/settings/BenchmarkSection.tsx` and `src/i18n/vi/settings.ts`. Change the wording from "matchup
  mẫu" to "cặp play mẫu" (spec §5.4). The behaviour is unchanged.
- Note: the spec's §6 lists `src/store/matchupStore.ts` for deletion. It stays, because `MatchupField` and
  `overlays` (moved in Task 1) use it.
- Tests: `src/app/__tests__/routes.test.tsx`, `src/features/playbook/__tests__/PlayCard.test.tsx`, the Suggest and
  Freestyle save tests.

**Interfaces:**
- Produces: the URL contract `/freestyle?offense=<playId>&defense=<playId>` (either param optional). Task 7 consumes
  it.

- [ ] **Step 1: Write the failing tests.**
  - routes: `it('/matchup/new and /matchup/:id redirect to /freestyle')`. Mount `/matchup/abc` and expect the
    Freestyle page (`freestyle-page`).
  - PlayCard: `it('offers "Thử trong Freestyle" linking to its side')`. An offense card has
    `card-freestyle-o1` with href `/freestyle?offense=o1`. A defense card has `/freestyle?defense=d1`.
  - Suggest: the open action navigates to `/freestyle?offense=…&defense=…`.
  - Freestyle save: after save, the location stays `/freestyle`, `fs-saved` shows, and `matchupsRepo.list()` is
    unchanged.
- [ ] **Step 2:** Run those test files. Expected: FAIL.
- [ ] **Step 3:** Implement the changes listed under Files. Delete the matchup feature folder and its strings. Fix
  every compile error by removing the dead use, never by restoring the module.
- [ ] **Step 4:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/app src/features/playbook src/features/suggest src/features/freestyle`
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(freestyle): remove the Matchup page; cards and Suggest open Freestyle [D-81]`.

### Task 3: Playbook without matchups; play delete without cascade

**Files:**
- Modify: `src/features/playbook/PlaybookPage.tsx`. Remove the Plays/Matchup tabs and render the play grid only.
  `?tab=matchups` is ignored. Remove the `useMatchupCountByPlay` call and the `matchupCount` prop.
- Delete: `src/features/playbook/MatchupList.tsx` and its test.
- Modify: `src/features/playbook/PlayCard.tsx`. Remove the `matchupCount` prop and the `card-mcount-*` badge.
- Modify: `src/db/repos/cascade.ts`:
  - `deletePlay(playId: ID): Promise<void>` deletes only the play. It throws `ReadOnlyRecordError` when the play is not
    writable.
  - `checkPlayDelete(playId: ID): Promise<{ playWritable: boolean }>`.
  - Remove `PlayDeleteImpact`, `PlayInUseError`, `getPlayDeleteImpact` and the matchup/install helpers only they use.
  - Keep `deleteMatchup` (the hidden Install code may use it later).
- Modify: `src/features/playbook/DeletePlayDialog.tsx`. Use the simple confirm, plus the "notYours" message when not
  writable. Remove the cascade UI and its strings (`inUse`, `installsHeading`, `cascade`, `installItems`,
  `blockedByOthers`).
- Modify: `src/db/hooks.ts`. Remove `useMatchupCountByPlay`, `useMatchups` and `useMatchupBundle` if nothing else uses
  them (`PresentPage` uses `useMatchupBundle`, so that one stays).
- Tests: `src/db/repos/__tests__/cascade*.test.ts`, `DeletePlayDialog.test.tsx`, `PlaybookPage.test.tsx`,
  `PlayCard.test.tsx`.

- [ ] **Step 1: Write the failing tests.**
  - `T-DAT-02 deleting a play used by hidden matchups deletes only the play`. Put play `p1` and matchup `m1` that
    references `p1`. After `deletePlay('p1')`, `playsRepo.get('p1')` is undefined and `matchupsRepo.get('m1')` still
    equals `m1`. An install referencing `m1` is unchanged.
  - `deletePlay on another member's team play throws ReadOnlyRecordError` (port the existing team test).
  - PlaybookPage: there is no `tab-matchups`, and `?tab=matchups` still shows `playbook-grid`.
  - PlayCard: there is no `card-mcount-*`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Delete the cascade tests that assert the removed behaviour.
- [ ] **Step 4:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/db src/features/playbook`
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(playbook): drop matchups from Playbook; deleting a play no longer cascades [FR-DAT-02] [D-81]`.

### Task 4: Hide Install behind `INSTALL_ENABLED`

**Files:**
- Modify: `src/config/features.ts`. Add `export const INSTALL_ENABLED = false;` with a comment pointing to D-81.
- Modify: `src/app/Layout.tsx`. Leave the `install` NAV entry out while `!INSTALL_ENABLED`.
- Modify: `src/app/router.tsx`. While `!INSTALL_ENABLED`, `install`, `install/:id` and `/install/:id/present` render
  `<Navigate to="/" replace />`. The public `/s/...` routes are untouched.
- Tests: `src/app/__tests__/Layout.test.tsx`, `routes.test.tsx`. Install feature tests that render pages directly stay
  as they are, since the code is kept.

- [ ] **Step 1: Write the failing tests.**
  - Layout: `it('has no Install nav entry while Install is hidden (D-81)')`.
  - routes: `/install`, `/install/x` and `/install/x/present` land on the Playbook. A public share route still mounts
    the share viewer.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/app src/features/install src/features/share`
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(app): hide Install for now [D-81]`.

### Task 5: Board sources: domain helpers, store slice, draft

**Files:**
- Create: `src/domain/playContent.ts`, test `src/domain/__tests__/playContent.test.ts`.
- Modify: `src/store/editorStore.ts`, test `src/store/__tests__/editorStore*.test.ts` (whichever file covers
  `loadPair`).
- Modify: `src/features/freestyle/draft.ts`, `useFreestyleDraft.ts`, `FreestyleTopBar.tsx` (`clearBoard`), and their
  tests.
- Create: `src/features/freestyle/sources.ts`, test alongside.

**Interfaces:**
- Produces (domain):
  - `type PlayContent = Pick<Play, 'players' | 'formation' | 'strength' | 'strengthOverridden' | 'progression' | 'readPlan' | 'alignTo'>`
  - `playContent(play: Play): PlayContent`. It is a deep copy, and keys that are undefined are omitted.
  - `boardDiffers(baseline: PlayContent, play: Play): boolean`. It is a structural comparison of `playContent(play)`
    against the baseline.
  - `interface PlaySource { playId: ID; name: string; spaceId: SpaceId; baseline: PlayContent }`
  - `type BoardSources = Partial<Record<Side, PlaySource>>`
- Produces (store), on `EditorState`:
  - `sources: BoardSources`. The default is `{}`. It is part of the zundo `HistorySlice` and of the `equality`.
  - `loadPair(offense, defense, active, sources?: BoardSources)`. The default for `sources` is `{}`.
  - `replaceSide(side: Side, play: Play, source: PlaySource | null): void`. It is one undo step. It replaces `play`
    when `play.side === side`, else `companion`. It sets or clears `sources[side]`, resets `tool` to `'select'`, and
    clears selection and draft. It is a no-op when `readOnly`, or when no board is loaded.
  - `setSources(sources: BoardSources): void`. It is not recorded in history (used after a save).
- Produces (freestyle):
  - `toBoard(saved: Play, now: number, idGen?: () => string): Play`. It applies `stripMeta`, gives a fresh `id`, and
    sets `updatedAt` to `now`.
  - `sourceOf(saved: Stored<Play>): PlaySource`.
  - `Draft` gains `sources?: BoardSources`. `loadDraft` keeps each source only if it has a string `playId`, `name` and
    `spaceId` and its `baseline.players` is an array; a bad source is dropped and the board is kept.
    `flushDraft` writes `sources`.
  - `clearBoard()` also clears the sources.

- [ ] **Step 1: Write the failing tests.**
  - playContent:
    - `boardDiffers is false for the same play with a new id, name, tags, notes, timestamps and meta`;
    - `boardDiffers is true when a player moves, a route changes, or the formation changes`;
    - `playContent omits undefined keys`, so a play without `readPlan` equals a baseline without it.
  - editorStore:
    - `replaceSide replaces the passive side and records one undo step; undo restores the old side and its source`;
    - `replaceSide on the active side keeps it active and resets the tool to select`;
    - `replaceSide is a no-op when read-only`;
    - `setSources is not undoable`;
    - `loadPair clears sources unless given`.
  - draft:
    - `a v1 draft without sources still loads (sources = {})`;
    - `a draft with one malformed source keeps the board and the other source`;
    - `flushDraft round-trips sources`.
  - sources: `toBoard gives a new id, no meta, and the same content`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. `replaceSide` uses one `set({...})` so zundo records one step.
- [ ] **Step 4:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/domain/__tests__/playContent.test.ts src/store src/features/freestyle src/features/editor`
  Expected: PASS. Existing editor undo tests stay green.
- [ ] **Step 5:** Commit `feat(freestyle): track which saved play each side came from [FR-FS-13] [D-81]`.

### Task 6: "Chọn play có sẵn" picker and side labels

**Files:**
- Create: `src/features/freestyle/PlayPickerDialog.tsx`, test `__tests__/PlayPickerDialog.test.tsx`.
- Modify: `src/features/freestyle/FreestyleTopBar.tsx` (button and side labels) and
  `src/features/freestyle/PlayerTray.tsx` (header button).
- Modify: `src/i18n/vi/freestyle.ts` (new `pick` block).

**Interfaces:**
- Consumes: `replaceSide`, `toBoard`, `sourceOf`, `boardDiffers` and `sources` from Task 5. `usePlays()` from
  `@/db/hooks`. `PlayThumbnail`.
- Produces: `PlayPickerDialog({ side, open, onClose }: { side: Side; open: boolean; onClose(): void })`. Picking calls
  `replaceSide(side, toBoard(play, Date.now()), sourceOf(play))` and closes.
- Strings (`t.freestyle.pick`):
  - `button: 'Chọn play có sẵn'`
  - `title: (side) => side === 'offense' ? 'Chọn play tấn công' : 'Chọn play phòng thủ'`
  - `search: 'Tìm theo tên'`
  - `empty: (side) => \`Chưa có play ${side === 'offense' ? 'tấn công' : 'phòng thủ'} 5v5 nào trong không gian này\``
  - `replaceNote: 'Play được chọn sẽ thay toàn bộ cầu thủ của bên này.'`
- Test ids: `fs-pick` (top bar, active side), `fs-pick-tray` (tray header), `fs-pick-dialog`,
  `fs-pick-item-<playId>`, `fs-pick-search`.
- Side label: `${sideLabel} · ${source.name}` when the side has a source, then ` •` when
  `boardDiffers(source.baseline, sidePlay)`.

- [ ] **Step 1: Write the failing tests.**
  - The dialog lists only plays of that side and format `5v5`, newest `updatedAt` first. A 7v7 play and a play of the
    other side are absent.
  - The search filters by name, ignoring case and Vietnamese accents. Use the same normalisation the Playbook name
    filter uses (`filterPlays`).
  - It shows the empty text when there is nothing to list.
  - Picking replaces the board side:
    - the side's players equal the saved play's players;
    - the board play's id differs from the saved id;
    - the dialog closes;
    - Ctrl+Z (`store.undo()`) restores the old players.
  - Side label: after the pick, `fs-side-offense` reads "Tấn công · Smash". After moving a player it ends with "•".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. The dialog uses `@/components/ui` `Dialog`. The top bar button opens it for the active
  side, and the tray button for the tray's side. Both are disabled in trial (full-screen) view, like the other edit
  controls.
- [ ] **Step 4:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/features/freestyle`
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(freestyle): load a saved play into either side [FR-FS-13, FR-FS-17] [D-81]`.

### Task 7: URL entry points `/freestyle?offense=&defense=`

**Files:**
- Modify: `src/features/freestyle/FreestylePage.tsx` and its test. Add strings `t.freestyle.pick.notFound` =
  'Không mở được play từ liên kết (không có, không phải 5v5 hoặc sai bên).'

**Interfaces:**
- Consumes: the URL contract from Task 2, `replaceSide`, `toBoard` and `sourceOf` from Task 5, and `playsRepo.get`.

- [ ] **Step 1: Write the failing tests.**
  - `?offense=o1` after a restored draft: offense becomes `o1`'s content, defense keeps the draft, and one undo brings
    back the draft's offense.
  - `?offense=o1&defense=d1` loads both.
  - `?offense=<a defense play>`, `?offense=<a 7v7 play>` and `?offense=missing` leave the board unchanged and show
    `fs-link-notice`.
  - The params are removed from the URL after reading, so a remount does not load again. Assert the location search is
    empty.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. After the draft restore in the mount effect, read the params once, resolve each id with
  `playsRepo.get`, call `replaceSide` for each valid one, then `setSearchParams({}, { replace: true })`.
- [ ] **Step 4:** Verify. `pnpm vitest run src/features/freestyle`
  Expected: PASS.
- [ ] **Step 5:** Commit `feat(freestyle): open Freestyle with plays from a link [FR-FS-13] [D-81]`.

### Task 8: Save dialog: overwrite or create new

**Files:**
- Create: `src/features/freestyle/savePlan.ts` (pure), test `__tests__/savePlan.test.ts`.
- Create: `src/features/freestyle/SaveDialog.tsx`, test `__tests__/SaveDialog.test.tsx`.
- Delete: `src/features/freestyle/SaveButton.tsx` and its test. Move `freestyleName` to `savePlan.ts`.
- Modify: `FreestyleTopBar.tsx` (a "Lưu" button opens the dialog) and `src/i18n/vi/freestyle.ts`.

**Interfaces:**
- Consumes: `sources`, `setSources`, `boardDiffers`, `playContent` and `sourceOf` (Task 5), `suggestPlayNames`
  (`@/domain/playName`), `playsRepo`, `getActiveSpaceId`, `readWriteContext` and `canWriteWith` (`@/db/permissions`).
- Produces in `savePlan.ts`:
  - `type RowMode = 'edited' | 'unchanged' | 'fresh'`
  - `type OverwriteBlock = 'otherSpace' | 'deleted' | 'notWritable' | null`
  - `interface SaveRow { side: Side; mode: RowMode; source?: PlaySource; block: OverwriteBlock; defaultName: string }`
  - `planSave(board: { offense: Play | null; defense: Play | null }, sources: BoardSources, ctx: { activeSpaceId: SpaceId; original(side: Side): Play | undefined; canWrite(play: Play): boolean }, now: number, takenNames: string[]): SaveRow[]`.
    It returns one row per side that has players. `block` is computed in the order otherSpace, deleted, notWritable.
    `defaultName` for offense is `suggestPlayNames(play, takenNames)[0]`, else `${freestyleName(now)} · Tấn công`; for
    defense it is `${freestyleName(now)} · Phòng thủ`.
  - `overwritten(original: Play, board: Play, now: number): Play` = `{ ...original, ...playContent(board), updatedAt: now }`.
  - `freshPlay(board: Play, name: string, now: number, idGen?: () => string): Play`. It gets a new id, no meta, and the
    `freestyle` tag added once.
- Dialog choices per row:
  - `edited`: radios `overwrite` and `new` (default `new`), with overwrite disabled with its reason when `block` is set;
  - `unchanged`: "Không thay đổi", plus a checkbox "Vẫn tạo bản sao";
  - `fresh`: `new`.
  - Every `new` has a name input prefilled with `defaultName`. An empty name falls back to `defaultName`.
- Strings (`t.freestyle.saveDialog`):
  - `title: 'Lưu play'`
  - `overwrite: (name) => \`Ghi đè play gốc "${name}"\``
  - `asNew: 'Tạo play mới'`
  - `unchanged: 'Không thay đổi'`
  - `copyAnyway: 'Vẫn tạo bản sao'`
  - `name: 'Tên play'`
  - `blocked: { otherSpace: 'Play gốc ở không gian khác', deleted: 'Play gốc đã bị xóa', notWritable: 'Play của thành viên khác' }`
  - `confirm: 'Lưu'`
  - `cancel: 'Hủy'`
  - Top bar button `save: 'Lưu'` with title `'Lưu play vào Playbook'`. It is disabled when both sides are empty.
- After saving: `setSources` points each written side at the written play (`sourceOf(saved)`), and a skipped
  unchanged side keeps its source. The dialog closes, `fs-saved` shows "Đã lưu", and the route stays `/freestyle`.
- Test ids: `fs-save`, `fs-save-dialog`, `fs-save-row-<side>`, `fs-save-overwrite-<side>`, `fs-save-new-<side>`,
  `fs-save-name-<side>`, `fs-save-copy-<side>`, `fs-save-confirm`.

- [ ] **Step 1: Write the failing tests (`savePlan`).**
  - A side with players and no source gives `mode: 'fresh'`. An empty side gives no row.
  - A side whose source matches the board gives `unchanged`. Moving a player gives `edited`.
  - `block` is `'otherSpace'` when `source.spaceId !== activeSpaceId`, even if the play exists elsewhere. It is
    `'deleted'` when `original(side)` is undefined, and `'notWritable'` when `canWrite` is false.
  - `defaultName` for the offense of a Smash-shaped board is `'2x1 Smash'`. With no routes it is
    `'Freestyle dd/MM HH:mm · Tấn công'`. Use a fixed `now`, and build the expected value with `freestyleName(now)`.
  - `overwritten` keeps the original's `id`, `name`, `tags`, `notes` and `createdAt`, and takes `players` and
    `formation` from the board.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `savePlan.ts`.
- [ ] **Step 4: Write the failing tests (`SaveDialog`).**
  - Default "Tạo play mới": saving creates a new play with the typed name, and the original is unchanged.
  - Choosing overwrite: the original keeps its id and name and gets the board's players. No new play is created.
  - The source plays are put in a team space owned by someone else. The overwrite radio is disabled and shows "Play
    của thành viên khác".
  - After a save, reopening the dialog shows the side as `unchanged`, and an edit then offers overwrite of the play
    just written.
  - Both sides empty: `fs-save` is disabled.
- [ ] **Step 5:** Run. Expected: FAIL. Then implement `SaveDialog.tsx`, wire it in `FreestyleTopBar` and delete
  `SaveButton`.
- [ ] **Step 6:** Verify. `pnpm typecheck && pnpm lint && pnpm vitest run src/features/freestyle`
  Expected: PASS.
- [ ] **Step 7:** Commit `feat(freestyle): save each side as a new play or over the original [FR-FS-10] [D-81]`.

### Task 9: E2E specs

**Files:**
- Modify or delete under `e2e/`:
  - `03-matchup-playback`, `08-run-many` and `10-random-defense` test removed features. Delete them.
  - `06-install-present` tests a hidden feature. Mark it `test.describe.skip` with the comment
    `// Install hidden (D-81)`.
  - `04-flip`, `05-player-level`, `11-roster-lineup`, `15-qb-mode`, `17-simple-mode`, `19-bangkok`, `24-share` and
    any other spec that opens `/matchup` or clicks `card-matchup-*` / `tab-matchups`:
    - keep the parts that test features which still exist (editor flip, QB mode and Bangkok in Freestyle, the share
      viewer), rewritten to go through Freestyle;
    - delete the steps that only test the Matchup page.
- Create: `e2e/25-freestyle-load-save.spec.ts`. On a seeded DB:
  1. Open Playbook and click Smash's "Thử trong Freestyle". The offense shows Smash.
  2. Pick "Cover 2" with `fs-pick` on the defense side, then run "Chạy thử".
  3. Edit a player and save with overwrite.
  4. Reopen Smash in the editor and see the moved player.
  5. Back in Freestyle, save the defense as new and see it in the Playbook.

- [ ] **Step 1:** Run `git grep -nE "matchup|tab-matchups|card-matchup|/install" e2e` and classify every hit using the
  rules above.
- [ ] **Step 2:** Write `25-freestyle-load-save.spec.ts` and run it. Expected: FAIL before Tasks 2–8, and PASS on the
  current tree.
- [ ] **Step 3:** Apply the deletions, skips and rewrites.
- [ ] **Step 4:** Verify. `pnpm build && pnpm test:e2e --project=chromium`
  Expected: PASS with no spec reaching `/matchup`.
- [ ] **Step 5:** Commit `test(e2e): Freestyle load/save; drop Matchup specs, skip Install [D-81]`.

### Task 10: SRS, decisions, status; full check

**Files:**
- `docs/plan/DECISIONS.md`: add D-81 "Freestyle replaces Matchup; Install hidden". It covers the context (user request
  2026-12-19), the decisions (spec §2 and §8 in short), and the fact that the data is kept.
- `docs/SRS.md`:
  - FR-MU-01..12 and FR-RD-01..04: add "Đã bỏ (D-81)" to each row, and keep the rows for history;
  - FR-INS-*: add "Tạm ẩn (D-81)";
  - FR-FS-10: rewrite to the new save, overwrite or new;
  - FR-FS-13: now P0 and done, "chọn play có sẵn cho từng bên";
  - FR-FS-17 (new): "chọn play thay toàn bộ cầu thủ của bên đó, hoàn tác được";
  - FR-PB-03: drop the matchup count;
  - FR-DAT-02: deleting a play no longer cascades (D-81);
  - §12.1 routes: `/matchup/*` → `/freestyle`, `/install*` hidden.
- `docs/plan/STATUS.md`: one line for D-81.
- `CLAUDE.md` layout block: replace `matchup/ install/` with `sim/` and note "install/ (hidden, D-81)".

- [ ] **Step 1:** Make the doc edits.
- [ ] **Step 2:** Verify. `pnpm typecheck && pnpm lint && pnpm test && pnpm build`
  Expected: all green, apart from T-SRV-05, which is known to be flaky under load. If it fails, re-run it alone.
- [ ] **Step 3:** Commit `docs: D-81 Freestyle replaces Matchup, Install hidden [FR-FS-10, FR-FS-13, FR-FS-17]`.
