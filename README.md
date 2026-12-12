# Flagbook

A personal web app to **draw, save, combine and animate flag football plays** (offense vs defense).
It runs in the browser and works offline without an account or analytics: data lives in IndexedDB and can be
backed up as JSON. An optional backend (one Vercel function on Neon Postgres, Google sign-in) adds sync between
devices, teams and read-only share links.

UI language: Vietnamese (football terms in English). Default rules: NFL FLAG 5v5.

## What it does

- **Editor** (`/play/new`, `/play/:id`) — place players, draw routes (click break points, Enter to finish,
  Shift locks 45°, Alt disables the 0.5 yd snap), pick from a 15-route tree, QB drop and read order,
  pre-snap motion, option routes, route delays. Defense: ghost offense, man / zone / rush tools, leverage,
  "Tự căn" auto-align, pattern-match rules. Flip (F), undo/redo (Ctrl+Z / Ctrl+Shift+Z), auto-save,
  warnings panel, "Chạy thử" offense-only preview, PNG export.
- **Matchup** (`/matchup/:id`) — one offense + one defense of the same format, animated by a
  deterministic simulation engine where every player reacts only to what it can see (delayed by its
  reaction time). Flip offense, auto defense flip, ball spot, seed, noise, anticipation slider (above 0.5 =
  "oracle"), per-player Kém / TB / Hay or custom stats, lineups, overlays (planned routes, trails, zones,
  man lines, ball path, separation, perception debug, QB eyes), result panel, 50-run Monte Carlo in a Web
  Worker, random-defense training mode.
- **Playbook** (`/`) — filterable grid of play thumbnails, matchup list, duplicate / delete (with cascade
  warning) / create matchup, multi-select JSON export.
- **Install** (`/install`) — playlists of matchups with coach notes, drag to reorder, fullscreen present
  mode (← → items, Space play, N notes, L loop), JSON bundle and PDF export.
- **Suggest** (`/suggest`) — top-5 plays against a given play, ranked by tags then simulation, with numeric
  reasons.
- **Roster** (`/roster`) — athletes with stats and lineups by side + format.
- **Settings** (`/settings`) — field rules per format, stat presets, every engine tuning parameter,
  benchmark, JSON import/export (merge or replace), theme.
- **Account, teams, share links** (optional, needs the backend) — "Đăng nhập bằng Google" syncs "Của tôi"
  across devices; teams with invite links (`/join/<token>`), owner / member rights, "Đưa vào đội" / "Nhân bản
  về của tôi"; "Chia sẻ link" makes a read-only link (`/s/<id>`) to plays or an install that anyone can open
  without an account. Links never carry athlete names, lineups or stats.

Press `?` anywhere for the keyboard shortcut sheet.

## Requirements

Node 22, pnpm 9 (`corepack enable pnpm` or `corepack prepare pnpm@9.15.9 --activate`).

## Run

```bash
pnpm install
```

```bash
pnpm dev
```

Opens on http://localhost:5173. The first open seeds default settings and six sample 5v5 plays
(Trips Flood, Mesh, Smash, Cover 1, Cover 2, Cover 3).

## Develop, test, build

| Command | Does |
| --- | --- |
| `pnpm dev` | Vite dev server |
| `pnpm typecheck` | `tsc --noEmit` (strict) |
| `pnpm lint` | ESLint (incl. architecture rules) + Prettier check |
| `pnpm test` | Vitest unit + DB tests (fake-indexeddb) |
| `pnpm test -- --coverage` | with coverage (domain/engine ≥ 80 %) |
| `pnpm test:e2e` | Playwright E2E on Chromium and WebKit (`pnpm exec playwright install chromium webkit` once) |
| `pnpm bench` | engine micro-benchmark (`simulate()` 5v5 budget 20 ms) |
| `pnpm benchmark [runs]` | tuning benchmark: % complete for every seed offense × defense pair |
| `pnpm build` | type-check + production build into `dist/`, then the API bundle `api/_bundle/app.mjs` |
| `pnpm preview` | serve the production build (with `/api/*`) |
| `pnpm db:migrate` | apply `server/db/migrations` to the database in `DATABASE_URL` |
| `pnpm db:generate` | drizzle-kit: write a new migration after changing `server/db/schema.ts` |

## Backend (optional)

The app works without it. With it, `/api/*` is one Vercel function (`api/index.ts`, reached through a `vercel.json` rewrite of `/api/(.*)`; code in `server/`):
Neon Postgres through Drizzle, Better Auth with Google. `pnpm dev` and `pnpm preview` serve the same API from
Vite; without `DATABASE_URL` they use a local PGlite database in `.data/pg`.

Environment variables (see `.env.example`; set them in Vercel for Production and Preview):

| Variable | Used for |
| --- | --- |
| `DATABASE_URL` | Neon Postgres connection string (pooled) |
| `BETTER_AUTH_SECRET` | random secret that signs sessions |
| `BETTER_AUTH_URL` | public base URL of the app, e.g. `https://<domain>` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client; redirect URI `https://<domain>/api/auth/callback/google` |
| `FLAGBOOK_TEST_AUTH` | `1` only in local tests: enables the test sign-in (never on in production) |
| `FLAGBOOK_PGLITE` | `memory` only in tests: in-memory PGlite instead of a database |

A production deploy applies new migrations itself: `vercel.json` builds with `scripts/vercel-build.mjs`, which runs
`pnpm db:migrate` after the build when `VERCEL_ENV=production` (a failed migration fails the deploy). Previews never
migrate. To apply them by hand instead:

```bash
DATABASE_URL='<Neon connection string>' pnpm db:migrate
```

The full deploy checklist is in `docs/plan/STATUS.md` ("Checklist deploy").

## Architecture

```
src/domain/    types, field, geometry, flip, numbering, presets, route tree, zones, validation (pure TS)
src/engine/    simulate, world/perception, agents, anticipation, match rules, ball, outcome, rng (pure TS)
src/suggest/   tag + simulation scoring, cache (pure TS)
src/db/        Dexie schema, migrations, repositories, live-query hooks, seed data
src/workers/   sim Web Worker + Comlink client
src/store/     Zustand stores (editor with undo, matchup UI)
src/features/  editor, matchup, playbook, install, roster, settings, suggest, team, share screens
src/api/       API contract shared by client and server
src/sync/      API client, session, sync engine
src/components/field/  FieldSvg, PlayerToken, RoutePath, ZoneShape, Timeline, thumbnails
src/lib/       JSON import/export, PNG/PDF export, auto-save
src/i18n/vi.ts all UI strings
server/        API: HTTP app, auth, Drizzle schema and migrations, sync, teams, shares
api/           Vercel function entry
```

Rules (enforced by ESLint and tests): `domain/`, `engine/`, `suggest/` never import React, Dexie or the
DOM; the engine is pure and deterministic per seed; the UI only draws engine frames; components reach
data only through `src/db`; all coordinates are yards (x right, y downfield, origin = ball on the LOS);
agents never receive the opponent's play (the only exception is the anticipation oracle above 0.5).

Requirements and design: `docs/SRS.md`. Plan, decisions and status: `docs/plan/`.
