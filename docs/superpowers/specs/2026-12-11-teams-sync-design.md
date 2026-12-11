# Teams, sign-in and sync (design)

Requirement: new FR-ACC (accounts), FR-TEAM (teams), FR-SYNC (sync), FR-SHR (share links) in SRS; replaces the
"no backend" line (SRS §1, §2 out-of-scope line 27, §15 phase 7). Decisions: D-71 onward.

## Intent

Flagbook is a personal, browser-only app today: every play lives in one browser's IndexedDB. The user wants:

- to sign in and see the same data on every machine (home, laptop, phone);
- to create a team of about 10 people and invite them;
- members draw their own plays, then bring them into the team; anyone can take a team play back out to work on it;
- to open the app at home to look at plays, and at the field with no network;
- people outside the team to look at plays through a link, without an account.

It must be free to run and fully under the user's control: their own code and a standard Postgres database they
can move elsewhere.

## Goals

1. **Still works with no account.** Without signing in the app behaves exactly as today (one local space). Signing
   in adds sync and teams; it is never required to draw.
2. **Sign in with Google.** No passwords, no email service.
3. **Spaces.** Every record (play, matchup, install, athlete, lineup, space settings) belongs to exactly one space:
   the user's personal space ("Của tôi") or a team. A header switcher picks the active space; every list, the
   editor, matchup, install, roster, wristband and suggest work inside the active space.
4. **Personal space syncs** across the user's devices.
5. **Teams.** Any signed-in user can create a team (becomes its owner). The owner invites with a link, sees the
   member list, removes members, renames or deletes the team. A member can leave.
6. **Draw privately, copy into the team, copy back out.**
   - "Đưa vào đội" copies a play (or matchup, or install) from the personal space into a team, together with what
     it needs (see Copy rules).
   - The team copy remembers its origin. Copying the same origin again asks: update the earlier team copy, or add
     a new one.
   - "Nhân bản về của tôi" copies a team record (and what it needs) into the personal space.
7. **Team permissions.** Every member sees and can run everything in the team. A team record can be changed or
   deleted only by the member who created it in the team, or by the owner. Others see it read-only with a
   "Nhân bản về của tôi" action. Team settings (field rules, presets, tuning, route priors) are changed only by the
   owner.
8. **Offline.**
   - The app opens with no network once it has been loaded once on that device (installable PWA, NFR-OFF-01).
   - All spaces the user belongs to are on the device; drawing and viewing work offline.
   - Changes made offline are queued and pushed when the network is back.
9. **Share links.** A member picks plays (or an install) and creates a link. Anyone with the link sees those plays
   read-only (diagrams, and matchup playback for an install), with no account, and nothing is saved in the
   viewer's browser. The creator or the team owner can revoke a link. A share link is only for looking at plays:
   it never carries athlete names or stats, anywhere in the response (user's decision).
10. **Free.** Neon Postgres free plan, Vercel Hobby, Google OAuth. No paid service.

## Non-goals

- Real-time co-editing, presence, live cursors.
- Comments, approvals, notifications, email of any kind.
- Roles beyond owner / member; more than one owner; transferring ownership (can come later).
- Field-level merge of concurrent edits.
- Commercial use (Vercel Hobby is personal / non-commercial).
- Native apps.

## Anti-goals

- Losing a user's existing local plays when they first sign in, or when two devices disagree.
- Anything that needs the network to draw or to look at plays already on the device.
- A member being able to change or delete another member's team play by any path (UI or API).
- Outside viewers needing an account, or a share link exposing anything beyond what was shared.
- A share link response containing an athlete name, an athlete's stats, a lineup, or a stat override.
- A paid service becoming necessary for a team of ~10.

## Constraints

- Existing architecture rules stay (CLAUDE.md, NFR-ARC): components reach data only through `src/db` repositories;
  `domain/`, `engine/`, `suggest/` stay pure.
- Neon free plan: ~1 GB storage, 100 CU-hours compute per month, compute sleeps after 5 min idle and wakes on
  the next query (about 1 s). Every request that touches the DB keeps it awake, so client polling must be sparse
  (see Sync triggers) or the compute budget runs out.
- Vercel Hobby: functions under `/api`, non-commercial only.
- `vercel.json` currently rewrites every path to `/index.html` (D-69); it must exclude `/api/`.
- Records reference each other: matchup → 2 plays + optional lineups; install → matchups; lineup → athletes.
  A copy or delete must keep these references inside one space.
- Sample content is seeded with fixed ids (`seed-off-mesh`, Bangkok ids). Ids must be unique on the server.
- There is no service worker today, so the app cannot open offline yet.

## Approaches

Chosen in conversation, in order:

- **Dexie Cloud realms.** Least code; sync, invites and roles built in. Rejected: free only for ~3 users, paid per
  user beyond that; self-hosting needs a licence; data on a third-party service.
- **Supabase + own sync.** Auth and row-level security for free. Rejected: the free project pauses after 7 days
  of low activity (an off-season team would find sync broken), and default email sign-in is rate-limited.
- **Vercel Functions + Neon + Better Auth + own sync (picked).** Everything is our code on standard parts, free,
  never paused. Cost: we write the sync, the API and the permission checks. The draw-privately model keeps sync
  simple: almost every record has a single writer, so "last write wins in server order" is enough.
- Dropped earlier: Firebase (rewrites the whole data layer), manual file export only (no teams).

## Design

### Stack additions (decided)

| Part | Choice |
| --- | --- |
| Database | Neon Postgres (free), `@neondatabase/serverless` driver |
| Query layer | Drizzle ORM + drizzle-kit migrations (works with Neon in prod and PGlite in tests) |
| Auth | Better Auth, Google provider, cookie sessions on the same origin, Drizzle adapter |
| API | Vercel Node functions in `/api`, written as Web `Request → Response` handlers so the same code runs in a Vite dev middleware and in tests |
| Offline shell | `vite-plugin-pwa` (precache the app, installable) |
| Tests | PGlite (in-process Postgres) for server logic; Vitest; Playwright with a test-only sign-in |

Server code lives in `server/` (handlers, db schema, permissions, sync), shares Zod schemas from
`src/lib/io/schemas.ts` and types from `src/domain/types.ts`. `server/` never imports React or Dexie.

### Postgres schema

Better Auth owns `user`, `session`, `account`, `verification`.

```
spaces       id text pk, kind 'personal'|'team', name text, owner_id text → user,
             created_at timestamptz, deleted_at timestamptz null
             unique (owner_id) where kind = 'personal'
memberships  space_id → spaces, user_id → user, role 'owner'|'member', joined_at; pk (space_id, user_id)
invites      id text pk, token_hash text unique, space_id → spaces, created_by → user,
             expires_at timestamptz, revoked_at timestamptz null, uses int default 0
records      id text pk, space_id → spaces, kind 'play'|'matchup'|'install'|'athlete'|'lineup'|'settings',
             data jsonb, schema_version int, origin_id text null, created_by → user, updated_by → user,
             created_at, updated_at, deleted boolean default false,
             version bigint not null  -- from one global sequence, set on every write
             index (space_id, version)
shares       id text pk (random, unguessable), space_id → spaces, created_by → user, title text,
             kind 'plays'|'install', record_ids text[], created_at, revoked_at null
```

- **One generic `records` table with `data jsonb`.** The domain changes often and already has client-side
  `schemaVersion` migrations; the server does not query inside plays. The server validates `data` with the same
  Zod schema as import (FR-IO-02) before storing.
- **`settings` record:** one per space, id `settings:<spaceId>`, holds `fields`, `defaultFormat`, `presets`,
  `tuning`, `routePriors`. Device preferences (`ui`, `lastExportAt`, `seedVersion`, wristband picks) stay local
  and are not synced; wristband picks are stored per space id.
- **`origin_id`:** on a copy into a team, the id of the record it came from. Used for "update the earlier copy".
- **Tombstones:** a delete sets `deleted = true` and bumps `version`; rows are kept (small). Purging is out of scope.
- **Share links are live:** a share stores record ids, not a frozen snapshot; the viewer sees the current version.
  If a shared record is deleted it drops out of the share.

### Local (Dexie) changes, schema v5

- `plays`, `matchups`, `installs`, `athletes`, `lineups` gain `spaceId` (indexed), `createdBy?`, `originId?`.
- New tables: `spaces` (id, kind, name, role, ownerId), `spaceSettings` (spaceId → the synced settings part),
  `outbox` (auto id, recordId, kind, spaceId, op 'put'|'delete', baseVersion, queuedAt); records keep their last synced
  `version` and an optional `syncError`, `syncMeta` (per-space cursor, last
  pull time, signed-in user snapshot for offline).
- Before sign-in all records carry `spaceId = 'local'`.
- Repositories take the active space: `list()` and friends filter by it; `put` / `remove` stamp it and, when the
  space is a synced one, add an outbox entry in the same transaction. The active space id lives in a small Zustand
  store persisted to localStorage. Components keep calling the same hooks.
- The existing `Settings` singleton keeps only device preferences; `fields`, `presets`, `tuning`, `routePriors`,
  `defaultFormat` move to the active space's `spaceSettings` (migration copies today's values into the local
  space). `useSettings()` returns the merged view so callers do not change.

### Sync protocol

- **Push** `POST /api/sync/push` `{ changes: [{ id, kind, spaceId, op, data?, originId? }] }` (batches of ≤ 200).
  For each change the server checks: the client `schemaVersion` is current (see Versions); the user is a member of `spaceId`; an existing row with this id is in the same space; for an existing record in a team, the user
  is its `created_by` or the owner; `kind = 'settings'` in a team needs the owner; `data` passes Zod; references in
  `data` (matchup plays / lineups, install matchups, lineup athletes) point to records in the same space. Accepted
  changes get a new `version`; the response lists `accepted: [{id, version}]` and `rejected: [{id, reason}]`.
- **Pull** `POST /api/sync/pull` `{ cursors: { [spaceId]: version } }` → `{ spaces: [...with role], records:
  [...changed since each cursor, including tombstones], cursors, hasMore }`, ≤ 500 records per page. A space the
  client has no cursor for starts at 0 (joining a team fetches everything).
- **Conflicts never lose work (my call).** Every outbox entry carries `baseVersion`, the server version the local
  copy was last synced at (null for a new record). The server applies a `put` only when the stored version still
  equals `baseVersion`. Otherwise:
  - **Stale edit** (someone else, or another device, wrote since): the server keeps its copy; the client turns its
    local edit into a new record in the same space with a new id, name + " (xung đột)", and pushes that as a new
    record. Then it pulls the server copy over the original id. Both versions survive; the user picks.
  - **Edit of a record deleted elsewhere** (stored row is a tombstone): same as a stale edit: the edit survives as a
    new "(xung đột)" record; the delete stands.
  - **Delete of a record edited elsewhere:** the delete is dropped; the edited record comes back on pull.
  - **Rejected new record** (permission, validation, or a reference to something deleted elsewhere): it is kept
    locally, marked `syncError` with the reason, excluded from push until the user fixes or deletes it; a notice
    lists such records. Nothing is deleted locally because of a rejection.
  - **Rejected edit of an existing record** (permission): the edit is saved as a personal-space copy
    ("(bản của tôi)") and the server copy is pulled back over the original.
  Within a team only the creator or owner writes a record, so these paths are rare; they mainly cover one person
  on two devices.
- **Ids:** a push for an id that already exists in a *different* space is rejected as `id-taken` (it never moves or
  overwrites another space's row); the client re-keys the record locally (new id, references rewritten) and
  pushes again.
- **Leaving / removal:** when a pull no longer lists a space, the client deletes that space's local records and
  outbox entries (after telling the user).
- **Triggers:** on app start, on sign-in, on the `online` event, on window focus if the last pull is older than
  60 s, 3 s after a local write (debounced), and every 5 min while the tab is visible. Nothing while hidden. This
  keeps Neon compute low.
- **Status:** a small indicator in the header: đã đồng bộ / đang đồng bộ / offline, N thay đổi chờ / lỗi.

### First sign-in on a device (migration)

The server never seeds; a new personal space starts empty (my call).

1. Mark local sample records that are unchanged: same fixed seed id and same content as the current seed set
   (`createSamplePlays` / Bangkok content). Done before any re-keying.
2. If the user's personal space on the server is empty: re-key every non-nanoid id (seed ids) with references
   rewritten, move all local records (samples included) into the personal space and push. This is how a first
   account gets its sample plays.
3. If it already has data (second device): ask "Gộp dữ liệu trên máy này vào tài khoản" or "Bỏ dữ liệu trên máy
   này". Merge skips the unchanged samples from step 1, re-keys the rest and pushes them as new records (ids from
   another device can never match, so there is nothing to compare by id).
4. Seeding and the D-42 seed upgrades (FR-DAT-05) run only for the `local` space; synced spaces never get sample
   content or seed upgrades.

Signing out keeps nothing from synced spaces on the device (they are deleted locally after the outbox is pushed,
or after the user confirms dropping unpushed changes); the app returns to an empty `local` space.

### Copy rules ("Đưa vào đội" / "Nhân bản về của tôi")

- Copying a **play** copies the play.
- A **matchup** copies its two plays and its lineups, and each lineup's athletes.
- An **install** copies its matchups and everything they need.
- **Matching (my call):** two records are "the same play" across spaces when one is the other's origin, in either
  direction, or they share an origin. So a play taken out of the team and later brought back is recognised as the
  team play it came from.
- In the target space, a needed record that already has a match there is reused instead of copied again.
- New ids for every copy; references rewritten; `originId` set to the source id; `createdBy` = current user.
- If the top-level record has a match in the target, ask: "Cập nhật bản trong đội" or "Thêm bản mới".
  **Update (my call)** overwrites the matched top-level record and every matched dependency the user may write
  (their own copies, or all when owner); matched dependencies they may not write are left as they are and listed
  in a notice. Ids and `createdBy` of the updated team records stay the same. Update is offered only when the user
  may write the top-level match.
- The copy logic is a pure function in `src/domain/` (closure + id remap), unit-tested; repositories apply it.

### JSON export / import with spaces (my call)

- Export (FR-IO-01, FR-IO-06) covers the active space only; the file format is unchanged.
- Import (FR-IO-02/03) goes into the active space through the repositories (so it stamps `spaceId` and writes the
  outbox). In a synced space (personal or team) every imported record gets a fresh id with references rewritten,
  so two people importing the same file never collide; merge-by-id only applies in the `local` space.
- "Thay thế toàn bộ" is allowed only in the `local` and personal spaces; in a team, import is add-only.

### Permissions in the UI

- A team record the user may not write opens read-only: the editor shows a banner "Play của <tên> — Nhân bản về
  của tôi để sửa", drawing tools are disabled, autosave is off. Matchup playback works; controls that would save the
  matchup are disabled. Install present mode works.
- Deleting a team play that another member's matchup or install uses is blocked for non-owners (the cascade would
  touch records they cannot write); the owner's delete cascades as today.
- The server re-checks everything; the UI is a convenience.

### Teams and invites

- Team page (`/team`): name, members (name, Google avatar, role), "Tạo link mời", active links with revoke, remove
  member (owner), leave team (member), rename / delete team (owner; delete asks for the team name).
- Invite link `/join/<token>`: 32 random bytes, stored hashed, valid 7 days, unlimited uses until revoked. Opening
  it signs the user in (Google) if needed, shows the team name, "Tham gia".
- Team deletion soft-deletes the space; members' clients drop it on next pull.

### Share links

- From Playbook (selected plays) or an install: "Chia sẻ link" → `POST /api/shares` → URL `/s/<id>`. Any member can
  create a share of records in a space they belong to; the creator or the owner can revoke.
- `/s/<id>` is a public route: `GET /api/shares/<id>` (no auth) returns the shared plays, and for an install its
  matchups and their plays, plus the space's field settings (`fields`, `defaultFormat`). Nothing is written to the
  viewer's IndexedDB.
- **No names, no stats (user's decision).** The purpose is to look at plays. The public response is built by one
  server-side function, `toPublicShare`, that copies only allowed fields (allow-list, not a strip-list):
  - No `athlete` or `lineup` records, ever.
  - Matchups lose `offenseLineupId`, `defenseLineupId` and `overrides`.
  - Space settings are cut to `fields` and `defaultFormat`; no `presets`, `tuning` or `routePriors`.
  - Players are shown by their slot label (X, Y, CB1…), which is all a play holds.
  - Free text the coach wrote (play / matchup notes, install coach notes) is kept as written; the share dialog
    says "Ghi chú sẽ hiện trong link" so the creator knows (my call).
- The viewer renders read-only diagrams and, for an install, matchup playback. The engine runs client-side with
  the app's built-in default presets and default tuning for every slot, so playback can differ slightly from what
  the team sees with its own roster (my call; acceptable because the link is for looking at plays).
- A share keeps working after its creator leaves or is removed from the team; the team owner can still revoke it
  (my call). Deleting the team ends all its shares.
- Pinned by a test: a space with athletes (named), lineups and stat overrides, shared as an install; the
  serialized public response contains none of the athlete names, no `stats` key and no lineup id.
- A list of my active shares with revoke, on the team page and in Settings.

### Versions between clients (my call)

- The server runs the same record migrations as import (`src/db/migrations`, `src/lib/io`) and stores data at the
  current `SCHEMA_VERSION` of the deployed build.
- Every push and pull carries the client's `SCHEMA_VERSION`. If it is older than the server's, push is refused
  with `update-required`; the outbox is kept, the app shows "Có bản mới, tải lại để đồng bộ" and the PWA updates on
  reload (prompt-to-update, not silent). After the update the Dexie migration upgrades local records and the
  outbox data, then pushes.
- A pulled record with a newer `schemaVersion` than the client knows is not stored; the client shows the same
  update prompt.

### API surface

`/api/auth/*` (Better Auth), `/api/sync/push`, `/api/sync/pull`, `/api/teams` (create, rename, delete),
`/api/teams/:id/members` (list, remove, leave), `/api/teams/:id/invites` (create, list, revoke),
`/api/invites/:token` (preview, accept), `/api/shares` (create, list mine, revoke), `/api/shares/:id` (public read).
All JSON; mutating routes require the session cookie and a JSON content type (CSRF guard); sizes capped (a play
payload ≤ 256 KB, a push ≤ 2 MB).

### Environments

- Production: Vercel project (existing) + Neon project via the Vercel Marketplace integration (injects
  `DATABASE_URL`), Google OAuth client with the Vercel domain as redirect, `BETTER_AUTH_SECRET`.
- Dev: `pnpm dev` runs the API handlers through a Vite dev-server middleware against a Neon dev branch (or a local
  PGlite file); a test-only sign-in is enabled only when `NODE_ENV=test` / `FLAGBOOK_TEST_AUTH=1`.
- `vercel.json` rewrite becomes `/((?!api/).*) → /index.html`.

### Rollout phases (each shippable)

1. **PWA offline shell** (NFR-OFF-01): app opens offline after first load.
2. **Local spaces:** Dexie v5, `spaceId`, space store, settings split, repos scoped, copy closure in domain; one
   `local` space only, no server. Everything behaves as today.
3. **Server foundation:** Neon + Drizzle schema + migrations, Better Auth Google, `/api` dev middleware, sign-in /
   sign-out UI, personal space created on first sign-in.
4. **Sync** of the personal space, outbox, status indicator, first sign-in migration.
5. **Teams:** create, invite links, members, permissions (server + read-only UI), space switcher, copy in / out.
6. **Share links** and the public viewer.

## Left to the builder

- Exact Drizzle table definitions, indexes beyond those named, migration file layout.
- Sync batching details, retry / backoff, how the status indicator looks.
- How the read-only editor disables tools (prop vs store flag), as long as no write reaches the repo.
- The PWA cache strategy (precache app shell; no runtime caching of `/api`).
- Vietnamese wording of new strings (in `src/i18n/vi`), following the terms used in this document.
- Test-only sign-in mechanism, as long as it cannot be enabled in production.
