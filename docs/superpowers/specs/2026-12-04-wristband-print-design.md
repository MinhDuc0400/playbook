# Wristband print: offense plays → PDF on A1–A6 (design)

Requirement: new FR-IO-09 (SRS §FR-IO). Decision: D-56.

## Intent

The user picks offense plays and prints them as a wristband card: every player wears the same card, the QB calls
a number, everyone reads the diagram at a glance. The user chooses the paper size (A1–A6), adjusts the layout so it
is easy to read, and exports a PDF.

## Goals

- Pick offense plays from the whole play list, narrowed by formation / tag / search (there is no "playbook" record
  in the app; the filters stand in for "chọn các playbook offense").
- Order the picked plays; each gets a call number 1..n in that order.
- Paper A1, A2, A3, A4, A5, A6, portrait or landscape.
- Layout controls: columns × rows per page, number size, play name on/off, cut lines on/off. More plays than cells
  → more pages.
- Each cell: big call number, play name, pre-snap diagram with routes, cropped to just the area the play uses, with
  a line every 5 yd (LOS thicker).
- Live preview that looks exactly like the PDF; "Xuất PDF" downloads it.

## Non-goals

- Per-position cards (the user said everyone gets the same card).
- Defense plays, matchups, animation.
- Selectable / searchable text in the PDF.
- A new "playbook" collection record.

## Anti-goals

- The PDF must not differ from the preview.
- Must not print in dark colours because the app is in dark mode.
- Vietnamese play names must not lose their diacritics.

## Approaches (user picked A)

- **A. Screenshot the preview pages into a PDF (picked):** each preview page is rendered with html-to-image and
  placed in a jsPDF page of the chosen size (the same pattern as `src/lib/export/pdf.ts`). WYSIWYG, Vietnamese
  text is fine, no new dependency. Cost: the PDF is raster, and big sheets get a lower resolution (canvas limits).
- B. Vector PDF (svg2pdf.js + inline computed styles + an embedded Vietnamese font): sharp at every size, but a new
  dependency, a font file, more work, and preview and PDF come from different drawing code.
- C. Browser print dialog with CSS `@page`: vector and free, but Safari does not reliably honour the page size and
  the user has to go through the print dialog.

## How it works (decided with the user)

- Same card for everyone; plain diagram (no highlighted route).
- Each play at most once, drawn as saved (no mirrored Left/Right copies; the user makes a separate play for that).
- Diagram cropped to just the running area ("lấy vừa đủ khoảng chạy") with a line every 5 yd.

## Design

**Entry.** New route `/wristband`, nav item "Wristband" (simple mode too, not behind `advanced`). The Playbook page
gets no change beyond that.

**Picker (left / top on mobile).** Offense plays only. Filters: formation, tag, search (reuse `filterPlays` /
`facets` from `src/features/playbook/filterPlays.ts`). Checkbox list. A "Đã chọn" list shows call number + name with
↑ / ↓ and ✕; "Chọn tất cả (đang lọc)" and "Bỏ chọn" buttons. New picks go to the end.

**Layout panel.** Paper (A1–A6), orientation, columns (1–6), rows (1–8), number size (Nhỏ / Vừa / Lớn), show play
name, cut lines. Defaults (builder's call made here): A6 landscape, 3 × 2, Vừa, name on, cut lines on. Page margin
5 mm. Cells divide the printable area equally; cut lines are thin dashed grey lines between cells.

**Cell.** Top strip: call number (bold, large) then play name (one line, ellipsis). Below: diagram filling the rest of
the cell, white background, keeping yard proportions (no stretch).

**What is drawn (my call, from the builder check).** Everything a player needs to run the play, as the editor
shows it in light mode: pre-snap motion (zigzag), routes starting where the motion ends, option routes with the
stem and both branches labelled M / Z. Not drawn: QB drop, read order. Field markings: only the 5-yd lines and
the LOS (no rush line, line to gain, no-run zone). So `PlayThumbnail` is not reused as is; the cell diagram draws
these itself (reusing `RoutePath` / `PlayerToken` / the editor's motion and option drawing).

**Diagram crop.** Extent = bounding box of every offense player's start and every motion, route, option-stem and
option-branch point (raw path points; smoothing stays near them), padded 1.5 yd on every side, x clamped to the sidelines. Then y is
widened outward to the nearest 5-yd line below and above, so the crop starts and ends on a line. Each play is scaled
to fit its own cell (per-play scale). Lines every 5 yd counted from the LOS (ball spot `DEFAULT_BALL_SPOT`,
yard line 15, so field lines and LOS+5k coincide); LOS drawn thicker. No end zones, labels, grid or badges.

**Print colours.** The sheet is always light: white field, dark lines, dark tokens, coloured routes as on screen in
light mode, regardless of `html.dark`. (Builder: e.g. render the sheet inside a container that cancels dark
variants, or give the field pieces a print palette. Must be tested with the app in dark mode.)

**Preview.** Pages are laid out in real millimetres and scaled down to fit the panel width; scrolling shows every
page. What is captured for the PDF is the same page element at full scale.

**Export.** For each page: html-to-image at a pixel ratio giving 300 dpi, capped so width × height ≤ 16,000,000 px
(Safari's canvas limit) and no side > 16,384 px; then `jsPDF({ unit: 'mm', format: 'a1'…'a6', orientation })`,
`addImage` full page. File name `wristband-YYYY-MM-DD.pdf` via `downloadBlob`. A progress label while exporting;
errors shown inline. Export disabled with 0 plays.

**Remembering.** Layout settings and the picked play ids (in order) are saved in Settings (`ui.wristband`, optional,
Zod schema updated) so the next visit starts where the user left off. Ids of deleted plays are dropped on load.

**i18n.** All UI text in `src/i18n/vi` (new `wristband` section). Football terms stay English.

## Constraints

- NFR-ARC: the crop/extent and grid math are pure functions (domain or `features/wristband/*.ts`), no DOM.
- Data access through `db/` hooks / repos only.
- Tests next to code: unit tests for extent, grid/pagination and pixel-ratio cap; component test for the page
  (pick, reorder, numbers, layout changes the preview); e2e: pick 2 plays, export, a PDF download happens.
- Commits on master, `feat(<area>): ... [FR-IO-09]`, D-56 in DECISIONS.md, SRS row FR-IO-09.

## Calls made by me (check these)

- What is drawn: motion, routes, option stem + both branches (M / Z); no QB drop; only 5-yd lines and LOS.
- 5v5 and 7v7 plays can share a card; each uses its own format's field width.
- Each play scaled to its own cell (deep routes look smaller than short ones).
- Defaults A6 landscape 3 × 2; margins 5 mm; picks and layout remembered in Settings.

## Left to the builder

Component split, exact font sizes per number-size step, how the dark-mode override is done, preview scaling code.
