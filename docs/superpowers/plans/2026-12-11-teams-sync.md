# Teams, Sign-in, Sync and Share Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Google sign-in, a personal space that syncs across devices, teams with invite links and per-record write
rights, copy in / out between spaces, and public read-only share links, while the app keeps working offline and
without an account.

**Architecture:** The browser keeps Dexie as its only store; every record gains a `spaceId`, and writes in synced
spaces also go to an outbox that a sync engine pushes to `/api/sync/push` and refreshes from `/api/sync/pull`. The
server is plain Web `Request → Response` handlers in `server/` over Drizzle + Postgres (Neon in production, PGlite in
tests and local dev), bundled into one Vercel function. Client and server share one Zod contract (`src/api/`) and one
permission function, so the backend and frontend tracks of each phase can be built in parallel against it.

**Tech Stack:** existing stack + Drizzle ORM / drizzle-kit, `@neondatabase/serverless`, `@electric-sql/pglite`,
Better Auth (Google), `vite-plugin-pwa`, esbuild (server bundle).

**Spec:** `docs/superpowers/specs/2026-12-11-teams-sync-design.md` (read it first; this plan argues from it).

## How the work is ordered

```
Phase 0  Contract + wiring                     (one track, must finish first)
Phase 1  BE: DB, HTTP, auth, Vercel entry   ‖  FE: PWA, local spaces, settings split, copy domain, io
         Integration 1                         (separate; merges both tracks)
Phase 2  BE: push / pull                    ‖  FE: API client, session, sync engine, scheduler, first sign-in
         Integration 2
Phase 3  BE: teams, invites, team rights    ‖  FE: space switcher, team / join pages, read-only, copy in / out
         Integration 3
Phase 4  BE: shares + toPublicShare         ‖  FE: share dialog, public viewer
         Integration 4 (final, deploy)
```

- **Tracks never touch the same files.** BE owns `server/`, `api/`, `scripts/build-server.mjs`, `drizzle.config.ts`,
  `vercel.json`. FE owns everything under `src/` except `src/api/`, plus `pwa.config.ts` and `vite.config.ts`
  (Phase 1 only). `src/api/` (the contract), `package.json` / `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.js`,
  `docs/` are changed only in Phase 0 and integration phases.
- **Branches.** Each track of phase N works on its own branch cut from master after the previous integration:
  `teams-sync/pN-be` and `teams-sync/pN-fe` (two worktrees, so both can run at once). Integration N merges both into
  master with `git merge --no-ff` (no rebase, no history rewrite), then works on master. The user pushes.
- **Contract changes.** A track that needs a contract change stops, records it in the ledger, and the change is made
  at the start of the next integration phase. Neither track edits `src/api/`.
- **FE tests run against a fake API** (`src/sync/__tests__/fakeApi.ts`, built in Task 14.13), BE tests against
  PGlite. Integration phases replace the fake with the real server and add Playwright specs.

## Global Constraints

- Architecture rules stay (CLAUDE.md, NFR-ARC): components reach data only through `src/db` repositories;
  `domain/`, `engine/`, `suggest/`, `src/api/` stay pure (no React, Dexie, DOM). `server/` never imports React,
  Dexie, `@/db/*`, `@/store/*`, `@/features/*`, `@/components/*`, `@/app/*`.
- Without signing in the app behaves exactly as today: one space with id `'local'`, seeding and D-42 seed upgrades
  as now. The whole existing unit and e2e suite stays green in every phase.
- Free services only: Neon free, Vercel Hobby, Google OAuth. No email.
- Neon compute budget: sync triggers are exactly: app start, sign-in, `online` event, window focus when the last pull
  is older than 60 s, 3 s after a local write (debounced), every 5 min while the tab is visible; nothing while hidden.
- Push batches ≤ 200 changes, push body ≤ 2 MB, one record payload ≤ 256 KB, pull pages ≤ 500 records.
- Mutating API routes require the session cookie and `content-type: application/json` (CSRF guard).
- Invite tokens: 32 random bytes (base64url), stored as SHA-256 hash, valid 7 days, unlimited uses until revoked.
- Share ids: random, unguessable (nanoid 21). The public share response never contains an athlete, a lineup, a
  lineup id, `overrides`, `presets`, `tuning`, `routePriors` or any `stats` key (allow-list `toPublicShare`).
- Conflicts never lose work: stale edit → local copy named `<name> (xung đột)`; rejected edit of someone else's team
  record → personal copy `<name> (bản của tôi)`; rejected new record → kept with `syncError`.
- UI strings Vietnamese in `src/i18n/vi.ts`; code, comments, commits English. Football terms stay English.
- Commits: `feat(<area>): T14.<n> <title> [<FR ids>]`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never force-push; the user pushes.
- New requirement ids: FR-ACC-xx (accounts), FR-TEAM-xx, FR-SYNC-xx, FR-SHR-xx; decisions D-71 onward.

## Review Focus

1. **The public viewer must not touch IndexedDB.** Opening `/s/<id>` in a fresh browser must not run `bootstrap()`
   (it seeds the `flagbook` DB). Pinned in Task 14.25 (unit) and Integration 4 (e2e: `indexedDB.databases()` empty).
2. **Starting offline with a session.** App start with no network must keep the last signed-in user (from
   `syncMeta`) and its spaces, not fall back to signed-out and not delete synced data. Pinned in Task 14.13.
3. **Edit then delete before a push.** A record created and deleted while offline pushes nothing; a synced record
   edited then deleted pushes one `delete` with the original `baseVersion`. Pinned in Task 14.6.
4. **Pull pages split references.** A matchup may arrive on page 1 and its plays on page 2; the client stores pages
   without reference checks and the UI shows "missing play" only until the next page lands. Pinned in Task 14.14.
5. **Two tabs on one device.** Two tabs must not push the same outbox twice; `syncNow` is single-flight per device
   (`navigator.locks` with an in-tab fallback). Pinned in Task 14.15.

---

## Phase 0 — Contract and wiring (one track, on master)

### Task 14.1: Dependencies, config, decisions

**Files:**
- Modify: `package.json` (deps + scripts), `tsconfig.json` (`include` += `server`, `api`), `vite.config.ts` (test
  `include` += `server/**/*.test.ts`, `environmentMatchGlobs` keeps `server/**` on `node`), `eslint.config.js`,
  `.gitignore` (`.data/`, `api/_bundle/`, `.env*.local`), `docs/plan/DECISIONS.md`, `docs/SRS.md`,
  `docs/plan/PLAN.md`, `docs/plan/STATUS.md`
- Create: `.env.example`

- [ ] **Step 1:** Add dependencies: `drizzle-orm`, `@neondatabase/serverless`, `better-auth`; dev: `drizzle-kit`,
  `@electric-sql/pglite`, `vite-plugin-pwa`, `esbuild`. Scripts: `db:generate` = `drizzle-kit generate`,
  `db:migrate` = `tsx server/db/migrate.ts`, `build` = `tsc --noEmit && vite build && node scripts/build-server.mjs`.
  `pnpm install`.
- [ ] **Step 2:** ESLint: add a block for `server/**/*.ts` with `no-restricted-imports` paths `react`, `react-dom`,
  `dexie`, `dexie-react-hooks`, `zustand`, `zundo` and patterns `@/db/*`, `@/store/*`, `@/features/*`,
  `@/components/*`, `@/app/*`, message "server/ is framework-free (D-71)". Add `src/api/**/*.ts` to the pure-layer
  block.
- [ ] **Step 3:** `.env.example` lists `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `FLAGBOOK_TEST_AUTH` with one comment line each, no values.
- [ ] **Step 4:** Docs. DECISIONS D-71 "Backend for sign-in, teams, sync, share (user request 2026-12-11)": context,
  the three approaches and why Neon + Vercel + Better Auth, link to the spec. SRS: replace the "no backend" lines
  (§1, §2 out-of-scope, §15 phase 7) with a pointer to the spec; add a §16 "Tài khoản, đội, đồng bộ" listing
  FR-ACC-01..03, FR-TEAM-01..06, FR-SYNC-01..08, FR-SHR-01..04 with one line each taken from the spec Goals, and
  NFR-OFF-01 (opens offline after first load). PLAN.md: add "Phase 14 — Teams & sync" pointing to this plan.
- [ ] **Step 5:** Run `pnpm typecheck && pnpm lint && pnpm test`. Expected: all pass, test count unchanged.
- [ ] **Step 6:** Commit `chore(sync): T14.1 dependencies, config and D-71 [FR-ACC, FR-SYNC]`.

### Task 14.2: Shared API contract and permission rule

**Files:**
- Create: `src/api/contract.ts`, `src/api/permissions.ts`, `src/api/routes.ts`, `src/domain/recordMigrations.ts`
- Modify: `src/db/migrations.ts` (keeps the Dexie upgraders, re-exports `migrateRecord` and `TableName`),
  `src/lib/io/importData.ts` (import path)
- Test: `src/api/__tests__/contract.test.ts`, `src/api/__tests__/permissions.test.ts`

The server must run the same per-record migrations as import but cannot import `src/db` (Dexie). Move
`migrateRecord`, `TableName` and their private helpers (`backfillV1`, `toV2`, `toV3`) unchanged into the pure
`src/domain/recordMigrations.ts`; the existing migration and io tests must pass untouched.

**Interfaces — Produces** (every later task uses these names exactly):

```ts
// src/api/contract.ts  (Zod schema `XSchema` + inferred type `X` for each)
export const LOCAL_SPACE_ID = 'local';
export type RecordKind = 'play' | 'matchup' | 'install' | 'athlete' | 'lineup' | 'settings';
export type SpaceKind = 'personal' | 'team';
export type SpaceRole = 'owner' | 'member';      // domain already has Role (player role)
export interface SessionUser { id: string; name: string; email: string; image?: string }
export interface SpaceInfo { id: string; kind: SpaceKind; name: string; role: SpaceRole; ownerId: string }
export interface MeResponse { user: SessionUser; spaces: SpaceInfo[] }
export interface PushChange { id: string; kind: RecordKind; spaceId: string; op: 'put' | 'delete';
  baseVersion: number | null; data?: unknown; originId?: string }
export interface PushRequest { schemaVersion: number; changes: PushChange[] }          // changes.max(200)
export type RejectReason = 'stale' | 'deleted' | 'forbidden' | 'invalid' | 'missing-ref' | 'id-taken'
  | 'not-member';
export interface PushResponse { accepted: { id: string; version: number }[];
  rejected: { id: string; reason: RejectReason; current?: ServerRecord }[] }
export interface ServerRecord { id: string; kind: RecordKind; spaceId: string; data: unknown | null;
  schemaVersion: number; originId: string | null; createdBy: string; version: number; deleted: boolean }
export interface PullRequest { schemaVersion: number; cursors: Record<string, number> }
export interface PullResponse { spaces: SpaceInfo[]; records: ServerRecord[]; cursors: Record<string, number>;
  hasMore: boolean }
export type ApiErrorCode = 'unauthorized' | 'forbidden' | 'not-found' | 'bad-request' | 'too-large'
  | 'unsupported-media-type' | 'update-required' | 'gone' | 'conflict';
export interface ApiError { error: ApiErrorCode; message?: string }
// teams
export interface MemberInfo { userId: string; name: string; image?: string; role: SpaceRole; joinedAt: string }
export interface InviteInfo { id: string; url: string; expiresAt: string; uses: number }   // url only on create
export interface InvitePreview { teamName: string; spaceId: string; alreadyMember: boolean }
// shares
export type ShareKind = 'plays' | 'install';
export interface ShareInfo { id: string; spaceId: string; title: string; kind: ShareKind; recordIds: string[];
  createdBy: string; createdAt: string; url: string }
export interface PublicShare { title: string; kind: ShareKind; plays: unknown[]; matchups: unknown[];
  install: unknown | null; field: { fields: unknown; defaultFormat: string } }
```

```ts
// src/api/routes.ts — one table both sides use
export const API = {
  me: 'GET /api/me',
  push: 'POST /api/sync/push', pull: 'POST /api/sync/pull',
  createTeam: 'POST /api/teams', renameTeam: 'PATCH /api/teams/:id', deleteTeam: 'DELETE /api/teams/:id',
  members: 'GET /api/teams/:id/members', removeMember: 'DELETE /api/teams/:id/members/:userId',
  leave: 'POST /api/teams/:id/leave',
  createInvite: 'POST /api/teams/:id/invites', listInvites: 'GET /api/teams/:id/invites',
  revokeInvite: 'DELETE /api/teams/:id/invites/:inviteId',
  previewInvite: 'GET /api/invites/:token', acceptInvite: 'POST /api/invites/:token/accept',
  createShare: 'POST /api/shares', myShares: 'GET /api/shares', revokeShare: 'DELETE /api/shares/:id',
  publicShare: 'GET /api/shares/:id',          // no auth
  testSignIn: 'POST /api/test/sign-in',
} as const;
// Request bodies: createTeam {name}, renameTeam {name}, createShare {spaceId, kind, recordIds, title}.
// Status codes: 200 ok, 201 created, 204 no body; errors use ApiError with 400/401/403/404/409/410/413/415/426.
```

```ts
// src/api/permissions.ts
export function canWriteRecord(a: { spaceKind: SpaceKind; role: SpaceRole; userId: string;
  kind: RecordKind; createdBy: string | undefined }): boolean;
```

Rule: personal space → true. Team: `role === 'owner'` → true; `kind === 'settings'` → false for members; a new
record (`createdBy` undefined) → true; else `createdBy === userId`.

- [ ] **Step 1: Write the failing tests.** `T-SYNC-01 contract`: `PushRequestSchema` rejects 201 changes, accepts 200;
  rejects `op: 'move'`; `PullResponseSchema` round-trips a sample; every `API` value matches
  `/^(GET|POST|PATCH|DELETE) \/api\//`. `T-TEAM-01 canWriteRecord`: table test of the rule above (personal
  member-less → true; team owner any kind → true; member own play → true; member other's play → false; member
  settings → false; member new record → true).
- [ ] **Step 2:** `pnpm vitest run src/api` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three files with the shapes above, then move `migrateRecord`.
- [ ] **Step 4:** `pnpm vitest run src/api` → PASS; `pnpm test` → all pass; `pnpm lint` clean.
- [ ] **Step 5:** Commit `feat(api): T14.2 shared sync contract and write rule [FR-SYNC-01, FR-TEAM-04]`.

---

## Phase 1 — Foundations

### BE track (branch `teams-sync/p1-be`)

### Task 14.3: Postgres schema, client, PGlite test DB

**Files:**
- Create: `server/db/schema.ts`, `server/db/client.ts`, `server/db/migrate.ts`, `drizzle.config.ts`,
  `server/db/migrations/*` (generated), `server/test/testDb.ts`
- Test: `server/db/__tests__/schema.test.ts`

**Interfaces — Produces:**
`type Db` (Drizzle database, works for both drivers); `createNeonDb(url: string): Db`;
`createPgliteDb(dataDir?: string): Promise<Db>` (applies migrations); `createTestDb(): Promise<Db>` (in-memory);
`nextVersion(tx): Promise<number>` (reads `nextval('record_version')`). Tables exported as `spaces`, `memberships`,
`invites`, `records`, `shares`, plus Better Auth tables `user`, `session`, `account`, `verification` (columns per
Better Auth's Drizzle adapter docs for the installed version).

Columns follow the spec's Postgres schema exactly; add sequence `record_version`; partial unique index
`spaces_personal_owner` on `owner_id` where `kind = 'personal'`; index `records_space_version (space_id, version)`.

- [ ] **Step 1: Failing tests.** `T-SRV-01 migrations apply on PGlite` (tables exist); `T-SRV-02 one personal space
  per user` (second insert throws); `T-SRV-03 version sequence is global` (two `nextVersion` calls in two spaces are
  strictly increasing).
- [ ] **Step 2:** `pnpm vitest run server/db` → FAIL.
- [ ] **Step 3:** Write schema, `drizzle.config.ts` (dialect postgresql, out `server/db/migrations`), run
  `pnpm db:generate`, write clients and `migrate.ts` (runs migrations against `DATABASE_URL`).
- [ ] **Step 4:** `pnpm vitest run server/db` → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.3 Postgres schema and test database [FR-SYNC-01]`.

### Task 14.4: HTTP app, guards, auth port, `/api/me`

**Files:**
- Create: `server/http/app.ts`, `server/http/guards.ts`, `server/http/respond.ts`, `server/auth/port.ts`,
  `server/auth/betterAuth.ts`, `server/auth/testAuth.ts`, `server/spaces/personal.ts`, `server/env.ts`
- Test: `server/http/__tests__/app.test.ts`, `server/auth/__tests__/auth.test.ts`,
  `server/test/client.ts` (helper: `call(app, method, path, { user?, body? })`)

**Interfaces — Produces:**

```ts
export interface AppDeps { db: Db; auth: AuthPort; env: ServerEnv; now: () => Date }
export function createApp(deps: AppDeps): (req: Request) => Promise<Response>;
export interface AuthPort { getUser(req: Request): Promise<SessionUser | null>;
  handle(req: Request): Promise<Response> /* /api/auth/* and /api/test/sign-in */ }
export function createBetterAuthPort(db: Db, env: ServerEnv): AuthPort;
export function createTestAuthPort(db: Db): AuthPort;   // cookie `fb_test_user=<id>`
export function createAuthPort(db: Db, env: ServerEnv): AuthPort;
export function ensurePersonalSpace(db: Db, user: SessionUser): Promise<SpaceInfo>;
export function listMySpaces(db: Db, userId: string): Promise<SpaceInfo[]>;
// route registration: app.ts holds a table keyed by API values from src/api/routes.ts;
// later tasks add handlers with registerRoutes(table) in their own module.
```

`createAuthPort` returns the test port only when `env.testAuth === true` (from `FLAGBOOK_TEST_AUTH=1`) **and**
`env.nodeEnv !== 'production'`; otherwise Better Auth (Google, Drizzle adapter, `basePath: '/api/auth'`).
`POST /api/test/sign-in {id, name, email}` upserts the user and sets the cookie.

- [ ] **Step 1: Failing tests.** `T-SRV-10 unknown route → 404 {error:'not-found'}`; `T-SRV-11 POST without JSON
  content type → 415`; `T-SRV-12 body over 2 MB → 413`; `T-ACC-01 /api/me signed out → 401`; `T-ACC-02 /api/me
  creates the personal space once` (two parallel calls → one row, both return it); `T-ACC-03 test sign-in refused
  when nodeEnv is production` (createAuthPort returns the Better Auth port; `/api/test/sign-in` → 404).
- [ ] **Step 2:** `pnpm vitest run server` → FAIL.
- [ ] **Step 3:** Implement. Personal space name "Của tôi", id nanoid; use `insert … on conflict do nothing` then
  select, so parallel calls are safe.
- [ ] **Step 4:** `pnpm vitest run server` → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.4 HTTP app, auth port and /api/me [FR-ACC-01, FR-ACC-02]`.

### Task 14.5: Vercel function entry and server bundle

**Files:**
- Create: `server/http/vercel.ts` (builds deps from `process.env`, Neon driver), `scripts/build-server.mjs`,
  `api/[...path].ts`
- Modify: `vercel.json`
- Test: `server/http/__tests__/vercel.test.ts`

`build-server.mjs` bundles `server/http/vercel.ts` with esbuild (platform node, format esm, target node20,
alias `@` → `src`, `@electric-sql/pglite` external) to `api/_bundle/app.mjs`. `api/[...path].ts` exports
`GET`, `POST`, `PATCH`, `DELETE` that call the bundled app (Vercel resolves `tsconfig` paths poorly; the bundle avoids
it). `vercel.json` rewrite becomes `{ "source": "/((?!api/).*)", "destination": "/index.html" }`.

- [ ] **Step 1: Failing tests.** `T-SRV-20 SPA rewrite excludes /api`: read `vercel.json`, build a RegExp from the
  source, assert it matches `/wristband`, `/s/abc`, `/join/x` and not `/api/me`. `T-SRV-21 bundle answers`: run the
  build script into a temp dir, import it with `DATABASE_URL` unset and a PGlite override env
  (`FLAGBOOK_PGLITE=memory`), call `GET /api/me` → 401.
- [ ] **Step 2:** `pnpm vitest run server/http/__tests__/vercel.test.ts` → FAIL.
- [ ] **Step 3:** Implement; `vercel.ts` uses PGlite only when `FLAGBOOK_PGLITE` is set and not in production.
- [ ] **Step 4:** Same command → PASS; `pnpm build` produces `dist/` and `api/_bundle/app.mjs`.
- [ ] **Step 5:** Commit `feat(server): T14.5 Vercel function entry and API rewrite [FR-ACC-01]`.

### FE track (branch `teams-sync/p1-fe`)

### Task 14.6: Spaces in Dexie (schema v5), scoped repositories, outbox writes

**Files:**
- Create: `src/domain/spaces.ts`, `src/db/activeSpace.ts`, `src/db/outbox.ts`
- Modify: `src/db/schema.ts`, `src/db/migrations.ts`, `src/db/repos/base.ts`, all repos in `src/db/repos/`,
  `src/db/hooks.ts`, `src/db/seed/seed.ts`, `src/lib/io/exportData.ts` (strip meta)
- Test: `src/db/__tests__/spaces.test.ts`

**Interfaces — Produces:**

```ts
// src/domain/spaces.ts
export type SpaceId = string;
export interface RecordMeta { spaceId: SpaceId; createdBy?: string; originId?: ID; version?: number;
  syncError?: string }
export type Stored<T> = T & RecordMeta;
export function stripMeta<T extends object>(rec: Stored<T>): T;
// src/db/activeSpace.ts
export function getActiveSpaceId(): SpaceId;            // persisted in localStorage 'flagbook.space', default 'local'
export function setActiveSpaceId(id: SpaceId): void;
export function useActiveSpaceId(): SpaceId;            // useSyncExternalStore
export function isSyncedSpace(id: SpaceId): boolean;    // id !== LOCAL_SPACE_ID
// src/db/outbox.ts
export interface OutboxEntry { seq?: number; recordId: ID; kind: RecordKind; spaceId: SpaceId;
  op: 'put' | 'delete'; baseVersion: number | null; queuedAt: number }
export function queueChange(tx, e: Omit<OutboxEntry, 'seq' | 'queuedAt'>): Promise<void>;
export function listOutbox(spaceId?: SpaceId): Promise<OutboxEntry[]>;
export function clearOutbox(recordIds: ID[]): Promise<void>;
```

Dexie v5 stores: record tables add `spaceId` to the index list (`plays: 'id, spaceId, side, …'` etc.); new
`spaces: 'id'`, `spaceSettings: 'spaceId'`, `outbox: '++seq, &recordId, spaceId'`, `syncMeta: 'key'`.
`upgradeToV5` stamps `spaceId: 'local'` on every record and copies `fields`, `defaultFormat`, `presets`, `tuning`,
`routePriors` from the `app` settings row into `spaceSettings` row `local` (the settings row keeps them until Task
14.7 switches readers). Repos: `list`/`listBy*`/`allTags`/`count` filter by the active space; `get` returns a record
only if it is in the active space; `put` stamps the active `spaceId` unless the record already carries one;
`put`/`remove` in a synced space call `queueChange` in the same transaction. Coalescing: one outbox row per
`recordId` (`&recordId`); a later write replaces `op` and keeps the earlier `baseVersion`; deleting a record whose
outbox row is a `put` with `baseVersion: null` (never pushed) deletes the row instead. `ensureSeeded` writes and
upgrades only `spaceId: 'local'` records. Hooks add `useActiveSpaceId()` to every `useLiveQuery` dependency list.
`exportAll` exports the active space only, with `stripMeta`.

- [ ] **Step 1: Failing tests.** `T-SYNC-10 v4→v5 upgrade stamps local and copies settings`;
  `T-SYNC-11 list/get only see the active space`; `T-SYNC-12 put stamps the active space`;
  `T-SYNC-13 synced put writes one outbox row in the same transaction` (abort the transaction → no row);
  `T-SYNC-14 local writes never queue`; `T-SYNC-15 coalesce keeps first baseVersion`;
  `T-SYNC-16 create then delete offline leaves no outbox row` (Review Focus 3);
  `T-SYNC-17 edit then delete of a synced record queues one delete with the original baseVersion` (Review Focus 3);
  `T-SYNC-18 export holds only the active space and no meta keys`.
- [ ] **Step 2:** `pnpm vitest run src/db` → new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → all pass (existing suite included).
- [ ] **Step 5:** Commit `feat(db): T14.6 spaces, schema v5 and outbox [FR-SYNC-02]`.

### Task 14.7: Settings split (space settings vs device preferences)

**Files:**
- Modify: `src/db/repos/settings.ts`, `src/db/hooks.ts`, `src/db/repos/bundle.ts`, `src/db/migrations.ts`
- Test: `src/db/__tests__/settingsSplit.test.ts`

**Interfaces — Produces:** `SPACE_SETTING_KEYS = ['fields','defaultFormat','presets','tuning','routePriors'] as const`;
`settingsRepo.getOrDefault()` returns the merged `Settings` (device row + active space's `spaceSettings`, defaults
for missing parts); `settingsRepo.update(patch)` writes space keys to the active space's `spaceSettings` (queuing a
`settings` change with id `settings:<spaceId>` in synced spaces) and the rest to the device row. Wristband picks move
to `ui.wristbandBySpace[spaceId]`; `useWristband` reads/writes through a new `settingsRepo.wristband(spaceId)` pair
(`get`, `update`). Callers of `settingsRepo.update` do not change.

- [ ] **Step 1: Failing tests.** `T-SYNC-20 fields update goes to the active space`; `T-SYNC-21 theme update stays on
  the device row`; `T-SYNC-22 two spaces keep separate presets`; `T-SYNC-23 synced space settings update queues
  settings:<spaceId>`; `T-SYNC-24 wristband picks are per space`.
- [ ] **Step 2:** `pnpm vitest run src/db/__tests__/settingsSplit.test.ts` → FAIL.
- [ ] **Step 3:** Implement; migration v5 already copied values, so no new Dexie version.
- [ ] **Step 4:** `pnpm test` → all pass.
- [ ] **Step 5:** Commit `feat(db): T14.7 split space settings from device preferences [FR-SYNC-03]`.

### Task 14.8: PWA offline shell

**Files:**
- Create: `pwa.config.ts`, `src/app/pwa.ts`, `src/app/UpdateBanner.tsx`, `public/icon.svg`,
  `public/icon-192.png`, `public/icon-512.png` (rendered once from the SVG by `scripts/make-icons.mjs` with
  Playwright, committed)
- Modify: `vite.config.ts` (add `VitePWA(pwaOptions)`), `src/app/App.tsx`, `src/i18n/vi.ts`, `index.html`
  (manifest link handled by the plugin; add `theme-color`)
- Test: `src/app/__tests__/pwa.test.ts`

`pwaOptions`: `registerType: 'prompt'`, `workbox.navigateFallback: '/index.html'`,
`workbox.navigateFallbackDenylist: [/^\/api\//]`, no `runtimeCaching` entry for `/api`, manifest name "Flagbook",
`display: 'standalone'`, icons `icon-192.png`, `icon-512.png` (also `purpose: 'maskable'`). `registerPwa(onNeedRefresh: () => void): (reload: boolean) => void`
wraps `virtual:pwa-register`. `UpdateBanner` shows `t.pwa.updateReady` ("Có bản mới, tải lại để cập nhật") with a
reload button.

- [ ] **Step 1: Failing tests.** `T-OFF-01 navigate fallback skips /api` (denylist matches `/api/me`, not `/play/1`
  or `/s/x`); `T-OFF-02 no runtime caching for /api`; `T-OFF-03 UpdateBanner shows when a refresh is ready and
  calls reload(true)`.
- [ ] **Step 2:** `pnpm vitest run src/app/__tests__/pwa.test.ts` → FAIL.
- [ ] **Step 3:** Implement (mock `virtual:pwa-register` in the test).
- [ ] **Step 4:** `pnpm test && pnpm build` → pass; `dist/sw.js` exists.
- [ ] **Step 5:** Commit `feat(app): T14.8 installable offline shell [NFR-OFF-01]`.

### Task 14.9: Copy closure and id remap (pure domain)

**Files:**
- Create: `src/domain/copy.ts`
- Test: `src/domain/__tests__/copy.test.ts`

**Interfaces — Produces:**

```ts
export type RecordRef = { kind: 'play' | 'matchup' | 'install'; id: ID };
export interface SpaceRecords { plays: Stored<Play>[]; matchups: Stored<Matchup>[]; installs: Stored<Install>[];
  lineups: Stored<Lineup>[]; athletes: Stored<Athlete>[] }
export function collectClosure(root: RecordRef, src: SpaceRecords): SpaceRecords;
export function findMatch(rec: RecordMeta & { id: ID }, target: (RecordMeta & { id: ID })[]): ID | undefined;
export interface CopyPlan { create: SpaceRecords; reuse: Record<ID, ID>; topMatch?: ID;
  update: SpaceRecords; blocked: { kind: RecordKind; id: ID }[] }
export function planCopy(a: { root: RecordRef; src: SpaceRecords; target: SpaceRecords; targetSpaceId: SpaceId;
  userId: string | undefined; mode: 'new' | 'update'; canWrite: (r: RecordMeta & { kind: RecordKind }) => boolean;
  newId: () => ID; now: number }): CopyPlan;
export function rekeyRecords(recs: SpaceRecords, newId: () => ID, keep?: (id: ID) => boolean):
  { recs: SpaceRecords; idMap: Record<ID, ID> };
```

Closure per spec Copy rules (install → matchups → 2 plays + lineups → athletes). `findMatch`: A matches B when
`A.originId === B.id`, `B.originId === A.id`, or both `originId` equal and defined. `planCopy` `mode: 'new'`: needed
records with a match are reused (mapped), the rest created with new ids, references rewritten, `originId` = source
id, `createdBy` = userId, `spaceId` = target. `mode: 'update'`: top match and matched dependencies the user may write
are overwritten (keeping their ids and `createdBy`), unwritable matches go to `blocked`. `rekeyRecords` gives new ids
to every record whose id fails `keep` (default: keep nanoid-looking ids, i.e. `/^[A-Za-z0-9_-]{21}$/`) and rewrites
all references.

- [ ] **Step 1: Failing tests.** `T-TEAM-10 closure of an install`; `T-TEAM-11 new copy rewrites every reference and
  sets originId`; `T-TEAM-12 reuse a dependency that already has a match`; `T-TEAM-13 match in both directions and
  by shared origin`; `T-TEAM-14 update keeps ids and createdBy of matches`; `T-TEAM-15 update lists unwritable
  matches as blocked and leaves them`; `T-SYNC-30 rekey replaces seed ids and rewrites references` (fast-check:
  after rekey every reference resolves inside the set).
- [ ] **Step 2:** `pnpm vitest run src/domain/__tests__/copy.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS; `pnpm lint` clean (pure layer).
- [ ] **Step 5:** Commit `feat(domain): T14.9 copy closure, origin matching and rekey [FR-TEAM-05]`.

### Task 14.10: Import into the active space

**Files:**
- Modify: `src/lib/io/importData.ts`, `src/features/settings/DataSection.tsx`, `src/i18n/vi.ts`
- Test: `src/lib/io/__tests__/importSpaces.test.ts`

Rules from the spec: import writes through repositories into the active space; in a synced space every record is
re-keyed with `rekeyRecords(…, keep: () => false)`; `replace` is offered only for `local` and personal spaces (the
Settings data section hides it in a team; `importData` throws `ImportModeError` if called with `replace` in a team).
Space kind comes from the `spaces` table (`kind` column); `local` has none.

- [ ] **Step 1: Failing tests.** `T-SYNC-31 import in local merges by id as today`; `T-SYNC-32 import in a synced
  space re-keys everything and queues puts`; `T-SYNC-33 replace in a team throws ImportModeError`;
  `T-SYNC-34 DataSection hides replace in a team`.
- [ ] **Step 2:** `pnpm vitest run src/lib/io src/features/settings` → new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → all pass.
- [ ] **Step 5:** Commit `feat(io): T14.10 import into the active space [FR-IO-02, FR-SYNC-04]`.

### Integration 1 (on master, after both tracks)

### Task 14.I1: Merge, local API in dev and preview, offline check

**Files:**
- Create: `server/dev/vitePlugin.ts`, `e2e/20-offline-shell.spec.ts`, `e2e/21-api-wiring.spec.ts`
- Modify: `vite.config.ts` (add `flagbookApi()`), `playwright.config.ts` (webServer env `FLAGBOOK_TEST_AUTH=1`,
  `FLAGBOOK_PGLITE=memory`), `docs/plan/STATUS.md`, `docs/plan/DECISIONS.md`

`flagbookApi()` adds middleware in `configureServer` and `configurePreviewServer` for `/api/*`: converts the Node
request to a Web `Request`, loads `server/http/app.ts` via `server.ssrLoadModule` in dev (bundled import in
preview), DB = `DATABASE_URL` if set, else PGlite at `.data/pg` (or in-memory when `FLAGBOOK_PGLITE=memory`).

- [ ] **Step 1:** `git merge --no-ff teams-sync/p1-be` then `teams-sync/p1-fe`; resolve nothing by rewriting.
  `pnpm typecheck && pnpm lint && pnpm test` → pass.
- [ ] **Step 2: Failing e2e.** `20-offline-shell`: load `/`, wait for the service worker, go offline
  (`context.setOffline(true)`), reload `/wristband` → the page renders and sample plays are listed.
  `21-api-wiring`: `GET /api/me` → 401 JSON; `POST /api/test/sign-in` then `GET /api/me` → 200 with one personal
  space; deep link `/install` still loads.
- [ ] **Step 3:** Implement the plugin and config.
- [ ] **Step 4:** `pnpm test:e2e` → all specs pass (existing ones included).
- [ ] **Step 5:** Manual, user-side checklist written into STATUS.md (not executed by the agent): create the Neon
  project through the Vercel Marketplace, create a Google OAuth client with redirect
  `https://<domain>/api/auth/callback/google`, set env vars in Vercel, run `pnpm db:migrate` against Neon.
- [ ] **Step 6:** Commit `test(sync): T14.I1 local API wiring and offline shell e2e [NFR-OFF-01, FR-ACC-01]`.

---

## Phase 2 — Sync

### BE track (branch `teams-sync/p2-be`)

### Task 14.11: Push

**Files:**
- Create: `server/sync/push.ts`, `server/sync/validate.ts`, `server/sync/routes.ts`
- Test: `server/sync/__tests__/push.test.ts`

**Interfaces — Produces:** `pushChanges(db: Db, user: SessionUser, body: PushRequest): Promise<PushResponse>`;
`validateRecord(kind, data, schemaVersion): { ok: true; data } | { ok: false }` (runs `migrateRecord` from
`src/domain/recordMigrations` then the matching Zod schema from `src/lib/io/schemas.ts`; `settings` uses a schema of the five
space keys); `refsOf(kind, data): ID[]`.

Per change, in one transaction per change: membership (`not-member`), id in another space (`id-taken`), write right
via `canWriteRecord` (`forbidden`), validation (`invalid`), references exist and are not tombstones in the same space
(`missing-ref`), then `baseVersion` check: stored version ≠ baseVersion → `stale` with `current`; stored tombstone and
op `put` → `deleted` with `current`; op `delete` of a record whose version ≠ baseVersion → `stale`. Accepted writes
set `version = nextVersion()`, `updated_by`, and on insert `created_by`, `origin_id`. Request-level: client
`schemaVersion` < server `SCHEMA_VERSION` → 426 `update-required`; > 200 changes → 413.

- [ ] **Step 1: Failing tests.** `T-SYNC-40 new record accepted with a version`; `T-SYNC-41 versions increase across
  spaces`; `T-SYNC-42 stale baseVersion rejected with current`; `T-SYNC-43 put on a tombstone → deleted`;
  `T-SYNC-44 delete of an edited record → stale`; `T-SYNC-45 id in another space → id-taken`; `T-SYNC-46 not a
  member → not-member`; `T-SYNC-47 invalid play → invalid`; `T-SYNC-48 matchup pointing at a missing play →
  missing-ref`; `T-SYNC-49 old client schemaVersion → 426`; `T-SYNC-50 201 changes → 413`; `T-SYNC-51 a v2 play
  from a current client is stored migrated`.
- [ ] **Step 2:** `pnpm vitest run server/sync` → FAIL.
- [ ] **Step 3:** Implement and register `API.push`.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.11 sync push with version checks [FR-SYNC-05]`.

### Task 14.12: Pull

**Files:**
- Create: `server/sync/pull.ts`; Modify: `server/sync/routes.ts`
- Test: `server/sync/__tests__/pull.test.ts`

**Interfaces — Produces:** `pullChanges(db: Db, user: SessionUser, body: PullRequest): Promise<PullResponse>`.
Returns the user's non-deleted spaces with role; records of those spaces with `version > cursor` (missing cursor = 0),
tombstones included, ordered by version, at most 500 in total; `cursors` advanced to the last version returned per
space; `hasMore` when more remain. Records newer than the client's `schemaVersion` are never sent down-migrated; the
client handles them (Task 14.14).

- [ ] **Step 1: Failing tests.** `T-SYNC-55 pull from zero returns everything in version order`; `T-SYNC-56 cursor
  skips seen records`; `T-SYNC-57 tombstones are returned`; `T-SYNC-58 paging: 650 records → 500 + hasMore, then
  150`; `T-SYNC-59 spaces of other users never leak`; `T-SYNC-60 a deleted space is not listed`.
- [ ] **Step 2:** `pnpm vitest run server/sync/__tests__/pull.test.ts` → FAIL.
- [ ] **Step 3:** Implement and register `API.pull`.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.12 sync pull with cursors [FR-SYNC-06]`.

### FE track (branch `teams-sync/p2-fe`)

### Task 14.13: API client, session, sign-in / sign-out UI

**Files:**
- Create: `src/sync/apiClient.ts`, `src/sync/session.ts`, `src/app/AccountMenu.tsx`,
  `src/sync/__tests__/fakeApi.ts`
- Modify: `src/app/Layout.tsx`, `src/i18n/vi.ts`, `src/db/schema.ts` (none; `syncMeta` exists)
- Test: `src/sync/__tests__/session.test.ts`, `src/app/__tests__/AccountMenu.test.tsx`

**Interfaces — Produces:**

```ts
export interface ApiClient { me(): Promise<MeResponse | null>; push(b: PushRequest): Promise<PushResponse>;
  pull(b: PullRequest): Promise<PullResponse>; /* teams and shares added in later tasks */ }
export class ApiHttpError extends Error { status: number; code: ApiErrorCode }
export class OfflineError extends Error {}
export function createApiClient(fetchImpl?: typeof fetch): ApiClient;
// session
export type SessionState = { status: 'unknown' } | { status: 'signed-out' }
  | { status: 'signed-in'; user: SessionUser; spaces: SpaceInfo[]; offline: boolean };
export function useSession(): SessionState;
export function refreshSession(api: ApiClient): Promise<SessionState>;
export function signIn(): Promise<void>;      // better-auth/client signIn.social({provider:'google', callbackURL})
export function createFakeApi(opts?: { user?: SessionUser }): ApiClient & { state: FakeServerState };
```

`refreshSession`: `me()` → signed-in, snapshot `{user, spaces}` saved to `syncMeta` key `session`; 401 → signed-out;
`OfflineError` → the saved snapshot with `offline: true`, or signed-out if none. Spaces from `me()` are written to
the Dexie `spaces` table. `createFakeApi` implements push / pull with the same version rules as Task 14.11 in
memory (single user; teams are added in Task 14.20). `AccountMenu`: signed-out → "Đăng nhập bằng Google";
signed-in → avatar, name, "Đăng xuất".

- [ ] **Step 1: Failing tests.** `T-ACC-10 401 → signed-out`; `T-ACC-11 me → signed-in and snapshot saved`;
  `T-ACC-12 offline at start with a snapshot → signed-in offline, no data deleted` (Review Focus 2);
  `T-ACC-13 AccountMenu shows sign-in when signed out`; `T-ACC-14 fake API rejects a stale baseVersion` (keeps the
  fake honest against the contract).
- [ ] **Step 2:** `pnpm vitest run src/sync src/app` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(sync): T14.13 API client, session and account menu [FR-ACC-01, FR-ACC-03]`.

### Task 14.14: Sync engine

**Files:**
- Create: `src/sync/engine.ts`, `src/sync/applyPull.ts`, `src/sync/conflicts.ts`
- Test: `src/sync/__tests__/engine.test.ts`

**Interfaces — Produces:**

```ts
export type SyncOutcome = { ok: true; pushed: number; pulled: number; conflicts: number }
  | { ok: false; reason: 'offline' | 'signed-out' | 'update-required' | 'error'; message?: string };
export interface SyncEngine { syncNow(): Promise<SyncOutcome> }
export function createSyncEngine(deps: { api: ApiClient; now: () => number; newId: () => ID;
  notify: (n: SyncNotice) => void }): SyncEngine;
export type SyncNotice = { kind: 'conflict-copy' | 'own-copy' | 'rejected' | 'space-removed' | 'update-required';
  names: string[] };
```

`syncNow`: push the outbox in batches of 200 (skip rows whose record has `syncError`), then pull until
`!hasMore`. Accepted → set record `version`, delete outbox row. Rejections per spec: `stale`/`deleted` on a put →
`conflicts.ts` saves the local version as a new record (new id, `name + ' (xung đột)'`, `baseVersion: null`) and
lets the pull restore the original id; `stale` on a delete → drop the row; `forbidden` on an existing record →
copy into the personal space as `name + ' (bản của tôi)'`; `forbidden`/`invalid`/`missing-ref` on a new record →
set `syncError`, keep it; `id-taken` → `rekeyRecords` for that record and its referrers, re-queue; 426 →
`update-required` outcome, outbox kept. `applyPull` writes server records (tombstone → local delete without
queueing), skips a record whose `schemaVersion` > client `SCHEMA_VERSION` (notice `update-required`), stores pages
without reference checks, removes local data and outbox of spaces no longer listed (notice `space-removed`),
saves cursors in `syncMeta`.

- [ ] **Step 1: Failing tests** (all against `createFakeApi`): `T-SYNC-70 push then pull round-trip sets versions`;
  `T-SYNC-71 stale edit becomes a "(xung đột)" copy and the original returns from the server`;
  `T-SYNC-72 edit of a record deleted elsewhere survives as a copy`; `T-SYNC-73 delete of an edited record is
  dropped and the record comes back`; `T-SYNC-74 rejected new record keeps syncError and is not pushed again`;
  `T-SYNC-75 id-taken re-keys and pushes again`; `T-SYNC-76 update-required keeps the outbox`;
  `T-SYNC-77 newer schemaVersion record is not stored`; `T-SYNC-78 pages with a matchup before its plays all land`
  (Review Focus 4); `T-SYNC-79 a space missing from pull is removed locally with a notice`;
  `T-SYNC-80 pulled tombstone deletes locally and queues nothing`.
- [ ] **Step 2:** `pnpm vitest run src/sync/__tests__/engine.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same → PASS; `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(sync): T14.14 sync engine with no-loss conflicts [FR-SYNC-05, FR-SYNC-06, FR-SYNC-07]`.

### Task 14.15: Triggers, single flight, status indicator

**Files:**
- Create: `src/sync/scheduler.ts`, `src/store/syncStore.ts`, `src/app/SyncStatus.tsx`, `src/app/SyncNotices.tsx`
- Modify: `src/app/Layout.tsx`, `src/app/App.tsx` (start the scheduler when signed in), `src/db/outbox.ts` (emit
  "local write" events), `src/i18n/vi.ts`
- Test: `src/sync/__tests__/scheduler.test.ts`, `src/app/__tests__/SyncStatus.test.tsx`

**Interfaces — Produces:** `startSyncScheduler(engine: SyncEngine, env: { now, setTimeout, clearTimeout, document,
window, locks?: LockManager }): () => void`; `useSyncStatus(): { state: 'synced' | 'syncing' | 'offline' | 'error';
pending: number; lastSyncAt?: number }`.

Triggers exactly as Global Constraints. Single flight: `navigator.locks.request('flagbook-sync', …)` when available,
else an in-tab promise; a trigger during a run schedules one follow-up run. Status labels: "Đã đồng bộ",
"Đang đồng bộ", "Offline · N thay đổi chờ", "Lỗi đồng bộ". `SyncNotices` turns `SyncNotice` into toasts naming the
records.

- [ ] **Step 1: Failing tests** (fake timers): `T-SYNC-85 start, online and sign-in trigger`; `T-SYNC-86 focus
  triggers only after 60 s`; `T-SYNC-87 writes debounce to one run 3 s after the last`; `T-SYNC-88 every 5 min
  while visible, never while hidden`; `T-SYNC-89 concurrent triggers run once plus one follow-up` (Review Focus 5,
  with a fake LockManager shared by two schedulers); `T-SYNC-90 status shows pending count offline`.
- [ ] **Step 2:** `pnpm vitest run src/sync/__tests__/scheduler.test.ts src/app` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(sync): T14.15 sync triggers and status indicator [FR-SYNC-08]`.

### Task 14.16: First sign-in on a device, sign-out

**Files:**
- Create: `src/sync/firstSignIn.ts`, `src/sync/signOut.ts`, `src/app/MergeLocalDialog.tsx`
- Modify: `src/db/seed/seed.ts` (export `isUnchangedSample(rec): boolean`), `src/app/App.tsx`, `src/i18n/vi.ts`
- Test: `src/sync/__tests__/firstSignIn.test.ts`

**Interfaces — Produces:** `migrateLocalToPersonal(a: { api: ApiClient; personalSpaceId: SpaceId; choice?:
'merge' | 'drop' }): Promise<'moved' | 'needs-choice' | 'merged' | 'dropped' | 'nothing'>`;
`signOut(a: { api: ApiClient; dropUnpushed: boolean }): Promise<'done' | 'has-unpushed'>`.

Order per spec: mark unchanged samples (`isUnchangedSample` compares id and content with the current seed set)
before any re-key; pull the personal space; empty → re-key non-nanoid ids, move every `local` record (samples
included) to the personal space, queue puts → `moved`; non-empty and no choice → `needs-choice` (dialog
"Gộp dữ liệu trên máy này vào tài khoản" / "Bỏ dữ liệu trên máy này"); merge skips unchanged samples, re-keys
everything else (`keep: () => false`), queues puts. Afterwards the active space is the personal space. Sign-out:
push first; unpushed rows left → `has-unpushed` unless `dropUnpushed`; then delete every synced-space record,
outbox row, `spaces` row, `syncMeta` session; active space `local` (empty; seeding runs again on next start only if
the device row has no `seedVersion` — it keeps it, so nothing is re-seeded).

- [ ] **Step 1: Failing tests.** `T-ACC-20 empty account: local records move with new ids, references intact`;
  `T-ACC-21 second device asks`; `T-ACC-22 merge skips unchanged samples and keeps an edited sample`;
  `T-ACC-23 drop leaves the account untouched`; `T-ACC-24 sign-out with unpushed changes asks first`;
  `T-ACC-25 sign-out removes synced data and returns to local`; `T-ACC-26 seed never writes into a synced space`.
- [ ] **Step 2:** `pnpm vitest run src/sync/__tests__/firstSignIn.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(sync): T14.16 first sign-in migration and sign-out [FR-ACC-02, FR-SYNC-02]`.

### Integration 2 (on master)

### Task 14.I2: Sync end to end

**Files:**
- Create: `e2e/22-sync.spec.ts`; Modify: `docs/plan/DECISIONS.md` (D-72 sync rules as built), `docs/plan/STATUS.md`

- [ ] **Step 1:** Merge `teams-sync/p2-be`, `teams-sync/p2-fe` (`--no-ff`); `pnpm typecheck && pnpm lint && pnpm test`.
- [ ] **Step 2: Failing e2e** (two browser contexts A and B, same test user via `/api/test/sign-in`):
  first sign-in on A moves the sample plays into "Của tôi"; B signs in and sees them after a sync; A renames a play
  → B shows the new name after focus; A goes offline, edits, status shows "Offline · 1 thay đổi chờ", back online →
  B gets it; A and B edit the same play offline, both come online → one of them gains a "(xung đột)" copy and no
  edit is lost.
- [ ] **Step 3:** Fix what the real server reveals (each fix with a unit test first in the owning module).
- [ ] **Step 4:** `pnpm test:e2e` → all pass.
- [ ] **Step 5:** Commit `test(sync): T14.I2 two-device sync e2e [FR-SYNC-05..08]`.

---

## Phase 3 — Teams

### BE track (branch `teams-sync/p3-be`)

### Task 14.17: Teams and members

**Files:**
- Create: `server/teams/teams.ts`, `server/teams/members.ts`, `server/teams/routes.ts`
- Test: `server/teams/__tests__/teams.test.ts`

Routes `createTeam` (201, creator becomes owner), `renameTeam` (owner), `deleteTeam` (owner; sets
`deleted_at`, revokes the team's shares), `members` (any member), `removeMember` (owner; not the owner),
`leave` (member; the owner gets 409 `conflict`). Name 1–60 chars, trimmed.

- [ ] **Step 1: Failing tests.** `T-TEAM-20 create makes me owner`; `T-TEAM-21 member cannot rename or delete`;
  `T-TEAM-22 delete hides the team from pull and revokes shares`; `T-TEAM-23 owner removes a member, member loses
  access`; `T-TEAM-24 owner cannot leave`; `T-TEAM-25 non-member gets 404 for members list`.
- [ ] **Step 2:** `pnpm vitest run server/teams` → FAIL.
- [ ] **Step 3:** Implement and register.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.17 teams and members [FR-TEAM-01, FR-TEAM-02]`.

### Task 14.18: Invite links

**Files:**
- Create: `server/teams/invites.ts`; Modify: `server/teams/routes.ts`
- Test: `server/teams/__tests__/invites.test.ts`

Create (owner): token = 32 random bytes base64url, store SHA-256 hex, `expires_at = now + 7 days`, response
`InviteInfo` with `url = <origin>/join/<token>` (the only time the token leaves the server). Preview (signed in):
`InvitePreview`. Accept: expired or revoked → 410 `gone`; already a member → 200 no change; else membership
`member`, `uses += 1`.

- [ ] **Step 1: Failing tests.** `T-TEAM-30 token stored hashed, never returned by list`; `T-TEAM-31 accept joins as
  member`; `T-TEAM-32 accept after 7 days → 410`; `T-TEAM-33 revoked → 410`; `T-TEAM-34 accept twice is
  idempotent and counts once`; `T-TEAM-35 a member cannot create invites`.
- [ ] **Step 2:** `pnpm vitest run server/teams/__tests__/invites.test.ts` → FAIL.
- [ ] **Step 3:** Implement and register.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.18 invite links [FR-TEAM-03]`.

### Task 14.19: Team write rights in push

**Files:**
- Modify: `server/sync/push.ts`
- Test: `server/sync/__tests__/pushTeam.test.ts`

- [ ] **Step 1: Failing tests.** `T-TEAM-40 member edits own team play`; `T-TEAM-41 member edit of another's play →
  forbidden with current`; `T-TEAM-42 owner edits anyone's play`; `T-TEAM-43 member delete of another's play →
  forbidden`; `T-TEAM-44 member settings write → forbidden, owner allowed`; `T-TEAM-45 write to a deleted team →
  not-member`; `T-TEAM-46 createdBy cannot be spoofed by the client` (stored `created_by` is the session user).
- [ ] **Step 2:** `pnpm vitest run server/sync/__tests__/pushTeam.test.ts` → FAIL (or partly pass; every failing
  one must fail for the missing rule).
- [ ] **Step 3:** Implement using `canWriteRecord` with the stored `created_by`.
- [ ] **Step 4:** `pnpm vitest run server` → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.19 team write rights on push [FR-TEAM-04]`.

### FE track (branch `teams-sync/p3-fe`)

### Task 14.20: Space switcher, team page, join page

**Files:**
- Create: `src/app/SpaceSwitcher.tsx`, `src/features/team/TeamPage.tsx`, `src/features/team/JoinPage.tsx`,
  `src/features/team/CreateTeamDialog.tsx`
- Modify: `src/sync/apiClient.ts` (team and invite calls), `src/sync/__tests__/fakeApi.ts` (teams, members,
  invites, team rights via `canWriteRecord`), `src/app/router.tsx` (`team/:id`, `join/:token`), `src/app/Layout.tsx`,
  `src/i18n/vi.ts`
- Test: `src/features/team/__tests__/team.test.tsx`, `src/app/__tests__/SpaceSwitcher.test.tsx`

Switcher lists "Máy này" (`local`, only when signed out), "Của tôi", then teams; choosing one calls
`setActiveSpaceId` and every page re-queries. Team page per spec (members with avatar and role, "Tạo link mời" with
copy button, active links with revoke, remove member, leave, rename, delete with name confirmation, my shares
section placeholder filled in Task 14.24). Join page: signed out → "Đăng nhập để tham gia"; signed in → preview
"Tham gia <tên đội>" → accept → sync → active space = team. After create / accept, the engine syncs so the space
appears.

- [ ] **Step 1: Failing tests.** `T-TEAM-50 switching space changes the playbook list`; `T-TEAM-51 create team
  becomes active`; `T-TEAM-52 owner sees invite controls, member does not`; `T-TEAM-53 delete asks for the team
  name`; `T-TEAM-54 join page accepts and activates the team`; `T-TEAM-55 expired invite shows the gone message`.
- [ ] **Step 2:** `pnpm vitest run src/features/team src/app` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(team): T14.20 space switcher, team and join pages [FR-TEAM-01..03]`.

### Task 14.21: Read-only team records

**Files:**
- Create: `src/db/permissions.ts` (`useCanWrite(rec)`, `canWriteLocal(rec)` using `canWriteRecord`, the session
  user and the `spaces` table)
- Modify: `src/features/editor/EditorPage.tsx`, `src/store/editorStore.ts`, `src/features/matchup/MatchupPage.tsx`,
  `src/features/install/InstallDetailPage.tsx`, `src/features/playbook/DeletePlayDialog.tsx`,
  `src/db/repos/cascade.ts`, `src/i18n/vi.ts`
- Test: `src/features/editor/__tests__/readOnly.test.tsx`, `src/db/__tests__/cascadeTeam.test.ts`

Editor opened on a record the user may not write: banner "Play của <tên> — Nhân bản về của tôi để sửa" with the
copy-out button (wired in Task 14.22), drawing tools disabled, autosave off (no repo write reaches Dexie). Matchup:
playback works, save controls disabled. `deletePlay` in a team throws `PlayInUseError` with `blockedByOthers: true`
for a non-owner when any dependent matchup / install is not writable; the dialog explains it. In a team the Settings
page's space sections (field, presets, tuning) are read-only for members (server rule: settings are owner-only).

- [ ] **Step 1: Failing tests.** `T-TEAM-60 read-only editor shows the banner and never writes` (spy on
  `playsRepo.put`); `T-TEAM-61 member's own team play is editable`; `T-TEAM-62 matchup playback runs, save
  disabled`; `T-TEAM-63 non-owner delete blocked when another member's matchup uses the play`;
  `T-TEAM-64 owner delete cascades`; `T-TEAM-65 in a team, a member sees the field, presets and tuning settings
  read-only; the owner can change them`.
- [ ] **Step 2:** `pnpm vitest run src/features/editor src/db` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(team): T14.21 read-only team records and guarded delete [FR-TEAM-04]`.

### Task 14.22: Copy in and out

**Files:**
- Create: `src/db/repos/copy.ts` (`loadSpaceRecords(spaceId)`, `applyCopyPlan(plan)` in one transaction, queuing
  outbox), `src/features/team/CopyToTeamDialog.tsx`, `src/features/team/CopyOutButton.tsx`
- Modify: `src/features/playbook/PlayCard.tsx`, `src/features/playbook/MatchupList.tsx`,
  `src/features/install/InstallDetailPage.tsx`, `src/features/editor/EditorPage.tsx` (banner button),
  `src/i18n/vi.ts`
- Test: `src/features/team/__tests__/copy.test.tsx`, `src/db/__tests__/copyRepo.test.ts`

"Đưa vào đội" (in personal space, when the user has teams): pick a team; if `planCopy` finds a top match the user
may write, ask "Cập nhật bản trong đội" / "Thêm bản mới"; after an update, a notice lists `blocked` records.
"Nhân bản về của tôi" (in a team): copy into the personal space, `mode: 'new'`, then open the copy.

- [ ] **Step 1: Failing tests.** `T-TEAM-70 copy a play into a team`; `T-TEAM-71 copy an install brings matchups,
  plays, lineups, athletes`; `T-TEAM-72 second copy of the same origin asks update or new`; `T-TEAM-73 update
  overwrites the team copy and lists blocked dependencies`; `T-TEAM-74 copy out then back in is recognised as the
  same play`; `T-TEAM-75 applyCopyPlan queues every created record`.
- [ ] **Step 2:** `pnpm vitest run src/features/team src/db/__tests__/copyRepo.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(team): T14.22 copy into the team and back out [FR-TEAM-05, FR-TEAM-06]`.

### Integration 3 (on master)

### Task 14.I3: Teams end to end

**Files:**
- Create: `e2e/23-teams.spec.ts`; Modify: `docs/plan/DECISIONS.md` (D-73), `docs/plan/STATUS.md`

- [ ] **Step 1:** Merge `teams-sync/p3-be`, `teams-sync/p3-fe`; `pnpm typecheck && pnpm lint && pnpm test`.
- [ ] **Step 2: Failing e2e** (owner context, member context): owner creates a team and an invite link; member
  opens `/join/<token>`, joins, sees the team; owner copies a play in; member sees it read-only with the banner;
  member's direct `fetch('/api/sync/push')` editing it gets `forbidden`; member copies it out, edits, copies back in
  as new; owner removes the member → member's client drops the team after its next sync, with a notice.
- [ ] **Step 3:** Fix what the real server reveals (unit test first in the owning module).
- [ ] **Step 4:** `pnpm test:e2e` → all pass.
- [ ] **Step 5:** Commit `test(team): T14.I3 owner and member e2e [FR-TEAM-01..06]`.

---

## Phase 4 — Share links

### BE track (branch `teams-sync/p4-be`)

### Task 14.23: Shares and the public view

**Files:**
- Create: `server/shares/shares.ts`, `server/shares/publicShare.ts`, `server/shares/routes.ts`
- Test: `server/shares/__tests__/shares.test.ts`, `server/shares/__tests__/publicShare.test.ts`

**Interfaces — Produces:** `toPublicShare(share, recs: { plays; matchups; install; settings }): PublicShare`.

Create (member of the space; every record id in that space; `kind: 'install'` → exactly one install id) → 201
`ShareInfo`. List mine → my non-revoked shares. Revoke → creator or space owner. Public read (no auth): revoked,
unknown, or team deleted → 404; else load live records (deleted ones drop out), for an install also its matchups and
their plays, and build the response with `toPublicShare`. Allow-list per spec: play fields copied by name from the
`Play` type; matchup fields `id, schemaVersion, name, offensePlayId, offenseFlipped, defensePlayId, defenseFlip,
anticipation, ballSpot, seed, noise, notes, createdAt, updatedAt`; install fields `id, name, items (id, matchupId,
order, coachNote), …` without lineups; field = `{ fields, defaultFormat }`. A share keeps working when its creator
leaves.

- [ ] **Step 1: Failing tests.** `T-SHR-01 create a plays share and read it signed out`; `T-SHR-02 install share
  includes its matchups and plays`; `T-SHR-03 privacy: install with named athletes, lineups and overrides → the
  serialized response contains no athlete name, no "stats", no lineup id, no "overrides", "presets", "tuning",
  "routePriors"` (exact spec test); `T-SHR-04 deleted play drops out`; `T-SHR-05 revoked → 404`;
  `T-SHR-06 member cannot revoke another member's share, owner can`; `T-SHR-07 creator leaves, share still
  works`; `T-SHR-08 team deleted → 404`; `T-SHR-09 ids from another space → 403`.
- [ ] **Step 2:** `pnpm vitest run server/shares` → FAIL.
- [ ] **Step 3:** Implement and register.
- [ ] **Step 4:** Same → PASS.
- [ ] **Step 5:** Commit `feat(server): T14.23 share links with an allow-listed public view [FR-SHR-01..04]`.

### FE track (branch `teams-sync/p4-fe`)

### Task 14.24: Share dialog and my shares

**Files:**
- Create: `src/features/share/ShareDialog.tsx`, `src/features/share/MySharesList.tsx`
- Modify: `src/sync/apiClient.ts`, `src/sync/__tests__/fakeApi.ts`, `src/features/playbook/PlaybookPage.tsx`
  (multi-select → "Chia sẻ link"), `src/features/install/InstallDetailPage.tsx`, `src/features/team/TeamPage.tsx`,
  `src/features/settings/SettingsPage.tsx`, `src/i18n/vi.ts`
- Test: `src/features/share/__tests__/shareDialog.test.tsx`

Only in synced spaces and online (otherwise the button explains "Cần đăng nhập và có mạng"). Dialog: title field,
the note "Ghi chú sẽ hiện trong link", "Tạo link", then the URL with copy. Lists show title, date, revoke.

- [ ] **Step 1: Failing tests.** `T-SHR-10 create from selected plays shows a copyable URL`; `T-SHR-11 dialog shows
  the notes warning`; `T-SHR-12 hidden in the local space`; `T-SHR-13 revoke removes it from the list`.
- [ ] **Step 2:** `pnpm vitest run src/features/share` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(share): T14.24 share dialog and share lists [FR-SHR-01, FR-SHR-03]`.

### Task 14.25: Public viewer without local storage

**Files:**
- Create: `src/features/share/SharePage.tsx`, `src/features/share/publicBundle.ts`,
  `src/features/install/PlayView.tsx` (moved out of `PresentPage.tsx`, behaviour unchanged)
- Modify: `src/features/install/PresentPage.tsx` (import `PlayView`), `src/app/router.tsx` (top-level `s/:id`
  outside `Layout`), `src/app/App.tsx` (skip `bootstrap()` and the sync scheduler when the path
  starts with `/s/`), `src/i18n/vi.ts`
- Test: `src/features/share/__tests__/sharePage.test.tsx`

**Interfaces — Produces:** `publicSnapshot(share: PublicShare): DbSnapshot` (default settings with `fields` /
`defaultFormat` from the share, no lineups, no athletes); `publicMatchups(share): { matchup; offense; defense }[]`
in install item order.

Plays share: a grid of read-only `FieldSvg` diagrams with names. Install share: the present-mode slides using
`PlayView` with `publicSnapshot`. Revoked / unknown → "Link không còn hiệu lực". Nothing reads or writes Dexie.

- [ ] **Step 1: Failing tests.** `T-SHR-20 plays share renders every play name`; `T-SHR-21 install share plays the
  first matchup with default presets`; `T-SHR-22 gone link message`; `T-SHR-23 /s/ path does not open the
  flagbook DB` (spy on `getDb` / `bootstrap`; Review Focus 1); `T-SHR-24 PresentPage unchanged` (existing present
  tests pass).
- [ ] **Step 2:** `pnpm vitest run src/features/share src/features/install` → new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` → pass.
- [ ] **Step 5:** Commit `feat(share): T14.25 public read-only viewer [FR-SHR-02, FR-SHR-04]`.

### Integration 4 (on master, final)

### Task 14.I4: Share end to end, deploy, docs, final review

**Files:**
- Create: `e2e/24-share.spec.ts`; Modify: `docs/plan/DECISIONS.md` (D-74), `docs/SRS.md` (mark FR-ACC/TEAM/SYNC/SHR
  done), `docs/plan/STATUS.md`, `README.md` (env vars, `pnpm db:migrate`)

- [ ] **Step 1:** Merge `teams-sync/p4-be`, `teams-sync/p4-fe`; `pnpm typecheck && pnpm lint && pnpm test`.
- [ ] **Step 2: Failing e2e.** Member creates an install share; a fresh context with no cookies opens `/s/<id>`:
  slides play, no sign-in prompt, `await indexedDB.databases()` has no `flagbook` entry (Review Focus 1), the page
  HTML and the `/api/shares/<id>` response contain no athlete name; owner revokes → the viewer shows the gone
  message on reload.
- [ ] **Step 3:** Fix what it reveals (unit test first).
- [ ] **Step 4:** `pnpm test:e2e` → all pass; `pnpm build` → pass.
- [ ] **Step 5:** Deploy checklist for the user in STATUS.md (user runs it): env vars set, `pnpm db:migrate` against
  Neon, push to master, then on production: sign in with Google, create a team, open an invite on a second account,
  open a share link in a private window.
- [ ] **Step 6:** Commit `test(share): T14.I4 public share e2e and deploy notes [FR-SHR-01..04]`.
- [ ] **Step 7:** Whole-branch review (fresh reviewer, most capable model) against the spec and this plan's Review
  Focus; one fix pass, each fix RED → GREEN.
