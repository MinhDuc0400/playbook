# Wristband Print Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/wristband` page to pick offense plays, lay them out as numbered wristband cells on A1–A6 paper, preview, and export a PDF.

**Architecture:** Pure layout + crop math in `src/features/wristband/*.ts`; a print-only diagram (own SVG, reusing `RoutePath` / `PlayerToken` through `FieldContext` with a `print` flag that drops `dark:` classes); a sheet component laid out in mm; export snapshots each page element with html-to-image into a jsPDF of the chosen size.

**Tech Stack:** React 18, TS strict, Tailwind, Dexie (Settings), Zod, html-to-image, jsPDF, Vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-wristband-print-design.md`

## Global Constraints

- UI text Vietnamese from `src/i18n/vi` (new `wristband` namespace); code/comments English; football terms English.
- Pure math files import no React/DOM/Dexie; data access only through `db/` hooks/repos.
- Commits on master: `feat(wristband): T-WB-<n> <title> [FR-IO-09]`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Paper sizes (mm, portrait W×H): A1 594×841, A2 420×594, A3 297×420, A4 210×297, A5 148×210, A6 105×148. Margin 5 mm.
- Defaults: A6 landscape, 3 cols × 2 rows, number size 'md', names on, cut lines on.
- Export: 300 dpi target, capped so W×H ≤ 16,000,000 px and each side ≤ 16,384 px.
- Crop: pad 1.5 yd; y widened outward to multiples of 5 yd from the LOS; x clamped to the sidelines.

## Review Focus

1. App in dark mode → printed sheet still light (white field, dark tokens/lines). Test in Task 3 and Task 4.
2. A play with motion and an option route → crop includes motion, stem and both branches; M / Z labels drawn. Test in Task 2 and Task 4.
3. A picked play deleted later → dropped from the saved picks without error, numbers close up. Test in Task 5.
4. More plays than cells (7 plays, 3×2) → 2 pages, numbers 1..7 continue across pages. Test in Task 1 and Task 6.
5. Vietnamese play name ("Chéo sâu") → shown with diacritics in the cell (HTML text, not jsPDF text). Test in Task 4.

---

### Task 1: Layout math

**Files:** Create `src/features/wristband/layout.ts`; Test `src/features/wristband/__tests__/layout.test.ts`

**Interfaces — Produces:**
- `type Paper = 'a1'|'a2'|'a3'|'a4'|'a5'|'a6'`; `type NumberSize = 'sm'|'md'|'lg'`
- `interface WristbandLayout { paper: Paper; orientation: 'portrait'|'landscape'; cols: number; rows: number; numberSize: NumberSize; showName: boolean; cutLines: boolean }`
- `DEFAULT_LAYOUT: WristbandLayout`, `PAGE_MARGIN_MM = 5`
- `pageSizeMm(paper, orientation): { w: number; h: number }`
- `cellRectsMm(layout): { x: number; y: number; w: number; h: number }[]` (row-major, inside the margin, equal cells)
- `paginate<T>(items: T[], perPage: number): T[][]` (perPage ≥ 1; [] → [])
- `pixelRatioFor(pageWmm, pageHmm, cssPxPerMm: number): number` — ratio for 300 dpi, reduced to respect the caps.
- `clampLayout(l: WristbandLayout): WristbandLayout` — cols 1..6, rows 1..8.

- [ ] Step 1: tests `T-WB-01 page sizes` (A6 landscape → {w:148,h:105}; A1 portrait → {w:594,h:841}), `T-WB-02 cells` (A6 landscape 3×2 → 6 cells, first {x:5,y:5,w:46,h:47.5}), `T-WB-03 paginate` (7 items / 6 → lengths [6,1]; 0 items → []), `T-WB-04 pixel ratio` (A6 at 3.7795 px/mm → 300 dpi ratio ≈ 3.125; A1 → ratio whose px area ≤ 16e6 and sides ≤ 16384), `T-WB-05 clamp` (cols 0 → 1, rows 99 → 8).
- [ ] Step 2: run `pnpm vitest run src/features/wristband` → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: run → PASS. Commit `feat(wristband): T-WB-1 layout math [FR-IO-09]`.

### Task 2: Diagram crop

**Files:** Create `src/features/wristband/extent.ts`; Test `src/features/wristband/__tests__/extent.test.ts`

**Interfaces — Produces:** `CROP_PAD_YD = 1.5`; `diagramExtent(play: Play, field: FieldConfig): { minX: number; maxX: number; minY: number; maxY: number }` — points = each slot's start + motion path + route path + option stem/vsMan/vsZone (route/option points are absolute per D-08); pad; clamp x to `sidelineBounds(field, DEFAULT_BALL_SPOT)`; `minY = floor(min/5)*5`, `maxY = ceil(max/5)*5`.

- [ ] Step 1: tests `T-WB-06 routes only` (start y −1, route to y 9.2 → minY −5, maxY 15), `T-WB-07 motion and option branches extend the box` (vsZone point x −14 on a 25-yd-wide field → minX clamped to −12.5; motion point counted), `T-WB-08 no actions` (only starts → a box around them on 5-yd lines, minY < maxY).
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: PASS. Commit `T-WB-2 diagram crop`.

### Task 3: Print colours on field pieces

**Files:** Create `src/components/field/printClasses.ts`; Modify `FieldContext.ts` (add `print?: boolean`), `RoutePath.tsx`, `PlayerToken.tsx` (pass every className through `printClass`); Test `src/components/field/__tests__/printClasses.test.tsx`

**Interfaces — Produces:** `printClass(cls: string | undefined, print: boolean | undefined): string | undefined` — drops tokens starting with `dark:` when `print`.

- [ ] Step 1: tests `T-WB-09 printClass` ('text-blue-700 dark:text-blue-300' + true → 'text-blue-700'; + false → unchanged), `T-WB-10 RoutePath and PlayerToken under print have no dark: classes` (render inside `FieldContext.Provider` with `print: true`, `document.documentElement.classList.add('dark')`, assert no element's `class` contains 'dark:').
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS + existing field tests pass. Commit `T-WB-3 print colours`.

### Task 4: Diagram and sheet components

**Files:** Create `src/features/wristband/WristbandDiagram.tsx`, `WristbandSheet.tsx`; Test `src/features/wristband/__tests__/WristbandSheet.test.tsx`

**Interfaces:**
- Consumes: Task 1 `cellRectsMm`, `paginate`, `pageSizeMm`; Task 2 `diagramExtent`; Task 3 `print` context.
- Produces: `WristbandDiagram({ play, field, widthPx, heightPx })` — own `<svg>` white background, `fitViewport` on the extent, horizontal lines every 5 yd (`data-testid="wb-yard-line"`, LOS `wb-los` thicker), then per slot motion (zigzag), route (`RoutePath variant="route"` from motion end, with `smooth`), option stem + `option-man` / `option-zone`, then `PlayerToken`s; wrapped in `FieldContext.Provider` with `print: true` and `ballSpot: DEFAULT_BALL_SPOT`.
- Produces: `WristbandSheet({ plays: Play[]; layout; fields: Settings['fields']; scale?: number })` — pages as `<div data-testid="wb-page">` sized in mm (`width: ${w}mm`), white, `color-scheme: light`; each cell `data-testid="wb-cell"` shows number (`wb-number`, font mm by size sm 4 / md 6 / lg 9), name (`wb-name`, hidden when `showName` false), diagram; dashed grey cut lines when `cutLines`. Numbers continue across pages. `scale` applies a CSS transform for preview only.

- [ ] Step 1: tests `T-WB-11 numbering across pages` (7 plays, 3×2 → 2 `wb-page`, numbers '1'..'7'), `T-WB-12 Vietnamese name shown` ('Chéo sâu' in `wb-name`), `T-WB-13 showName off hides names`, `T-WB-14 motion + option drawn with M / Z` (testids `motion-…`, text 'M' and 'Z' present), `T-WB-15 yard lines` (crop −5..15 → 4 `wb-yard-line` at −5, 5, 10, 15 and one `wb-los`).
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Commit `T-WB-4 diagram and sheet`.

### Task 5: Remembered picks and layout

**Files:** Modify `src/domain/types.ts` (`Settings.ui.wristband?: { playIds: ID[]; layout: WristbandLayout }` — import type from Task 1 is not allowed in domain, so define `WristbandLayout` in `src/domain/types.ts` and re-export it from `layout.ts`), `src/lib/io/schemas.ts` (optional `wristband` in `ui`); Create `src/features/wristband/useWristband.ts`; Test `src/features/wristband/__tests__/useWristband.test.tsx`

**Interfaces — Produces:** `useWristband(): { ready: boolean; playIds: ID[]; layout: WristbandLayout; setPlayIds(ids: ID[]): void; setLayout(l: WristbandLayout): void }` — reads `useSettings()` + `usePlays()`; drops ids that are not existing offense plays; writes via `settingsRepo.update({ ui: { ...ui, wristband } })`; layout via `clampLayout`, default `DEFAULT_LAYOUT`.

- [ ] Step 1: tests (fake-indexeddb) `T-WB-16 defaults` (no saved → DEFAULT_LAYOUT, []), `T-WB-17 saves and reloads` (setPlayIds + setLayout, remount → same), `T-WB-18 deleted play dropped`, plus schema test: a Settings with `ui.wristband` parses; one without still parses.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Commit `T-WB-5 remembered picks`.

### Task 6: Page, picker, layout panel, route, nav

**Files:** Create `src/features/wristband/WristbandPage.tsx`, `src/i18n/vi/wristband.ts`; Modify `src/i18n/vi.ts`, `src/app/router.tsx` (lazy route `wristband`), `src/app/Layout.tsx` (nav item after Install, simple mode too); Test `src/features/wristband/__tests__/WristbandPage.test.tsx`

**Interfaces:** Consumes Tasks 1, 4, 5; `filterPlays`, `facets` from `src/features/playbook/filterPlays.ts` (side fixed 'offense').

UI (testids): filters `wb-q`, `wb-formation`, `wb-tag`; list checkboxes `wb-pick-<id>`; `wb-pick-all` (filtered), `wb-clear`; picked list rows `wb-picked-<id>` with `wb-up-<id>`, `wb-down-<id>`, `wb-remove-<id>`; layout `wb-paper`, `wb-orientation`, `wb-cols`, `wb-rows`, `wb-number-size`, `wb-show-name`, `wb-cut-lines`; preview area (WristbandSheet scaled to panel width); `wb-export` (disabled with 0 picks) and inline status/error.

- [ ] Step 1: tests `T-WB-19 only offense plays listed`, `T-WB-20 pick, reorder, remove → numbers follow order`, `T-WB-21 pick all respects filter`, `T-WB-22 layout change → preview pages change` (A6 3×2 with 7 → 2 pages; set rows 4 → 1 page), `T-WB-23 export disabled with no picks`, `T-WB-24 nav link Wristband in simple mode`.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS. Commit `T-WB-6 wristband page`.

### Task 7: PDF export

**Files:** Create `src/lib/export/wristbandPdf.ts`; Modify `WristbandPage.tsx` (wire `wb-export`); Test `src/lib/export/__tests__/wristbandPdf.test.ts`, e2e `e2e/20-wristband.spec.ts`

**Interfaces — Produces:** `exportWristbandPdf(pages: HTMLElement[], layout: WristbandLayout, now?: Date): Promise<void>` — for each page `toPng(el, { pixelRatio: pixelRatioFor(...), backgroundColor: '#fff' })`, `new jsPDF({ unit: 'mm', format: layout.paper, orientation: layout.orientation })`, `addImage` at 0,0 full page, `addPage` between; `downloadBlob(blob, 'wristband-YYYY-MM-DD.pdf')`. Export captures the unscaled page elements (render a hidden full-scale sheet during export, or capture with the preview transform removed).

- [ ] Step 1: unit test with `vi.mock('html-to-image')` / `vi.mock('jspdf')` / `vi.mock('./download')`: `T-WB-25 one PDF page per sheet page, right format/orientation, file name` (2 pages → addImage ×2, addPage ×1, jsPDF called with { format: 'a6', orientation: 'landscape', unit: 'mm' }, name 'wristband-2026-12-04.pdf').
- [ ] Step 2: FAIL. Step 3: implement + wire button (status "Đang xuất…", error inline).
- [ ] Step 4: PASS. e2e `20 wristband`: open `/wristband`, pick 2 seeded offense plays, click export → a download named `wristband-*.pdf`. Run `pnpm test:e2e e2e/20-wristband.spec.ts --project=chromium --project=webkit` → PASS. Commit `T-WB-7 PDF export`.

### Task 8: Docs and full check

**Files:** `docs/SRS.md` (row FR-IO-09 after FR-IO-08: "In wristband: chọn play offense, khổ A1–A6, bố cục, xuất PDF"), `docs/plan/DECISIONS.md` (D-56: raster approach A, crop rule, print colours, picks in Settings, each play once), `docs/plan/STATUS.md`.

- [ ] Run `pnpm typecheck`, `pnpm lint`, `pnpm test` → all pass; check the page in the preview server (light and dark app theme). Commit `docs: wristband print [FR-IO-09, D-56]`.
