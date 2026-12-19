# Status

Live tracker. Status: todo / in progress / review / done.

| Task | Title | Status | Commit |
| --- | --- | --- | --- |
| C0 | Contracts phase 0 | done | 60a4c7c |
| T0.1 | Implement geometry and field helpers | done | 90c78ab |
| T0.2 | Implement route tree templates | done | a2faf9b |
| T0.3 | Implement presets, defaults and resolveStats | done | 9db9991 |
| T0.4 | Build viewport math and FieldSvg | done | e8cd265 |
| T0.5 | Implement repositories, migrations, cascade | done | 7da0114 |
| T0.6 | Seed default settings and sample plays | done | f8fcff1 |
| T0.7 | Build app shell, theme, error boundary, autosave hook | done | 7e52444 |
| C1 | Contracts phase 1 | done | cc5c57b |
| T1.1 | Implement flipPlay | done | 65a687c |
| T1.2 | Implement strength, numbering, ReceiverRef binding | done | e444a72 |
| T1.3 | Implement movement model, route follower, offense preview | done | db4023a |
| T1.4 | Implement formations and play validation | done | 3dca0bd |
| T1.5 | Implement editor ops and store with undo | done | 7252e5e |
| T1.6 | Build Timeline and playback hook | done | 58418fc |
| T1.7 | Build PlayerToken and RoutePath | done | 94b2b22 |
| T1.8 | Build editor canvas and select/place/route tools | done | 4a760c4 |
| T1.9 | Build editor page, new-play dialog, metadata, warnings | done | f03771b |
| T1.10 | Build offense panel and Chạy thử | done | f2058aa |
| C2 | Contracts phase 2 | done | 8b6bf13 |
| T2.1 | Implement zone presets, defense ops, auto-align | done | 85ec88f |
| T2.2 | Build ghost offense layer and man tool | done | f466093 |
| T2.3 | Build zone/rush tools and assignment rendering | done | 2c182aa |
| T2.4 | Build defense panel | done | aa3ff43 |
| C3 | Contracts phase 3 | done | 14ffecf |
| T3.1 | Implement RNG, ball flight, catch resolution | done | 1fb086a |
| T3.2 | Implement world history and perception | done | 7d1c6a6 |
| T3.3 | Implement matchup prep: flips, binding, stats noise | done | 3c30c21 |
| T3.4 | Implement receiver and rusher agents | done | f568818 |
| T3.5 | Implement man and zone defenders | done | 7f9bc44 |
| T3.6 | Implement QB agent | done | 641a248 |
| T3.7 | Implement simulate loop and metrics | done | b6cb683 |
| T3.8 | Implement tuning benchmark runner | done | 7720d69 |
| T3.9 | Build matchup sim hook and store | done | 1f8d3ea |
| T3.10 | Build matchup page, create dialog, controls | done | 40b9f4b |
| T3.11 | Build matchup field, overlays, player panel | done | 2a379e0 |
| T3.12 | Build result panel | done | 1a50157 |
| C4 | Contracts phase 4 | todo | |
| T4.1 | Build thumbnails and playbook grid with filters | done | ddf1f9d |
| T4.2 | Build play actions, delete cascade dialog, matchup list | done | 5a77b4b |
| T4.3 | Build install list and detail | done | 7e6d73e |
| T4.4 | Build present mode | done | a7bed4b |
| T4.5 | Implement JSON export/import and data settings | done | b5c6391 |
| T4.6 | Write E2E scenarios 1–7 | done | fe44891 |
| C5 | Contracts phase 5 | todo | |
| T5.1 | Implement anticipation: route prior, tells, QB eyes, oracle | done | 213ae0c |
| T5.2 | Implement pattern-match rules | done | a70b882 |
| T5.3 | Implement option routes, motion, route delay in engine | done | ae851a5 |
| T5.4 | Integrate rules into sim; add simulateMany and Worker | done | 9d8f6ea |
| T5.5 | Build advanced matchup UI | done | d6dde11 |
| T5.6 | Build motion, option route, route delay editing | done | 9299c20 |
| T5.7 | Build match-rule form | done | 551e9af |
| T5.8 | Build tuning screen and benchmark UI | done | 8d78e53 |
| C6 | Contracts phase 6 | done | af57972 |
| T6.1 | Implement suggest scoring and cache | done | 06820dd |
| T6.2 | Build roster and lineup screens | done | 7182477 |
| T6.3 | Build backup banner, selective export, PNG/PDF export | done | fc0f9ad |
| T6.4 | Build suggest page | done | 2fe24c9 |
| T6.5 | Build random defense mode | done | 1d2d98b |
| T6.6 | Build lineup picker and advanced stat sliders | done | 51bde41 |
| T6.7 | Extend E2E and perf checks | done | 01ee99e |

## Phase gates

| Phase | Verifier | Report | Tag |
| --- | --- | --- | --- |
| 0 | PASS | phase-0-report.md | phase-0 |
| 1 | PASS | phase-1-report.md | phase-1 |
| 2 | PASS | phase-2-report.md | phase-2 |
| 3 | PASS | phase-3-report.md | phase-3 |
| 4 + MVP | PASS | phase-4-report.md | phase-4 |
| 5 | PASS | phase-5-report.md | phase-5 |
| 6 + final | PASS | phase-6-report.md | phase-6 |
| 6b (QB reads) | PASS (unit + E2E) | phase-6b-report.md | phase-6b |
| 6c (QB tự ném, D-23) | PASS (1352 unit, 38/38 E2E) | DECISIONS.md D-23 | phase-6c |
| 6d (aim fix D-24, zoom clamp + mini-map) | PASS (1364 unit, 38/38 E2E) | DECISIONS.md D-24 | phase-6d |
| 6f (Simple mode + QB throw controls, D-26) | PASS (1418 unit, 48 E2E) | SIMPLIFY.md, DECISIONS.md D-26 | phase-6f |
| 6g (Freestyle mode, D-27) | PASS (1475 unit, 65 E2E, 7 skipped by guards) | docs/superpowers/specs/2026-10-31-freestyle-mode-design.md, DECISIONS.md D-27 | phase-6g |
| 6e (responsive, D-25) | PASS (1379 unit, 44 E2E incl. iPhone + iPad overflow checks) | DECISIONS.md D-25 | phase-6e |

## 2026-11-08 Bunch Killer (Bangkok)
- D-40 area-match coverage (engine `areaMatch.ts`, `agents/areaMatchDefender.ts`, editor role select + lane lines),
  D-41 touchdown result, D-42 seed v2 (Bunch Tight, Bangkok Rush / No Rush Spy, install "Red Zone – Bunch Killer
  (Bangkok)"). Tests: T-AM-01..06 (`areaMatch*.test.ts`), T-TD-01, seed v2, E2E 19.
- Plan: `docs/superpowers/plans/2026-11-08-bangkok-bunch-killer.md`.

## 2026-11-09 Bunch Killer as custom rules (D-48)
- Rules gain "Bất kỳ / Người thứ 1/2", "vào khu vực của" (tôi / đồng đội) and "Man người đó"; the "Mẫu" select fills
  in the Bunch Killer corner / inside rule. Engine: `areaCoordinator.ts` + lane mode in `ruleDefender`
  (`laneDefender.ts`). Old `areaMatch` mode removed; data converted (`areaMatchToRules`, Dexie v3, schemaVersion 2,
  Freestyle draft). Plan: `docs/superpowers/plans/2026-11-09-area-rules.md`.

## 2026-11-09 Zone is the defender's area (D-51)
- A lane member with a zone uses its outline as his area; dashed lines only bound zone-less lanes. New live
  `'lane'` zone for the Inside template. schemaVersion 3, Dexie v4 converts frozen lane rectangles. 1662 unit tests.

## 2026-11-09 Backpedal at the snap (D-52)
- New `snap` event and `backpedal` reaction; "Lùi khi bóng snap" checkbox puts [snap → Lùi 3 yd] on top of the
  rules (templates keep it). Engine backpedals straight back at 0.8 × speed, still reading rules, then holds the
  new depth. One control "☑ Lùi khi bóng snap [3] yard"; the rule has no card of its own. 1679 unit tests.

## 2026-11-09 Pick whoever is left (D-53)
- New `unclaimed` rule event ("chưa ai nhận", sâu ≥ 5): free LB/S take leftover receivers nearest first, after
  the area rules. Inside template has it as a second rule; old one-rule insides show as "Luật tự đặt". Template
  rule ids made distinct per slot. 1689 unit tests.

## 2026-11-11 "Đọc 2 người" for LB/S (D-54)
- New `pairRead` rule event and template: người 1 / người 2 / corner bên cạnh; five reads in the area
  coordinator (out first ×2, người 1 cuts in, both deep → deeper + corner shallower, both short → press nearer).

## 2026-11-14 Simpler Bunch Killer (D-55)
- "Đọc 2 người" keeps two reads: out first → corner on him, LB/S on the other (both out → corner shorter, LB/S
  deeper); both past 5 yd → LB/S deeper, corner shorter. Otherwise zone, then leftover (D-53). Pair reads run before
  the area rules. Seed v4 moves both Bangkok plays' LB/S to it.

## 2026-12-04 Wristband print (D-56, FR-IO-09)
- `/wristband`: pick offense plays, order = call numbers, A1–A6 layout, live preview, PDF export (raster pages).
- Final review fixes: cols/rows can be retyped, room for the option M / Z labels, controls locked while exporting.
- e2e `20-wristband` passes on chromium and webkit; the exported PDFs render in colour in both. Full e2e: 79 passed,
  11 skipped (the existing per-browser / per-viewport skips), 0 failed.

## 2026-12-11 Teams & sync (D-71, Phase 14)
- T14.1 done: backend dependencies (drizzle, Neon driver, Better Auth, PWA plugin, PGlite), `server/` lint boundary,
  `.env.example`, SRS §16, D-71. `build` does not yet run the server bundle step (added in T14.5).
- Phase 14 progress: phase 1 done. T14.1–T14.2 (contract), BE track T14.3–T14.5 (Postgres schema, HTTP app,
  sign-in, `/api/me`, Vercel function), FE track T14.6–T14.10 (spaces + outbox in Dexie v5, settings split, PWA
  shell, copy domain, import into the active space, D-72) merged in T14.I1. T14.I1 also serves `/api/*` from
  `vite dev` / `vite preview` (`server/dev/vitePlugin.ts`), adds e2e `20-offline-shell` and `21-api-wiring`, and
  a route-registry check (every `API` key has a handler; later routes answer 501 until they land). Next: phase 2
  (sync).
- Phase 2 (sync) done. BE track T14.11–T14.12 (push with version checks, pull with per-space cursors) and FE track
  T14.13–T14.16 (API client and session, sync engine with "(xung đột)" copies, triggers and status indicator,
  first sign-in migration and sign-out) merged in T14.I2. T14.I2 adds e2e `22-sync` (two browser contexts of one
  test account against the local API: first sign-in moves the samples into "Của tôi", the second device drops its
  own, rename shows after focus, offline edit waits as "Offline · 1 thay đổi chờ", concurrent offline edits end
  as one "(xung đột)" copy with no edit lost) and `src/sync/__tests__/realServer.test.ts` (engine against the
  in-process server: push/pull round-trip is deep-equal, lost-response dedupe, settings validation, per-space
  cursors). No product fix was needed. Sync rules as built: D-73. Tests: unit 2038 passed (194 files); e2e 83
  passed, 11 skipped, 2 failed (the known `05-player-level` "weak CB1" failure, chromium and webkit, failing since
  2026-12-04, unrelated).
- T14.I2 fix round 1:
  - An outdated app (426) shows the status "Cần tải lại" and the "Có bản mới, tải lại để đồng bộ" toast, and
    keeps its outbox.
  - 409 `server-outdated` shows "Lỗi đồng bộ (máy chủ cũ)".
  - The service worker claims the first page (`clientsClaim`), so a fresh device opens the editor offline.
  - SRS FR-SYNC-04 reworded (version check, "(xung đột)" copy) and D-73 amended. e2e `20-offline-shell` gains
    the fresh-device editor check, and `22-sync` gains the outdated-app check; the 22-sync editor warm-up was
    removed.
  - Tests: unit 2044 passed (194 files); e2e 87 passed, 11 skipped, 2 failed (only the known `05-player-level`).
  - Next: phase 3 (teams).
- Phase 3 (teams) done. BE track T14.17–T14.19 (teams, members, invite links, team write rights in push) and FE
  track T14.20–T14.22 (space switcher, team and join pages, read-only records, "Đưa vào đội" / "Nhân bản về của
  tôi") merged in T14.I3. T14.I3 adds e2e `23-teams` (an owner and a member, two browser contexts of two test users
  against the local API: create a team and an invite link, join through `/join/<token>`, the owner's play shows
  read-only with the banner, the member's direct push of it is refused as `forbidden` with `current`, copy out, edit
  and copy back in as a new play, then removal drops the team with a notice and keeps a pending edit as "(bản của
  tôi)") and `src/sync/__tests__/realServerTeams.test.ts` (API client and engine against the in-process server:
  every team route's shape and status code, and removal with a pending edit). No product fix was needed. Team
  rules as built: D-74. Tests: unit 2182 passed (210 files); e2e 89 passed, 11 skipped, 2 failed (only the known
  `05-player-level`, chromium and webkit). Spec 05 has failed since 2026-12-04, independently of the teams and sync
  work.
  - T14.I3 fix round 1: FR-TEAM tags in code comments now match SRS §16 (see D-74 "Requirement tags"); D-74 gains
    the removal-notice and T-SRV-05 timeout notes and an exact auto-save statement.
  - Next: phase 4 (share links).
- Phase 4 (share links) done. BE track T14.23 (create, list, revoke, public view through the allow-list
  `toPublicShare`) and FE track T14.24–T14.25 ("Chia sẻ link" dialog, my-links lists, public viewer at `/s/<id>`)
  merged before T14.I4. T14.I4 adds e2e `24-share`: a member shares an install whose matchup uses a lineup of
  athletes with distinctive names; a fresh browser context (no cookies, no storage) opens the link: the slide
  plays, no sign-in prompt or app chrome, no `flagbook` IndexedDB, no service worker registration, and neither the
  page HTML nor the `/api/shares/<id>` body holds an athlete name, the lineup name or id, `overrides` or `stats`;
  the owner revokes and the reload shows "Link không còn hiệu lực"; `/s/` and `/s/a/b` show the same; the owner
  shares two plays in Simple mode (D-26 amendment, no "Xuất JSON") and revokes from Settings. One product fix: the
  plays viewer printed "<n> play" twice under the default title. `vercel.json` sends `X-Robots-Tag: noindex` on
  `/s/(.*)` (T-SRV-22). Share rules as built: D-75. Tests: unit 2260 passed (218 files); e2e 91 passed, 11
  skipped, 2 failed (only the known `05-player-level` "weak CB1", chromium and webkit, failing since 2026-12-04).
  - Fixed in T14.F: the API function bundle no longer imports PGlite. `createPgliteDb` lives in
    `server/db/pglite.ts` (tests and the local dev API only), `server/http/vercel.ts` is Neon-only, and
    `scripts/build-server.mjs` fails the build if anything resolves `@electric-sql/pglite` or `drizzle-orm/pglite`
    (T-SRV-23 checks the bundle text).
- T14.F final-review fixes: PGlite out of the function bundle; a DB error in the session lookup is a 500, not a
  sign-out; 90-day rolling sessions; re-sign-in leaves `local` and offers the merge again after a 401; push in
  reference order (stuck `missing-ref`); a record the DB refuses is rejected alone as `invalid`; an offline-start
  session refreshes on `online` and after a good sync; `engines.node >= 22`. Rules in D-73.
- 2026-12-19 D-81: Freestyle replaces Matchup (load saved plays per side, save as new or overwrite); Matchup page and Random defense removed, Install hidden; data kept. FR-FS-10, FR-FS-13, FR-FS-17.

| Requirement | Status | Covering tests |
| --- | --- | --- |
| FR-ACC-01..03 | done | `session.test.ts`, `AccountMenu.test.tsx`, `firstSignIn.test.ts`, `app.test.ts`, E2E 21, 22 |
| FR-TEAM-01..06 | done | `teams.test.ts`, `invites.test.ts`, `pushTeam.test.ts`, `SpaceSwitcher.test.tsx`, `team.test.tsx`, `copy.test.tsx`, `teamReadOnly.test.tsx`, `realServerTeams.test.ts`, E2E 23 |
| FR-SYNC-01..08 | done | `push.test.ts`, `pull.test.ts`, `versionOrder.test.ts`, `engine.test.ts`, `scheduler.test.ts`, `spaces.test.ts`, `importSpaces.test.ts`, `realServer.test.ts`, E2E 22 |
| FR-SHR-01..04 | done | `shares.test.ts`, `publicShare.test.ts`, `shareDialog.test.tsx`, `sharePage.test.tsx`, `publicBundle.test.ts`, `fakeApiShares.test.ts`, `vercel.test.ts`, E2E 24 |
| NFR-OFF-01 | done | `pwa.test.ts`, `pwaFlow.test.ts`, E2E 20 |

### Checklist deploy (Phase 14, người dùng tự chạy, agent không chạy)

Làm một lần trước khi bật sign-in, đội, sync và share link trên bản deploy. `<domain>` là domain production của
app trên Vercel. Không bao giờ dán giá trị secret vào repo hay vào chat.

1. **Database Neon.** Vercel dashboard → project Flagbook → **Storage** → **Marketplace** → **Neon** → Create, rồi
   **Connect** vào project **chỉ cho Production**. Vercel tự thêm `DATABASE_URL` (dùng connection string pooled).
   Ghi lại region của Neon (ví dụ Singapore `aws-ap-southeast-1`).
2. **Google OAuth client.** Google Cloud Console → APIs & Services → **OAuth consent screen** (External, điền tên
   app và email), rồi **Credentials** → Create credentials → **OAuth client ID** → loại **Web application**.
   - Authorized JavaScript origins: `https://<domain>`
   - Authorized redirect URIs: `https://<domain>/api/auth/callback/google`
   - Lưu lại Client ID và Client secret.
   - **OAuth consent screen → Publishing status → "Publish app"** (scope cơ bản email/profile không cần Google
     verify). Nếu để "Testing", phải thêm Gmail của **từng** thành viên vào **Test users**; người không có trong
     danh sách không đăng nhập được.
3. **Region và Node của function.** Vercel → Settings → **Functions** → Function Region: chọn region gần Neon
   nhất (Neon Singapore → `sin1`). Lý do: mỗi change trong một push là một transaction với vài round trip tới
   database; function ở `iad1` với Neon ở Singapore cộng khoảng 200 ms mỗi round trip, một batch lớn có thể vượt
   timeout 30 s của client. Settings → General → **Node.js Version**: 22.x (`package.json` có `engines.node >=22`;
   Neon pool cần `WebSocket` global của Node 22).
4. **Env vars trong Vercel** (Settings → Environment Variables, **chỉ cho Production**). Code đọc đúng các tên
   này (`server/env.ts`):
   - `DATABASE_URL` (đã có từ bước 1)
   - `BETTER_AUTH_SECRET`: chuỗi ngẫu nhiên, ví dụ tạo bằng `openssl rand -base64 32`
   - `BETTER_AUTH_URL`: `https://<domain>`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: từ bước 2
   - Không set `FLAGBOOK_TEST_AUTH` hay `FLAGBOOK_PGLITE` trên Vercel (chỉ dùng cho test local; test sign-in tự tắt
     khi `NODE_ENV=production` hoặc `VERCEL_ENV` là `production` / `preview`). `NODE_ENV` và `VERCEL_ENV` do Vercel
     tự đặt.
   - **Preview deployments:** để `DATABASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` và hai biến Google chỉ ở
     Production. Như vậy Preview không có sign-in, sync, đội hay share link (`/api/*` trả 500, app vẫn chạy ở
     `local`), nhưng cũng không bao giờ ghi vào database production. Nếu lỡ bật cho Preview: sign-in vẫn hỏng
     (redirect URI chỉ có `<domain>`) và Preview dùng chung database production.
5. **Migration vào Neon** tự chạy khi deploy production (D-78): `vercel.json` build bằng `scripts/vercel-build.mjs`,
   chạy `pnpm db:migrate` sau `pnpm build` khi `VERCEL_ENV=production`. Log build có dòng `migrations applied`; migrate
   lỗi thì deploy lỗi và bản cũ vẫn chạy. Preview không bao giờ migrate. Muốn chạy tay từ máy:
   `DATABASE_URL='<connection string của Neon>' pnpm db:migrate`. Kết quả mong đợi: `migrations applied`. Lệnh này
   chạy mọi file trong `server/db/migrations/` chưa chạy: `0000_big_multiple_man` (bảng của Better Auth, `spaces`,
   `memberships`, `invites`, `records`, `shares`), `0001_record_version_seq`, `0002_record_version_counter`. Kiểm
   tra trong Neon SQL editor: `select count(*) from shares;` trả 0 (bảng có rồi).
6. **Push master** (`git push origin master`); đợi Vercel deploy xong.
7. **Kiểm tra API:** mở `https://<domain>/api/me` → `401` với `{"error":"unauthorized"}` (API và database đã nối).
   Mở `https://<domain>/s/abc` → trang "Link không còn hiệu lực"; response headers có `X-Robots-Tag: noindex`.
   - Nếu `/api/me` trả **500** thay vì 401: xem Vercel → Deployments → Functions → Logs. Lỗi
     `Cannot find module './_bundle/app.mjs'` nghĩa là file tracing bỏ sót bundle; thêm vào `vercel.json`:
     `"functions": { "api/index.ts": { "includeFiles": "api/_bundle/**" } }` rồi deploy lại. Lỗi khác (ví dụ
     `DATABASE_URL is not set`): kiểm tra lại bước 1 và 4.
8. **Thử trên production** (hai tài khoản Google A và B). Đây là lần **đầu tiên** app chạy với Neon thật (mọi test
   trước đó chạy trên PGlite): coi bước này là cổng chặn. Chỉ báo cho đội dùng khi cả 6 bước dưới đều đúng:
   1. A: mở `https://<domain>`, "Đăng nhập" bằng Google. Play mẫu chuyển vào "Của tôi"; trạng thái "Đã đồng bộ".
   2. A: switcher → "+ Tạo đội", đặt tên. Trang đội → "Tạo link mời", sao chép link.
   3. B (trình duyệt hoặc profile khác): mở link mời, đăng nhập Google, "Tham gia". Trang đội của A thấy B (tải lại
      trang).
   4. A hoặc B: Playbook → "Chọn" → tích một play → "Chia sẻ link" → "Tạo link" → sao chép.
   5. Mở link trong cửa sổ ẩn danh (private window): thấy play, không có nút đăng nhập, không hỏi gì.
   6. Người tạo: Cài đặt → "Link chia sẻ của tôi" → "Thu hồi" → "Thu hồi link". Tải lại cửa sổ ẩn danh: "Link không
      còn hiệu lực".

## Open questions / blockers

None.

## Final summary (2026-10-26)

Phases 0–6 complete; every phase gate passed and is tagged (`phase-0` … `phase-6`). MVP gate (§14.5)
passed at the end of phase 4. Phase 7 (P2) is out of scope.

### FR status
| FR | Pri | Status | Covering test |
| --- | --- | --- | --- |
| FR-FLD-01 | P0 | done | `FieldSvg.test.tsx` |
| FR-FLD-02 | P0 | done | `viewport.test.ts` (T-DOM-07) |
| FR-FLD-03 | P0 | done | `FieldStage.test.tsx` |
| FR-FLD-04 | P0 | done | `viewport.test.ts` |
| FR-DAT-01 | P0 | done | `migrations.test.ts` |
| FR-DAT-02 | P0 | done | `cascade.test.ts`, `DeletePlayDialog.test.tsx` |
| FR-DAT-03 | P0 | done | `bundle.test.ts`, `MatchupPage.test.tsx` |
| FR-DAT-04 | P0 | done | `useAutoSave.test.tsx`, `repos.test.ts` |
| FR-DAT-05 | P0 | done | `seed.test.ts` |
| FR-ED-01 | P0 | done | `NewPlayDialog.test.tsx` |
| FR-ED-02 | P0 | done | `tools.test.ts`, `EditorCanvas.test.tsx` |
| FR-ED-03 | P0 | done | `snap.test.ts` |
| FR-ED-04 | P0 | done | `editorStore.test.ts` |
| FR-ED-05 | P0 | done | `MetaPanel.test.tsx` |
| FR-ED-06 | P0 | done | `EditorPage.test.tsx` |
| FR-ED-07 | P0 | done | `validate.test.ts`, `WarningsPanel.test.tsx` |
| FR-ED-08 | P1 | partial | multi-select (Shift), delete, Ctrl+D duplicate — `tools.test.ts`, `useEditorShortcuts.test.tsx`; no clipboard copy/paste |
| FR-ED-09 | P1 | done | `EditorPage.test.tsx`, `export.test.ts` |
| FR-OFF-01..06 | P0 | done | `tools.test.ts`, `ops.test.ts`, `routeTree.test.ts`, `OffensePanel.test.tsx`, `numbering.test.ts`, `preview.test.ts` |
| FR-OFF-07 | P1 | done | `motionOption.test.tsx`, `optionMotion.test.ts`, E2E 14 |
| FR-OFF-08 | P1 | done | `motionOption.test.tsx`, `optionMotion.test.ts` (T-ENG-04) |
| FR-OFF-09 | P1 | done | `motionOption.test.tsx`, `optionMotion.test.ts` |
| FR-DEF-01..06 | P0 | done | `GhostLayer/manTool/zoneRushTools/align/DefensePanel` tests, E2E 02 |
| FR-DEF-07 | P1 | done | `MatchRulesForm.test.tsx`, `ruleOps.test.ts` |
| FR-DEF-08 | P2 | not done | — |
| FR-FLP-01..04 | P0 | done | `flip.test.ts`, `matchupFlip.test.ts`, E2E 04 |
| FR-FLP-05 | P2 | not done | — |
| FR-ATH-01/02 | P0 | done | `PlayerPanel.test.tsx`, `MatchupField.test.tsx`, E2E 05 |
| FR-ATH-03..06 | P1 | done | `PlayerPanel.test.tsx`, `roster.test.tsx`, `ControlsPanel.test.tsx`, E2E 11 |
| FR-ATH-07 | P2 | not done | — |
| FR-ENG-01..07 | P0 | done | `simulate.test.ts` (T-ENG-01/02/05/06/08/10), agent/world/perception/metrics tests, `perf.test.ts` |
| FR-ENG-08 | P1 | done | `anticipation(-sim).test.ts` (T-ENG-03/07) |
| FR-ENG-09 | P1 | done | `rulesSim.test.ts` (T-ENG-09), `optionMotion.test.ts` |
| FR-ENG-10 | P1 | done | `outcome.test.ts` (100k ±1 pp), `ball.test.ts` |
| FR-ENG-11 | P1 | done | `aggregate.test.ts`, `simClient.test.ts`, E2E 08/13 |
| FR-ENG-12 | P2 | not done | — |
| FR-MU-01..09 | P0 | done | Matchup tests, E2E 03–05 |
| FR-MU-10..14 | P1 | done | `ControlsPanel`, `advancedOverlays`, `RunManyPanel`, `MatchupPage` tests |
| FR-PB-01..04 | P0 | done | `PlaybookPage/PlayCard/filterPlays/MatchupList` tests |
| FR-PB-05/06 | P1 | done | `PlayCard.test.tsx`, `PlaybookPage.test.tsx` |
| FR-IN-01..04 | P0 | done | `install.test.tsx`, `PresentPage.test.tsx`, E2E 06 |
| FR-IN-05/06 | P1 | done | `PresentPage.test.tsx`, `export.test.ts` |
| FR-SG-01..04, 06 | P1 | done | `suggest.test.ts`, `SuggestPage.test.tsx`, E2E 09 |
| FR-SG-05 | P2 | not done | — |
| FR-RD-01..03 | P1 | done | `RandomDefense.test.tsx`, E2E 10 |
| FR-RD-04 | P2 | done (simple session counter) | `RandomDefense.test.tsx` |
| FR-IO-01..04 | P0 | done | `io.test.ts`, `bootstrap.test.ts`, E2E 07 |
| FR-IO-05..07 | P1 | done | `BackupBanner.test.tsx`, `export.test.ts` |
| FR-IO-08 | P2 | not done | — |
| FR-TUN-01..03 | P1 | done | `tuning/presets/field/benchmark` tests, E2E 12 |
| FR-TUN-04 | P2 | not done | — |

NFRs: PERF-01..04 measured and met (E2E 13 + unit perf); REL-01..04, UX-01..04, OFF-01 (offline after
load; PWA install not done — P1), PRV-01, CODE-01/02, ARC-01..05 verified.

### Deviations from the SRS
See `DECISIONS.md` (D-01 … D-21). Notable: `inaccuracyK` tuned 0.05 → 0.34 (D-20); outcome logic
(FR-ENG-10) shipped in phase 3 (D-11); push-apart between teammates only (D-10); `Play.strengthOverridden`
added (D-17); i18n split into namespaces behind `src/i18n/vi.ts` (D-06); WebKit stands in for Safari.

### Known issues
- QB read model added after phase 6 (D-22, `phase-6b-report.md`): reads, windows, scores are now
  customisable and visualised. 0 % sacks with TB players; Mesh averages ≈ 1 yd per attempt; Mesh/C1 71 %.
- A hard reload within the 800 ms auto-save window can lose the last edit (pagehide flush is best-effort).
- Editor clipboard copy/paste (FR-ED-08) and PWA install (NFR-OFF-01 P1) not implemented.
- Viewport does not refit on window resize (fit button does).

### Suggested next steps (phase 7)
1. YAC after the catch (FR-ENG-12) — would also fix Mesh's near-zero yards.
2. Mismatch tier in Suggest (FR-SG-05) using lineups.
3. Lineup comparison (FR-ATH-07), flipped thumbnails (FR-FLP-05), spy QB (FR-DEF-08).
4. GIF/video export (FR-IO-08), route-prior table editor (FR-TUN-04).
5. PWA manifest + service worker; clipboard copy/paste in the editor.
6. Pass-rush tuning so a TB rusher produces some sacks vs long-developing concepts.

