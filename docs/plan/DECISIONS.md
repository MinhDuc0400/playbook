# Decisions

One entry per decision: context → decision → reason. IDs are stable; later entries may supersede earlier
ones (marked "supersedes D-xx").

## D-01 SRS open questions (now §17) use orchestrator defaults
- Context: the open questions section (§16 when written, §17 since §16 became accounts, teams and sync) has 5
  open items.
- Decision: 5v5 NFL FLAG is the main format (sample plays are 5v5); one player may motion before the snap;
  sample plays are generic (Cover 1, Cover 2, Cover 3; Trips Flood, Mesh, Smash); pass plays only (no run
  play); tablet is view-only (Matchup + Present usable by touch, Editor needs ≥ 1024 px).
- Reason: orchestrator brief.

## D-02 Repo layout
- Context: the kit was delivered in `flagbook-kit/` inside an empty git repo.
- Decision: kit files (`CLAUDE.md`, `docs/`, `.claude/`) copied to repo root; the app lives at the repo
  root. `flagbook-kit/` and `flagbook-kit.zip` are left untouched and git-ignored.
- Reason: kit README says "copy the whole kit into an empty folder"; nothing is deleted.

## D-03 Tooling versions
- Decision: pnpm 9 (corepack), Vite 5, React 18, TS 5.6 strict, React Router 6, Zustand 5 + immer 10 +
  zundo 2, Dexie 4, Zod 3, Vitest 2, Tailwind 3, ESLint 9 flat config, Playwright (chromium + webkit as the
  Safari stand-in).
- Reason: SRS §3.1 stack; majors pinned to well-known stable lines.

## D-04 Implementer / verifier agents
- Context: the session started before `.claude/agents/` existed at the repo root, so the custom agent types
  may not be registered.
- Decision: dispatch with `subagent_type: "implementer"` / `"verifier"` when available; otherwise use the
  general-purpose agent on model `sonnet` with the full text of `.claude/agents/implementer.md` (or
  `verifier.md`) prepended to the brief.
- Reason: same behaviour, same model, same report format.

## D-05 File ownership is per phase
- Context: plan rule "two tasks never own the same file", but later phases must extend earlier files
  (e.g. phase 5 adds anticipation to the man/zone agents).
- Decision: within a phase no two tasks own the same file. A later-phase task may take over a file owned in
  an earlier phase; the plan lists it explicitly under "Owned files (takes over)". Shared wiring files
  (`package.json`, configs, `src/app/router.tsx`, `src/db/schema.ts`, `src/i18n/vi.ts`,
  `src/features/editor/tools/index.ts`, `src/domain/types.ts`, `src/engine/types.ts`) are lead-owned.
- Reason: keeps parallel work conflict-free without forcing everything into phase-1 mega-files.

## D-06 i18n split into namespaces
- Context: NFR-UX-04 wants all strings in one file; parallel UI tasks would collide on it.
- Decision: `src/i18n/vi.ts` is the single entry point (`import { t } from '@/i18n/vi'`) and re-exports one
  namespace object per feature from `src/i18n/vi/<feature>.ts`. Each UI task owns its namespace file.
  Components never contain literal Vietnamese text.
- Reason: one place to add English later (swap the entry point), no merge conflicts.

## D-07 `schemaVersion`, timestamps on every record
- Context: FR-DAT-01 requires `schemaVersion` on every record; §5 shows it only on `Play`. Import merge
  (FR-IO-03) keeps the newer `updatedAt`, but `Athlete`/`Lineup` have no timestamps.
- Decision: add `schemaVersion: number` to `Athlete`, `Lineup`, `Matchup`, `Install`, `Settings`; add
  `createdAt`/`updatedAt` to `Athlete` and `Lineup`. Add `Settings.lastExportAt?: number` (FR-IO-05).
  Record schema version constant `SCHEMA_VERSION = 1`. Dexie DB version 2 = SRS v1 stores + `updatedAt`
  index on athletes/lineups; its upgrade fills missing `schemaVersion`/timestamps (gives FR-DAT-01 a real
  migration to test).
- Reason: SRS text wins over the incomplete type block; additive, no data-model conflict.

## D-08 Coordinates of route paths
- Decision: `RouteAction.path`, `MotionAction.path`, `RushAction.path`, option `stem/vsMan/vsZone` hold
  absolute field points (yards, ball-relative) and do NOT repeat the start point. Option branches start at
  the end of `stem`.
- Reason: SRS "điểm bẻ, bắt đầu từ vị trí hiện tại"; absolute points make `flipPlay` a plain x → −x.

## D-09 Strength, strong side and numbering tie-breaks
- Context: FR-OFF-05 says equal counts ⇒ `balanced`, but `ReceiverRef` needs a strong side, and T-DOM-02
  requires man assignments to survive an offense flip.
- Decision:
  - `computeStrength(players)` counts eligible receivers per side, excluding QB, players with |x| < 0.25
    (on the ball) and backfield RBs (|x| < 3 and y < −2). Equal ⇒ `balanced`.
  - `strongSide(players, strength)`: `left`/`right` when strength says so; for `balanced`, tie-break by
    larger Σ|x| of the side's receivers, then side of a backfield RB, then `right`.
  - Numbering per side sorts eligible receivers by |x| descending → #1, #2, #3 (max 3). A receiver on the
    ball (the C, |x| < 0.25) is numbered as the innermost receiver of the strong side. Backfield RB is never
    numbered (ref by role).
  - The engine computes strong side from visible alignment at the snap; the editor uses `Play.strength`
    (which may be a user override).
- Reason: deterministic, flips correctly for every non-mirror formation; an exact mirror formation is
  visually indistinguishable so `right` is the only honest default.

## D-10 Engine purity and anti-lookahead mechanics
- Decision:
  - Agents are created per player at sim start from their OWN slot + bound assignment (closures). `step()`
    gets only `AgentState`, `Perception`, `dt`, own forked `Rng`. No `world`, no opponent `Play`.
  - Per-agent RNG streams: `forkRng(seed, key)` so one agent's draws never shift another's (keeps
    T-ENG-02 exact).
  - Push-apart (§8.4) applies only between teammates. Cross-side overlap is allowed (contest at the
    catch point). Cross-side push would leak true positions with zero delay.
  - The oracle (a > 0.5) is built in `anticipation.ts` from an offense-only kinematic run of the offense
    play; it is the only code that reads the opponent's `Play`.
  - T-ENG-02 is measured as: find the first tick `tDiff` where any offensive player differs between the
    two runs; every defender must be identical for all t < tDiff + minEffectiveDelay, where
    minEffectiveDelay = min(reaction) × leverageReactionFactor × 0.5.
- Reason: NFR-ARC-02, §8.3; makes the anti-lookahead property testable and exact.

## D-11 Outcome logic shipped with phase 3
- Decision: `resolveContest` and the full §8.8 table (hands, ballSkills, accuracy error, armRange, INT /
  deflect) are implemented in phase 3, not phase 5. FR-ENG-10 is therefore delivered in phase 3.
  Receiver-only arrival = `resolveContest(hands, 0, …)`; defender-only = `resolveContest(0, ballSkills, …)`.
- Reason: the table is one function; staging it adds rework, and the §8.8 100k-sample test is a phase-3
  engine gate.

## D-12 Field defaults
- Decision: 5v5 = SRS table (30 × 50 + 2 × 10 end zones, lineToGain [25], noRunZones
  [{20,25},{45,50}] in yards from own goal line, rushLine 7, maxRushers 2, passClock 7). 7v7 = copy of 5v5
  with 7 players and width 40. custom = copy of 5v5. `ballSpot` default `{ x: 0, yardLine: 15 }`. Sidelines
  relative to the ball: x ∈ [−W/2 − ballSpot.x, W/2 − ballSpot.x].
- Reason: SRS says "copy from 5v5"; 40 yd width is the common 7v7 field.

## D-13 Offense-only preview is engine code
- Context: FR-OFF-06 ("Chạy thử", phase 1) needs animation, but NFR-ARC-03 forbids UI-side positions.
- Decision: phase 1 builds `engine/movement.ts` (§8.4 model) and `engine/routeFollower.ts`, and
  `engine/preview.ts` `previewOffense()` returns `Frame[]`. Phase 3 agents reuse them.
- Reason: one movement model; de-risks phase 3.

## D-14 Editor store is generic
- Decision: `editorStore` holds `play`, selection, tool and UI state; play edits go through
  `apply(label, recipe)` where recipes are pure functions from `features/editor/ops.ts` (and
  `features/editor/defense/ops.ts`). zundo tracks `play` only, limit 200.
- Reason: defense/advanced phases add ops without touching the store; ops are unit-testable.

## D-15 QB rules detail
- Decision: drop target y = start.y − depth (shotgun and under). Reads start when the drop ends. Under
  pressure or when t ≥ passClock − release: throw to the valid receiver with the largest predicted
  separation if it is ≥ throwOpenThreshold, else throwaway. Valid = predicted catch point y > 0 and
  distance ≤ armRange. QB predicts receiver position from its own team's route plan (offense knowledge
  is legal).
- Reason: fills gaps in §8.5 without changing the model.

## D-16 Seed / benchmark pairings
- Decision: "good concept vs matching coverage" (FR-TUN-03, §14.5) = Trips Flood vs Cover 3, Smash vs
  Cover 2, Mesh vs Cover 1. Benchmark: all players TB, noise on, 50 seeds per pairing.
- Reason: textbook pairings; matches the play tags (`beats:cover-3`, …).

## D-17 Strength override flag
- Context: FR-OFF-05 "Strength tự tính … cho phép ghi đè" needs to know whether the stored strength is an
  override, or every player move would overwrite it.
- Decision: optional `Play.strengthOverridden?: boolean` (offense). Editor ops recompute strength after
  alignment changes unless it is true; "auto" clears it. Engine ignores it (uses visible alignment, D-09).
- Reason: additive optional field; no data-model conflict.

## D-18 Editor default labels, formations, rendering
- Default labels per role: QB Q; C C; WR X, Z, Y, H, F, W; RB B, R; TE T, U; CB CB1..CB4; S FS, SS, S3;
  LB LB, LB2, LB3; R R1, R2. Exhausted → `${role}${n}`.
- Formation presets: 5v5 offense 2x1, Trips, Bunch, Stack, Spread RB; 5v5 defense Cover 1/2/3 shells;
  7v7 offense 3x2, Trips 7v7; 7v7 defense Cover 2/3 7v7. Default ghost = 2x1 (5v5/custom), 3x2 (7v7).
- movePlayer translates the player's own offense paths (route/option/motion); defense actions stay
  (zones are field-relative).
- Playback picks the last engine frame ≤ t (`engine/frames.ts frameAt`); no UI interpolation (NFR-ARC-03).
- Receiver tell: within `cutLoss × tellWindow` s of a sharp break (turn ≥ 30°, not smooth) desired speed
  drops to 0.5 × max; deceleration limit = 2 × acceleration limit.

## D-19 Engine contract details (phase 3)
- Agents return `AgentIntent` (extends the SRS `Intent`): optional state label, eyeTarget, throw, throwaway,
  focus (man target for the leverage factor), events. The world, not the agent, stamps events, releases
  the ball after `release` s, and decides sack/timeout.
- Perception: other players at `t − effectiveDelay`, ball/QB flags at `t − reaction` taken from the earlier
  snapshot (discrete state never leaks early). Leverage factor applies only to the man target while it
  moves laterally ≥ 1 yd/s toward the defender's leverage side.
- QB predicts its own receivers with the offense-only kinematic run (`previewOffense`) and defenders by
  linear extrapolation of their perceived velocity.
- Ball arrival uses the nearest receiver within catchRadius and nearest defender within contestRadius;
  `resolveArrival` wraps `resolveContest` (D-11), no RNG draw when nobody arrives.
- Noise: each stat × U[0.9, 1.1) from `forkRng(seed, 'noise:' + id)`; 0..1 stats clamped.
- Simulation continues 0.5 s after the outcome so the animation shows the ball arrive.
- Zone defenders apply QB-eye drift in phase 3; phase 5 gates it on anticipation > 0.

## D-20 Tuning after phase 3 (FR-TUN-03 benchmark)
- Context: with SRS defaults, Mesh vs Cover 1 completed 75–76 % (catches uncontested, capped by hands);
  `throwOpenThreshold` and `contestRadius` had no effect.
- Decision: `inaccuracyK` 0.05 → 0.34 (all other TuningParams at SRS values). Benchmark, all TB, noise
  on, 200 seeds: Trips Flood vs Cover 3 67 %, Mesh vs Cover 1 69 %, Smash vs Cover 2 61 %.
- Reason: the only lever that produces misses/contests on short throws without collapsing deep throws;
  0.40 drops Smash/C2 below 60 %. Re-check after phase 5 anticipation lands.
- Known limitation: Mesh scores ~69 % against every coverage (crossers beat trail man and zones alike).

## D-21 Phase 5 ordering
- Context: anticipation, option/motion and match rules all need `simulate.ts` and the defender agents.
- Decision: T5.1 (anticipation, owns simulate + man/zone agents) and T5.2 (pure `matchRules.ts`) run in
  parallel with editor/UI tasks; T5.3 (option/motion/delay) takes over simulate after T5.1; T5.4 then wires
  match rules into the agents and adds `simulateMany` + the Worker.
- Reason: keeps "one owner per file per moment" while still parallelising UI work.

## D-22 QB read model (post phase 6, user request 2026-10-26)
- Context: in all 9 seed matchups the QB threw to progression #1 (Y) at 1.27 s in 100 % of runs. Its
  openness check extrapolated defender velocity linearly and ignored defenders breaking on the ball, so
  every early read looked open (5–9 yd).
- Decision:
  - Openness = closing-speed separation: a defender reacts after `assumedDefenderReaction` and closes at
    `assumedDefenderSpeed` during the flight (`readModel.predictedSeparation`).
  - Each read has a window: auto = opens `readWindowLead` before the receiver's planned first break,
    lasts max(`readWindowMin`, readTime(iq)), sequential; manual windows per receiver override.
  - Read score 0..100 from openness, catch depth and INT lane risk; throw on the current read when
    sep ≥ `throwOpenThreshold` and score ≥ min score (per receiver, default `scoreThrow`).
  - After the last window: check-down scan (any receiver, best score ≥ scoreThrow − 15); pressure / clock:
    forced best valid read, else throwaway (as before).
  - Play-level optional `readPlan` { mode, windows?, minScore? }; modes progression (default, user choice),
    left→right, right→left, strong→weak, weak→strong, best.
  - Results expose `Frame.qb` (current read + scores), `SimMetrics.reads` (windows + decision) and
    `AggregateResult.readDistribution`.
- Reason: realistic timing and target variety; coaches can teach read timing (open window vs read window).
- Re-tune after D-22 (supersedes D-20 value): `inaccuracyK` 0.34 → 0.2 (closing-speed openness already
  produces tight windows). 200 seeds, TB, noise on: Flood/C3 61 %, Mesh/C1 71 %, Smash/C2 65 %.
  Mesh/C1 stays ≈ 71 % under every knob tried (inaccuracyK, catch/contest radius, thresholds): its drags
  are uncontested and capped by hands 0.75. Accepted as 1 pp over the 60–70 % band.
- Pressure anticipation: the QB treats a rusher as pressure when its time-to-QB (perceived distance /
  assumedDefenderSpeed, minus the QB's perception lag) ≤ release + 0.25 s; check-down earlier when it is
  < release + 0.5 s. Auto windows follow the drop rhythm (see readModel.buildWindows JSDoc).

## D-23 "QB tự ném" mode (user request 2026-10-26)
- Context: the user wants to play QB in the Matchup screen: press a key to throw to a receiver at that
  moment and see whether it was open.
- Decision:
  - Engine: optional `SimInput.qbControl: 'manual'` + `manualThrow { targetId, t }`. In manual mode the QB
    drops, reads (eyes, look-offs) and keeps computing read scores, but never decides on its own; sack and
    the 7 s timeout still apply. At the first tick with t ≥ manualThrow.t it throws to the target with the
    normal lead/error/release model (decision kind 'manual'). An invalid target (catch y ≤ 0 or beyond
    armRange) becomes a throwaway at that moment. Determinism: the run with a manual throw at t is
    identical to the run without one for every frame before t.
  - UI (UI-only state, nothing persisted): toggle "QB tự ném" on the Matchup page; keys Q W E R T = read
    order #1..#5 (badge on each receiver token), click a receiver token too; the sim re-runs with the
    throw at the current playhead and playback continues. Feedback: target, time, read score and
    predicted separation at the press, best alternative at that moment, outcome; "Thử lại" resets; a
    session tally (attempts, completions, % of throws to the best-scoring receiver).
- Reason: deterministic replay makes the press-time result exact and comparable with the auto QB.

## D-24 Catchable aim + eye line + re-tune (user report 2026-10-26)
- Context: a ball path went off the field while the QB's eye line pointed at the receiver: the QB led a
  receiver pinned on the sideline (aim on x = −15) and throw error pushed it out.
- Decision: the QB's aim is clamped `AIM_MARGIN` = 1 yd inside the sidelines and the end line (scoring
  and throws). The QB-eye overlay points at the ball's landing spot while the ball is in the air.
  `inaccuracyK` 0.2 → 0.3 (fewer automatic out-of-bounds misses raised completion). 200 seeds, TB,
  noise on: Flood/C3 69 %, Mesh/C1 67 %, Smash/C2 66 % — all three inside 60–70 %.

## D-25 Responsive layout down to phones (user request 2026-10-26; supersedes D-01 "tablet view-only" and the
Editor ≥ 1024 px limit of NFR-UX-01)
- Breakpoints (Tailwind): < 640 phone, 640–1023 tablet, ≥ 1024 desktop (current layouts unchanged).
- Rules for < 1024 px:
  - No horizontal page scroll at 360, 390, 430, 768 px (`documentElement.scrollWidth ≤ innerWidth`);
    wide content (tables, timelines) scrolls inside its own container.
  - The field comes first and gets ≥ 50 % of the viewport height; side panels move below it into a tab
    strip (one panel visible at a time). Bottom panels (warnings, timeline) collapse to a summary line.
  - Touch targets ≥ 40 px; toolbars become horizontal scrollable strips; top bars wrap into one row of
    primary actions + an overflow "⋯" menu.
  - App nav becomes a compact bar with a menu button; dialogs are full-screen sheets on phones.
  - Editing on phones is supported (pointer events already work with touch); keyboard-only shortcuts get
    on-screen buttons where they are the only way (e.g. finish route = "Xong").
- Verification: Playwright project `mobile` (iPhone 14 Pro Max, WebKit) and `tablet` (iPad Mini,
  WebKit) run `e2e/16-responsive.spec.ts` (no overflow on every screen + core flows by touch).

## D-26 Simple mode (user request 2026-10-27; plan in `docs/plan/SIMPLIFY.md`)
- Context: the app's purpose is drawing offense/defense plays, making a matchup, and seeing the open
  windows when installing. Stats editing and "run N times for %" are hidden for now.
- Decision: `Settings.ui.advanced` (optional boolean, default false) is the only switch; `useFeatures()`
  in `src/config/features.ts` derives the flags. Hidden features are not mounted; routes /roster and
  /suggest redirect to `/` in Simple mode. In Simple mode the sim input is forced: avg stats for everyone,
  noise off, seed 1, anticipation 0.5, QB auto, no lineups/overrides. Nothing is deleted; the data model is
  unchanged; existing unit tests render with advanced ON.
- Amendment (T12.1): "QB tự ném" (Q W E R T) and "Ném lúc open nhất" (`bestThrowTime`, picks the throw time
  with max separation at arrival) stay available in Simple mode; the manual override applies in both modes.

## D-27 Freestyle mode (user request 2026-10-31; design in `docs/superpowers/specs/2026-10-31-freestyle-mode-design.md`)
- Context: quick brainstorm / huddle mode. One screen, blank whiteboard, drag players in, draw offense routes and
  defense zones, run a trial. Planned by a product-owner and a business-analyst sub agent.
- Decision: route `/freestyle` (nav "Freestyle", both modes). `editorStore.play` stays the *active* side and a new
  `companion: Play | null` holds the passive side; history slice is `{play, companion}`; switching side is not
  recorded. Trial = transient `createMatchup({seed:1})` + `buildSimInput(..., simple=true)` + `useMatchupSim`
  (same result as a Simple-mode Matchup). Draft autosaved in `localStorage` key `flagbook.freestyle.v1`
  (validated with `PlaySchema`); no Dexie table, no schema bump. "Lưu thành play" writes 2 Plays + 1 Matchup
  (tag `freestyle`) through the repositories. Starts blank; a player tray places players; no time targets.
- Tasks: T13.1 store, T13.2 passive layer + Man on live offense, T13.2b tray, T13.3 page shell, T13.4 trial view,
  T13.5 persistence/save, T13.6 E2E.

## D-28 No completed/incomplete verdict in Simple mode (user request 2026-11-01)
- Context: Simple mode forces seed 1 and avg hands (0.6), so the catch roll made the verdict meaningless
  ("Không hoàn thành" on nearly every play).
- Decision: Simple Matchup and Freestyle no longer show `ResultSummary`; they show the open windows only. Advanced
  keeps `ResultPanel`. The engine is unchanged.

## D-29 Zones follow the defender (user request 2026-11-01)
- Context: presets had fixed field positions, so a free safety placed at y = 8 still covered y = 10..30.
- Decision: optional `ZoneAction.offset` shifts a preset and keeps its id, so its kind, colour and engine behaviour
  stay. Choosing a preset puts its drop point on the defender; dragging the defender moves the zone and drop point
  by the same delta (Editor and Freestyle). The drawn polygon is cut at the sidelines and LOS. Custom polygons
  translate directly. Dragging the drop point alone still moves only the drop point. No offset gives the old result,
  so saved plays and their simulations are unchanged until edited; no schema bump. Match-rule `zone` switches still
  use the standard preset spot.

## D-30 Field labels and ball marker (user request 2026-11-08)
- Context: the blank Freestyle field had no text, so the LOS, first-down line and rush line were unlabelled.
- Decision: `FieldSvg` gets an opt-in `labels` prop (on in `FieldStage` only; the mini-map and thumbnails stay
  clean). It draws pills on the left sideline (LOS, 1st down, Rush), yard numbers on the right sideline at each
  10 yd line (counted from the nearest goal line), and a football on the LOS under the tokens. Strings in
  `i18n/vi/field.ts`. Data and engine unchanged.

## D-31 Shallow half zones (user request 2026-11-08)
- Decision: new presets `shallow-half-L` / `shallow-half-R`: half the field wide (x −15..0 / 0..15), y 3..10, drop
  point (∓7.5, 7). Kind `hook` (shallow, not deep), mirrored by flip, accepted by the import schema. Existing
  plays are unchanged.

## D-32 Open windows stop at the throw (user request 2026-11-08)
- Decision: the "Khoảng open" panel clips each window at the `throw` event and totals, best window and summary use
  the clipped data. No throw (no event) keeps everything. Display only; `metrics.openWindows`, the engine and
  Suggest scoring are unchanged.

## D-33 Playback bar aligned with the open windows, speed in a menu (user request 2026-11-08)
- Context: the scrubber and the "Khoảng open" tracks had different widths, so the same time sat at different x.
- Decision: `Timeline` takes `gutter` (`normal` | `large`) and uses the same label/total column widths
  (`TRACK_GUTTER`, shared with `OpenWindows`), so one time = one x in both. The scrubber is drawn by us (track,
  progress, playhead with a handle); the native range input stays on top, transparent with a zero-width thumb, so
  clicks and keys map exactly to what is drawn. Speed buttons became a gear menu (`btn-speed-menu`, items
  `btn-speed-<s>`, role `menuitemradio`; closes on pick, Escape, outside click). Present now starts at the
  pre-snap time like Matchup so both share the same scale. Engine and data unchanged.

## D-34 Bigger playhead, marker tooltips (user request 2026-11-08)
- Decision: the playhead knob is 24 px (grows on hover/press) and the scrubber area is 40 px tall, so it is easy to
  grab. Event markers are 16 px wide hit targets, focusable, with an instant tooltip: event name, the player's label
  (the target for throw/catch) and the time. Touch: tap shows it. Texts in `i18n/vi/playback.ts`, marker labels built
  by `components/field/markers.ts`. Engine unchanged.

## D-35 QB tự ném: pick again without "Thử lại" (user request 2026-11-08)
- Decision: a throw no longer locks the mode. After a throw the user can pause or scrub the timeline, press a key or
  click another receiver, and the throw is replaced at the playhead time; the re-run keeps the playhead, so playing or
  dragging shows the change at once. Same target at the same time is ignored. The panel keeps the key legend and the
  "open nhất" buttons after a throw, with a hint. Each pick counts as an attempt in the tally. "Thử lại" still clears the
  throw and restarts. Matchup and Freestyle; engine unchanged.

## D-36 Space is always play/pause on Matchup and Freestyle (user request 2026-11-08)
- Context: after scrubbing or clicking a receiver, focus stayed on the scrubber or a button, so Space did not toggle
  playback (or activated that button).
- Decision: in every mode (not only QB tự ném) Space toggles play/pause whatever control has the focus (range,
  button, checkbox); its default action is prevented on keydown and keyup. Only text fields and selects keep Space.
  Matchup and the Freestyle trial.

## D-37 The ball starts on the LOS and is the animated one (user request 2026-11-08)
- Context: the static ball marker on the LOS (D-30) stayed there during playback next to the animated ball, and the
  animated ball only appeared at the QB.
- Decision: `FieldSvg` gets `ballMarker` (default on). Matchup, the Freestyle trial, Present and the route preview turn
  it off and draw the animated ball instead (`components/field/Ball.tsx`). `displayBallPos` (engine/frames) puts a held
  ball on the LOS until the snap and flies it to the QB over 0.25 s; thrown or loose it is the engine position. Drawing
  only: sim frames are unchanged. The Editor and the Freestyle board keep the static marker.

## D-38 QB tự ném shows no verdict (user request 2026-11-08)
- Decision: the QB mode panel no longer says whether the pick was the best receiver ("Bạn chọn đúng người tốt nhất" /
  "Tốt nhất lúc đó…"), no longer shows the outcome ("Kết quả: …") and no longer has the heading above the "open nhất"
  buttons (the group keeps its tooltip and aria-label). The panel still shows target, throw time, read score and
  separation. The tally keeps counting best picks internally.

## D-39 QB tự ném has no tally (user request 2026-11-08)
- Decision: the "Đã ném N lần · bắt được … · …/N ném đúng người tốt nhất" line and the counting behind it (`tally`,
  `record`) are removed. The panel shows only the current throw (target, time, read score, separation), the key legend,
  the "open nhất" buttons, Thử lại and Thoát.

## D-40 Area-match coverage, "Bunch Killer (Bangkok)" (user request 2026-11-08)
- Decision: `PlayerSlot.areaMatch?: { role: 'corner' | 'inside'; squeezeAfter?: number }` (default 0.5 s). Area-match
  defenders own vertical lanes, boundaries at the midpoint of neighbours' `start.x` (after flips), outer lanes to the
  sidelines (`src/domain/areaLanes.ts`). A corner takes the first released receiver into its lane (ties: nearer the
  sideline first); with nobody by `squeezeAfter` it takes the deepest vertical receiver in the next lane inside, else
  shifts its zone onto the inner boundary. An inside defender skips the first receiver into its corner's lane and takes
  the second; with none it plays its base zone, ignoring receivers the others claimed ("whoever is left"). Claims are
  sticky. Each defender infers teammates' claims from its own delayed Perception with the same rules: no
  communication, no opponent Play (NFR-ARC-06). Editor (user request 2026-11-08): area match is an option of the
  "Luật pattern match" section ("Kiểu": Luật tự đặt / Bunch Killer (Bangkok): Corner / Inside), not a separate
  control; choosing it hides (keeps) the custom rules. No press (user request 2026-11-08): until it has a man, an
  area defender holds its alignment spot and depth (zone agent `holdDepth`), mirrors threats sideways and only drops
  deeper for a receiver past it; it never comes up to the LOS. The slot's zone action is the base coverage; without one, a rectangle
  over its lane. `areaMatch` on a rusher / man / spy slot is ignored with a warning; it overrides `matchRules`.
- Spec: `docs/superpowers/specs/2026-11-08-bangkok-bunch-killer-design.md`.

## D-41 Touchdown result (user request 2026-11-08)
- Decision: `Outcome` `complete` gets `touchdown?: true` when the catch point is at or past the goal line
  (`landing.y ≥ goalLineY(field, ballSpot)`). The result panel shows "Touchdown" instead of "Hoàn thành", and the
  Simple-mode summary says the catch was in the end zone. Aggregates still count it as complete.

## D-42 Versioned sample content: Bunch Killer (Bangkok) (user request 2026-11-08)
- Decision: `Settings.seedVersion?: number` (missing = 1). `ensureSeeded` on a fresh DB writes settings with
  `seedVersion: 2`, the 6 sample plays and the v2 content. On a DB at version 1 it adds, once, each v2 record whose
  fixed id is missing — plays "Bunch Tight", "Zone: Bunch Killer (Bangkok) Rush", "Zone: Bunch Killer (Bangkok) No
  Rush Spy"; four matchups (both defenses vs Bunch Tight and vs Trips Flood, ball 5 yd from the goal line, a matchup
  only when both plays exist); Install "Red Zone – Bunch Killer (Bangkok)" — then sets version 2. Nothing is
  overwritten and nothing deleted later comes back. `createDefaultSettings()` does not carry `seedVersion` (so
  `normalizeSettings` can't mark an old DB as seeded). Content: `src/db/seed/bangkok.ts`.

## D-43 Freestyle: drag the LOS (user request 2026-11-08)
- Decision: with the Select tool and no armed tray chip, a transparent strip along the LOS (under the tokens) can be
  dragged up/down. The ball spot's yard line follows in whole yards (own 1 … opponent 1, `dragYardLine`); the stage
  shifts the view by the same yards (`FieldStage.anchorFieldOnBallMove`) so the field stays put and the LOS and the
  players follow the pointer. The spot is kept in localStorage (`flagbook.freestyle.ball.v1`, survives "Mới") and is
  used by Chạy thử, the live split and the warnings badge. Plays stay ball-relative, so a saved play does not store
  it. The hash (x) is not draggable.

## D-44 Bunch Killer Spy: R's zone reaches the back of the end zone (user request 2026-11-08)
- Decision: the seeded "Zone: Bunch Killer (Bangkok) No Rush Spy" play's R zone "MID" is x −6..7, y 1.5 .. 5 +
  endZoneDepth (15 in 5v5): from just past the LOS to the end line with the ball on the 5, as the design text says.
  It was y 1.5..10 (half way into the end zone). `SEED_VERSION = 3`: a database at v2 or below whose Spy play still
  has the v2 zone exactly gets only that one action replaced (name and other players kept); an edited zone or a
  deleted play is left alone.

## D-45 Select tool: box select, Ctrl+A, move the selection (user request 2026-11-08)
- Decision: with the Select tool, dragging on the empty field draws a dashed box (raw, unsnapped yards) and selects
  the active side's players whose spot is inside it, live while dragging; Shift adds to the selection. Ctrl+A / ⌘A
  selects every player of the side being edited and switches to the Select tool. Pressing a player that is already
  selected drags the whole selection: the grabbed player follows the (snapped) pointer and the others keep their
  spacing; routes, motion, options, zones and drop points move with their players (`movePlayers`); one drag = one
  undo step. A click without movement on one player of a group selects just that one. Freestyle edits one side at
  a time, so the box and Ctrl+A never pick the faded side. Same tool in the play editor and Freestyle.

## D-46 Area match: no squeeze while a receiver is breaking out to the corner (user report 2026-11-08)
- Problem: B, Z, C, X bunch vs CB1 / FS / SS / CB2. X ran vertical in SS's lane while C ran out toward CB2. At the
  squeeze time nobody was in CB2's lane yet, so CB2 squeezed onto X as soon as X was 3 yd deep; C crossed into
  CB2's lane 0.3 s later and SS took him as "second". The user expects CB2 on C: C is the first one coming to him.
- Decision: a corner past `squeezeAfter` does not squeeze while an unclaimed receiver in the adjacent inside lane
  is breaking toward the corner's lane: sideways speed toward the corner ≥ 1 yd/s and ≥ its downfield speed
  (`headsOut`). A vertical stem that drifts outward does not count. The corner holds (no inward zone shift) and
  takes that receiver as first-in when he arrives; if the receiver stops or turns, the squeeze goes ahead.

## D-47 Area match: no squeeze; a corner with nobody in his lane stays (user request 2026-11-08)
- Decision: the time-based squeeze is removed (supersedes the squeeze part of D-40 and D-46). A corner takes the
  first receiver into his lane, whenever that happens; until then he stays on his alignment spot: his zone reacts
  to nobody (it does not shade toward receivers near his lane), only to a ball in the air. Inside defenders are
  unchanged (second-out, else their zone). `AreaMatch.squeezeAfter`, the "Squeeze sau (s)" input and the
  `squeeze` claim reason are gone; an old export or saved play that still has `squeezeAfter` loads and the key is
  ignored (import drops it).

## D-48 Bunch Killer as custom pattern-match rules: one system (user request 2026-11-09)
- Decision: custom rules gain receiver "Bất kỳ" / "Người thứ 1/2", event "vào khu vực của" (tôi / a teammate) and
  reaction "Man người đó" (`manTrigger`). Areas are the D-40 alignment lanes of the "lane members" (slots with an
  area rule or named by one, not rush / man / spy). Every member evaluates all members' area rules on its own
  perception (order: nth 1, nth 2, any; lanes left → right), so it infers who teammates took. Area rules fire
  with no iq delay (as the old tracker); direction rules keep it. Base before a rule fires: never press; zone
  action → that zone ignoring taken receivers; no zone → stand on the spot, react only to the ball.
- The "Kiểu" select becomes "Mẫu": Bunch Killer Corner / Inside fill in the rule (Inside picks the neighbouring
  corner-rule holder, left first, else the neighbour toward the nearer sideline; a zone-less inside also gets its
  lane as a zone). The separate `areaMatch` mode, `areaMatch.ts`, `areaMatchDefender` and `areaClaim` are gone.
- Conversion (`areaMatchToRules`): corner → corner rule, its zone removed (it had no effect); inside → inside rule
  on its old outside corner, lane rectangle zone if it had none (ball centred for an outer lane); old custom rules
  on an area slot dropped; a note line added. Runs in the Dexie v3 upgrade (schemaVersion 2 on every record), in
  import of schemaVersion ≤ 1 files and in the Freestyle draft loader. A converted play gives the same frames as
  the old one (checked before the old path was removed).

## D-49 Quarter zone presets (user request 2026-11-09)
- Decision: four presets split the field width in quarters, like Cover 4: `quarter-out-L` (x −15..−7.5 at W 30),
  `quarter-mid-L` (−7.5..0), `quarter-mid-R` (0..7.5), `quarter-out-R` (7.5..15). They run from the LOS to y 30
  (the user chose "from the LOS to the back", for the Bangkok four-way split), drop point at the quarter centre,
  5 yd deep. They play the closest receiver (zone kind `curl`), flip L↔R, and scale with the field width.

## D-50 Ctrl+C / Ctrl+V copy and paste players (user request 2026-11-09)
- Decision: Ctrl+C (⌘C) copies the selected players to an in-app clipboard (not the OS clipboard; with nothing
  selected the normal copy happens and the old clipboard stays). Ctrl+V (⌘V) pastes them on the same side 1 yd to
  the right, then 2 yd on the next paste of the same copy, and so on; the pasted players are selected (Select
  tool) and it is one undo step. Copies get new slot and rule ids and the next default labels; the player limit
  stops extra copies. Ctrl+D keeps working as a one-step duplicate.
- Fix (2026-11-09): a copy (Ctrl+V or Ctrl+D) moves its routes AND its zone / drop point with it, on both sides
  (D-29). Before, only offense actions moved, so a pasted defender's zone stayed on the original.

## D-51 A defender's zone is his area; live lane zone (user request 2026-11-09)
- Context: after dragging FS a little, his quarter zone and the dashed lane lines no longer lined up. A zone moves
  the full drag with its defender (D-29), but a lane line sits halfway between two area-rule defenders, so it moves
  half. They only matched while every defender stood at his zone's centre. The Inside template's automatic zone (a
  frozen copy of the lane rectangle) drifted the same way.
- Decision (user: "Zone is his area"): for "vào khu vực của" rules, a lane member with a zone (preset or drawn)
  uses that zone outline as his area; a receiver behind the LOS counts as level with a zone that starts at the
  LOS. A member with no zone keeps his lane between the midlines. Dashed lines are drawn only where they bound
  such a lane. New zone value `'lane'` ("Làn của tôi (theo vạch đứt)"): the member's live lane rectangle, worked
  out from the lanes every time, dropped on the defender; the Inside template and the D-48 conversion now write it.
  Lanes are still computed from all members' spots (midpoints), for zone-less members, `'lane'` zones and the
  Inside template's teammate.
- Data: SCHEMA_VERSION 3, Dexie v4. Frozen lane rectangles (an axis-aligned 4-point rectangle 10 yd tall on a lane
  member) become `'lane'` on DB upgrade, import of older files and Freestyle draft load.
- Cost: a gap between two zones is nobody's area, and overlapping zones can both log the same receiver (claims
  still stop a double pick-up). A zone that starts deep is not entered by a shallow receiver.

## D-52 Backpedal at the snap (user request 2026-11-09)
- Context: a defender with pattern-match rules stood at his alignment depth until a rule fired. The user wanted a
  template to backpedal on his own at the snap, then read how receivers come in, with the rules still run top to
  bottom.
- Decision (user approved the playback): new event "bóng được snap" (`snap`, watches no receiver) and new reaction
  "Lùi" (`{ type: 'backpedal', yards }`). The checkbox "Lùi khi bóng snap" under "Mẫu" puts
  "Khi bóng snap thì Lùi 3 yd" on top of the rules; picking a Bunch Killer template keeps it, and the template
  select still shows the template. The defender goes straight back from where he stands at 0.8 × speed (the man
  cushion backpedal), still reading his rules; a rule that changes his coverage, or the ball, cuts it short. Once
  there, that depth is his new hold depth (base zone, or standing corner); a man defender goes back to his man.
- Rules: a snap rule fires after the usual iq delay, only while no other rule of that defender has fired, and only
  with a reaction that needs no receiver (Man on a receiver, Zone, Lùi). "Lùi" may also follow a receiver event.
- Data: no schema bump (new union members only); older app versions reject files that use them.
- Cost: the backpedal is straight back only, with no sideways mirroring while he drops. This may replace the
  "no press under x yards" option asked earlier; that one is not built.
- UI follow-up (user: "gộp lại 1 controller dễ sử dụng hơn"): the checkbox and the rule card are one control,
  "☑ Lùi khi bóng snap [3] yard". The snap backpedal rule has no card in the list (it always runs first), and the
  event select no longer offers "bóng được snap" (it still shows on an old snap rule with another reaction).

## D-53 Pick whoever is left: "chưa ai nhận" past a depth (user request 2026-11-09)
- Context: the coaching text says LB and S "pick whoever is left" when there is no second threat outside. On the
  user's quarter board both crossers went to the corners first, the two verticals (C, Z) had no rule to take them,
  and FS and SS both shadowed them in the middle at their alignment depth. A first idea ("only while nobody has
  gone out", "only in my own zone") would not have fired there: the corners already had their crossers, and both
  verticals started in FS's zone.
- Decision (user: "khi qua độ sâu", then approved the corrected design): new rule event "chưa ai nhận"
  (`unclaimed`). A receiver nobody took who is at least `minDepth` deep (default 5 yd) is a leftover; members still
  free with such a rule take leftovers nearest first, by distance from their alignment spot (then lane, then
  receiver id), one each, anywhere on the field. It runs in the area coordinator after the area rules, so a
  second-out pick on the same tick wins. The Inside template is now [Người thứ 2 · vào khu vực của corner → Man
  người đó] + [Bất kỳ · chưa ai nhận · sâu ≥ 5 → Man người đó]; the form hides the receiver and only offers
  "Man người đó" for it.
- Data: no migration. A saved inside with only the old rule shows as "Luật tự đặt" and keeps zoning; picking
  Inside again (or adding the rule) gives it the leftover rule. Template rule ids are now `<slot>-bk`,
  `<slot>-bk2`… (seed, old-data conversion), since a slot's rule ids must be distinct.
- Cost: a seam past 5 yd before the second one gets outside is taken first, and the late outside one is left to the
  corner. Picks are made once and kept, so two leftovers whose routes cross (C corner, Z post) make FS and SS cross
  too.

## D-54 "Đọc 2 người" template for LB/S (user request 2026-11-11)
- Context: coaching line "LB only focuses on the X and the C. If the X goes outside, [he] locks in on the C". The
  user then set every case (approved playback).
- Decision: new template "Đọc 2 người (LB/S)" = one rule with event `pairRead` ("đọc 2 người với"): người 1
  (`receiver`, a number or role ref), người 2 (`when.second`), the corner beside (`area` teammate, picked like the
  Inside teammate) and `minDepth` (default 5). Run in the area coordinator after the area rules, once per
  defender, first case that holds wins:
  1. người 1 in the corner's entry log first → LB takes người 2; 2. người 2 first → LB takes người 1;
  3. người 1 cuts inside (`in`/`under` on his perceived velocity) → LB takes người 2 and lets người 1 go to
     whoever's rules take him; 4. both at least 5 yd deep → LB takes the deeper, the corner (if free) the shallower,
     even outside the corner's area; 5. both stopped short of 5 yd → LB presses the one nearer his alignment spot.
  Before a read the LB zones (a zone-less LB gets the live lane zone, like Inside). "Press" is "Man người đó"
  (trail, no cushion); there is no jam at the line.
- Calls made for the user (marked as guesses in the playback, not corrected): cut inside = the existing in/under
  event; both short = both "dừng"; press target = the nearer one; the other one is left to the other rules.
- Cost: người 1 who aligns inside the corner's area is "out" at the snap (case 1), so case 3 needs him to start
  outside it. Reads are made once and kept.

## D-55 Simpler Bunch Killer: CB + LB/S read the two on their side (user request 2026-11-14)
- Context: the user asked to simplify how Bunch Killer runs: the CB and the S on one side watch the two
  receivers on that side; the first one out goes to the CB (man), the other to the S (man); if both run the same
  way (both out, both vertical) the CB takes the shorter and the S the deeper. Answers to the follow-up questions:
  "both out" = the other one is also running toward the corner's side when the first enters the corner's area;
  no out and no double vertical → zone, then pick whoever is left (D-53); change both Bangkok plays.
- Decision: the "Đọc 2 người" read (D-54) keeps two cases, decided once:
  a. người 1 or người 2 enters the corner's area first → the corner takes him, the LB/S the other; if the other is
     moving toward the corner's side at that moment (speed share ≥ 0.6, like the `out` event), the corner takes
     the shallower and the LB/S the deeper;
  b. both at least 5 yd deep → LB/S the deeper, the corner the shallower.
  D-54's "người 1 cuts inside" and "both short → press" are removed. The template now writes the pair rule plus
  the D-53 leftover rule, so with no read the LB/S zones and later picks whoever is left past 5 yd.
- The pair reads now run BEFORE the area rules in the coordinator, so the read hands the corner his man on the
  same tick his own "Người thứ 1" rule would have taken the first one in (needed for "both out").
- Seed v4: the Rush and Spy plays put LB on [Weak #1 · C] with CB2 and S on [Strong #1 · Strong #2] with CB1.
  Existing databases get this only where LB / S still have the inside rules a seed wrote (a snap backpedal on top
  is kept); untouched play notes get the new text. Edited rules are left alone.
- Calls made: direction "toward the corner's side" is measured from the LB/S's alignment toward the corner's;
  the "Inside (LB/S)" template stays in the list for other plays.
- Cost: before the read the corner and LB/S only zone, so a read can come late (Bunch Tight: Y's flat reaches
  CB1's area at ~1.4 s). A receiver who aligns inside the corner's area counts as "out" at the snap.

## D-56 Wristband print to PDF (user request 2026-12-04)
- Context: the user wants to pick offense plays and print them as a wristband card (same card for every player),
  on a chosen paper size A1–A6, with an adjustable layout, exported as PDF. Spec
  `docs/superpowers/specs/2026-12-04-wristband-print-design.md`, plan `docs/superpowers/plans/2026-12-04-wristband-print.md`.
- Decision: new `/wristband` page (nav, simple mode too). Offense plays filtered by formation / tag / name stand in for
  "playbooks" (there is no playbook record). Picked order = call numbers. Layout: paper, orientation, cols 1–6 ×
  rows 1–8, number size, name, cut lines; default A6 landscape 3 × 2, margin 5 mm. Picks and layout live in
  `Settings.ui.wristband`.
- Cell diagram: cropped to the players' starts, motion, routes and option stem/branches, padded 1.5 yd, widened to
  5-yd lines from the LOS; lines every 5 yd, LOS thicker; motion zigzag, option M / Z. Each play scaled to its cell;
  cells bigger than the A6 3 × 2 cell scale numbers and drawings up.
- Export (approach A, picked by the user over vector PDF and the print dialog): each preview page is captured with
  html-to-image (~300 dpi, capped at 16 M px / 16,384 px a side, so A1/A2 ≈ 140–200 dpi) into a jsPDF page of the
  chosen size, PNG with deflate. SVG colours are written inline before the capture (html-to-image drops class
  colours) and the sheet drops `dark:` classes (`FieldContext.print`), so it prints light in dark mode too.
- Calls made: each play at most once (no mirrored copies, user's answer); QB drop and read order not drawn.
- Cost: the PDF is an image (no selectable text); big sheets are softer than 300 dpi.

## D-57 Whip = hitch stem, then a flat break in or out (user request 2026-12-04)
- Context: the old whip went 2 yd inside on a slant, then 8 yd flat outside; the user wants it to look like a hitch
  that breaks in or out.
- Decision (user's choices): a hitch, then the other way: up to depth + 1, back to the depth leaning half a yard
  away from the break (default depth 5, 3–8), then 6 yd flat toward the break. Two templates: `whip-in` ("Whip in", new) and `whip` ("Whip out", same id as before, so
  saved plays and imports stay valid; their stored paths are unchanged).
- Route priors: `whip-in` gets the floor weight in new defaults. Settings saved before this keep their rows, which
  have no `whip-in`, so the defense's route guess ignores it there until the priors are reset.

## D-58 Block route (user request 2026-12-04)
- Context: the user wants a "Block" route drawn like a playbook diagram: a short line ending in a T bar.
- Decision: route-tree template `block`: one step up and 1 yd inside (default 1.5 yd, 1–3), end = stop, drawn with
  a T bar across the end instead of the arrowhead (editor, preview, thumbnails, matchup planned routes, wristband).
  A block keeps its `templateId` on manual point edits, so dragging its point keeps the T.
- Sim (user's choice): drawing only. The player runs to the end and stays a receiver the QB may throw to; no
  blocking contact. The defense's route guess (route priors) leaves `block` out: it is not a pass route, and with it
  the guess drifted toward a 1.5 yd stop (T-ENG-07 failed).

## D-59 Wristband colours per player (user request 2026-12-05)
- Context: on a wristband seen from a distance, players should find their route by colour alone; colours must stay
  readable in bright sunlight and never be confused with each other.
- Decision (user's choice): one colour per player letter, the same on every cell of the sheet; the player's token,
  route, motion and option branches all take it (dash patterns and M / Z labels unchanged). Fixed colours: X red
  #D91E2B, Y blue #1F4FD6, Z green #0A8A3C, C orange #E36A00, H purple #7B2CC9, Q black #111111, F brown #8A4B14,
  W pink #E0409A; other letters take the next free colour (teal #0E8A96 first), repeating only past the palette.
  Every colour has ≥ 3:1 contrast on white; no yellow or light tints (they wash out in sunlight).
- Only the wristband is coloured this way; the editor and other views keep their theme colours.

## D-60 Wristband crop: QB to LOS + 15 yd (user request 2026-12-05)
- Context: widening the crop to whole 5-yd lines left about 5 yd of empty field above and below most plays.
- Decision: each cell's diagram runs from 1 yd below the lowest point (the QB, usually) up to LOS + 15 yd, so every
  cell shows the same depth. A route deeper than 15 yd raises the top to 1 yd past its end. Lines stay every 5 yd
  from the LOS, only inside the crop. Supersedes the y part of D-56's crop; x is unchanged.

## D-61 Wristband: room behind the QB, header over the drawing (user request 2026-12-05)
- Context: a back or a route behind the QB had only 1 yd below it; the header strip took drawing height from
  every cell.
- Decision: when any point is behind the QB (role QB), the crop runs from 5 yd behind the QB (or 1 yd past the
  lowest point, if lower) up to LOS + 10 yd, so the depth stays about the same as D-60; a route deeper than 10 yd
  still raises the top to 1 yd past its end. Without anything behind the QB, D-60 holds (QB − 1 yd to LOS + 15).
- The diagram fills the whole cell; the call number and name sit on top of it, top left, on an 85 % white
  background (user's words: "render đè vào tên play"; their answer to the clarifying question was not received,
  so this reading is ours). A route end under the header shows faded.

## D-62 Wristband window: LOS − 10 to LOS + 10 yd for every play (user request 2026-12-05)
- Context: the user chose one fixed window for all plays, 10 yd behind the LOS to 10 yd past it.
- Decision: every cell shows y ∈ [−10, 10]; x is the visible part of the play, padded 1.5 yd, clamped to the
  sidelines. Paths are clipped to the window. A path that leaves through the top gets one yard number beside the cut,
  in the player's colour with a white halo: the depth of its first point past 10 yd (its break, or its end for a
  straight route, e.g. a go drawn to 15 shows 15). For an option route, the stem's cut, else the first branch's.
- The diagram fills the cell and is painted over the call number and name (the literal reading of "render đè vào
  tên play"); the text has a white halo and no box, so no route end is ever hidden.
- Supersedes D-60 and the crop part of D-61.

## D-63 Wristband: squeeze deep routes instead of cutting them (user request 2026-12-05)
- Context: with D-62's cut at LOS + 10, deep routes (Z in Bunch Tight, Z in Trips Flood) lost their arrowhead.
- Decision: a route (or an option stem with its branches, on one scale) that goes past LOS + 10 is squeezed into the
  window instead: 0–5 yd stays as drawn, everything above 5 yd is scaled linearly so the deepest point lands on
  LOS + 10; x is unchanged. The arrowhead stays. One yard number, in the player's colour with a white halo, sits
  13 px beside the first point that was past 10 yd (the break, or the end of a straight route), on the side the
  route does not go on to, kept inside the cell. x crop counts the whole route again.
- Supersedes the clipping and the cut number of D-62; the fixed window and drawing-over-header stay.

## D-64 Wristband depth number marks the break (user request 2026-12-05)
- Context: D-63 numbered the first point past 10 yd, so a corner breaking at 10 showed its end depth (e.g. 16) at
  the arrow. The user wants the number where the route is defined: a corner's "10" on its vertical, at the break.
- Decision: a squeezed route is numbered at its first turning point deeper than 5 yd (an option's stem end
  counts), beside that point on the side the route does not go on to. The number is the run's depth: from the
  route's start (the player, or the motion end) to the break, rounded, so it matches the route-tree depth.
  A squeezed straight run (go, the vertical end of a wheel) and a break at 5 yd or less (drawn true to scale) get no
  number. Supersedes D-63's number rule; the squeeze stays.

## D-65 Wristband: one layout for every cell of a sheet (user request 2026-12-05)
- Context: each cell cropped x to its own play, so a narrow play (Bunch Tight) was drawn bigger and its LOS sat
  elsewhere; a play with an option also got a wider label margin. The user wants every play laid out the same.
- Decision: the sheet computes one window (`sheetExtent`): x from −r to +r, r = the farthest reach of any play on the
  sheet (padded 1.5 yd, clamped to its sidelines), so the ball is centred; y = LOS − 10 to LOS + 10 (D-62). The
  option-label margin is applied to every cell when any play has an option. All cells therefore share scale, LOS
  height and ball spot. A diagram drawn on its own (no sheet) still crops to its play.

## D-66 Wristband: no field below LOS − 5, drawing on the cell bottom (user request 2026-12-05)
- Context: the 5 yd between LOS − 5 and LOS − 10 were empty on most plays.
- Decision: the crop's bottom is LOS − 5, or the deepest player / path point on the sheet if deeper, minus 1 yd so a
  token on that line is not cut (QB on −5 → bottom −6). The top stays LOS + 10. All cells still share this window
  (D-65). The drawing sits on the bottom of the cell; any spare height goes to the top, under the number and name,
  so routes rarely meet the header. Supersedes the LOS − 10 bottom of D-62.

## D-67 Wristband: cells fit the drawing, rows automatic (user request 2026-12-05)
- Context: cells split the page evenly by the user's rows, so a wide drawing left empty space between the name and
  the play. The user wants the wristband to save space and hold as many plays as possible.
- Decision: the user chooses paper, orientation and columns; each cell is exactly as tall as its header strip (call
  number, name) plus the drawing at full cell width for the sheet's shared window (D-65, D-66), capped at the page;
  rows = as many as fit, shown on the page as read-only ("N (tự động, vừa khít sơ đồ)"). Rows touch; any leftover
  height stays blank at the page bottom. The stored `rows` field is ignored. The number / drawing scale now follows
  the cell width only (≥ 1 × the A6 3-column reference). The header is a strip again (not overlaid, D-61/D-62),
  since a tight cell has no spare top. The sheet window is at least 10 yd each side of the ball, so an empty or
  narrow sheet keeps a sensible shape.
- Example: A6 landscape, the four sample plays: 3 columns → 2 rows (6), 4 columns → 3 rows (12, was 8 at 4 × 2).

## D-68 Wristband: small arrowheads, depth number tight to its break (user request 2026-12-05)
- Context: the route line ran to the arrow tip, so its square end poked out past the narrow tip; the heads were
  large for a small cell. The depth number sat a fixed 13 px left or right of the break, which in a bunch put it
  against a neighbour's route.
- Decision: wristband route arrowheads are 6 px long (was 9) and the line stops 0.6 of a head back from the tip,
  inside the head, so nothing pokes past it (`RoutePath` `arrowSize`; the editor is unchanged). The depth number is
  9 px (was 11) and is placed by `placeDepthLabel`: 16 directions around the break, from just clear of the point
  out to 10 px further; the spot with the most room from every drawn line, arrowhead and token wins (up to 3 px
  counts as fully open), then the one closest to the break; always inside the drawing.

## D-69 Vercel: every path serves the app (user report 2026-12-05)
- Context: the app uses browser history routing, so opening or reloading a deep link such as `/wristband` on Vercel
  asked the server for that file and got Vercel's 404.
- Decision: `vercel.json` rewrites every path to `/index.html`; Vercel still serves real files (`/assets/...`)
  first, and React Router picks the page. Asset URLs are absolute (`/assets/...`), so nested paths load them.

## D-70 Zone menu fits 5v5 flag (user request 2026-12-05)
- Context: the zone menu listed 19 presets, some of them tackle-football roles. 5v5 NFL FLAG has 4 defenders in
  coverage and 1 rusher on a 30-yd-wide field, so a 4-man underneath (two hooks + two flats) or a curl-flat
  defender does not exist, and deep-middle (14 yd) nearly repeated deep-third-M (10 yd).
- Decision: the menus (defender zone, match-rule zone) offer `ZONE_MENU_IDS`, 15 zones: deep-half-L/R, deep-third-
  L/M/R, deep-middle, flat-L/R, hook-M, shallow-half-L/R and the four quarters (D-49). curl-flat-L/R and hook-L/R
  are hidden, not deleted: old plays and imports keep them, and a defender that has one shows it at the top of
  its menu. deep-middle becomes the single-high safety: the whole width, 10–30 yd, drop point (0, 14) unchanged.
  The fallback zone (missing man target, passOff, "Chuyển sang zone") is the shallow half of the defender's side
  (shallow-half-L / -R), hook-M in the middle, instead of hook-L / -R. Simulations that hit the fallback or use
  deep-middle change.

## D-71 Backend for sign-in, teams, sync, share (user request 2026-12-11)
- Context: the app was local-only (IndexedDB, no backend). The user wants Google sign-in, personal sync across
  devices, teams that share plays, share links for outside viewers, and offline use. Free services only.
- Approaches considered: (1) Dexie Cloud realms, least code but free for ~3 users only and paid beyond; (2) Supabase
  with own sync, but the free project pauses after 7 days of low activity; (3) Vercel Functions + Neon Postgres +
  Better Auth + own sync.
- Decision: (3). Everything is our code on standard parts, free, never paused. Drizzle ORM (Neon in prod, PGlite in
  tests), `vite-plugin-pwa` for the offline shell. Server code lives in `server/` and stays framework-free (no React,
  Dexie, stores or UI imports, enforced by ESLint). Last write wins in server order is enough because most records
  have a single writer.
- Spec: `docs/superpowers/specs/2026-12-11-teams-sync-design.md`. SRS §16 holds the requirements.

## D-72 Import does not restore device seed state; replace clears only the active space (Phase 14)
- Context: with spaces (T14.6) and the settings split (T14.7), a JSON import writes into the active space, while
  `seedVersion`, `schemaVersion` and wristband picks are device state.
- Decision: a JSON import no longer copies `seedVersion` or `schemaVersion` onto the device row, in any space.
  Restoring an old backup used to re-add sample plays the user had deleted, and to run the seed upgrades on
  restored samples. Now neither happens.
- Import "replace" clears only the active space, is refused in a team, and in personal also deletes the synced
  records on the server.
- File `ui` no longer overwrites this device's wristband picks, except for the active space on replace.
- Code: `src/lib/io/` (T14.10). SRS FR-IO-02 notes this decision.

## D-73 Sync rules as built (Phase 14, T14.11–T14.16, checked end to end in T14.I2)
- Context: D-71 and the spec describe the sync plan. This records what was built and tested against the real
  server (unit tests over the in-process server app, e2e `22-sync` with two browser contexts of one account).
- **No last write wins.** Every push carries `baseVersion`; the server writes only when it still equals the stored
  version. A stale edit (or an edit of a record deleted elsewhere) is kept on the client as a new record named
  `<name> (xung đột)` in the same space and pushed as new; the original id takes the server copy. A stale delete
  is dropped and the record comes back on pull. A stale put whose `current` already holds exactly the local data
  (our own push whose response was lost) counts as accepted, not as a conflict; the comparison ignores key order
  and undefined members (jsonb reorders keys). FR-SYNC-04 ("last write wins") is superseded by this rule.
- **Delete of an unknown record** with `baseVersion: null` (created and deleted before it ever reached the server)
  is accepted with `version: 0`: nothing is stored, no tombstone, so a delete can never reserve an id. With a
  non-null base it is `stale`.
- **Schema versions per request.** An older client gets 426 `update-required`; a newer client than the deployment
  gets 409 `conflict` with message `server-outdated`. Nothing in either request is processed and the client keeps
  its outbox; later runs retry it.
  - 426: the header status reads "Cần tải lại" and the "Có bản mới, tải lại để đồng bộ" toast shows. Pulled
    records with a newer `schemaVersion` raise the same toast; they are skipped and the space's saved cursor is
    held below them. While one update toast is on screen, later ones merge into it instead of stacking.
  - 409 `server-outdated`: the app is not the one to update, so no reload prompt. The status reads "Lỗi đồng bộ
    (máy chủ cũ)", with the hint "Máy chủ cũ hơn ứng dụng…" as its title. Other errors stay "Lỗi đồng bộ".
- **Versions** come from a single counter row (`record_version_counter`, bumped with `UPDATE … RETURNING` in the
  writing transaction), so versions commit in order and a pull cursor never skips a later-committing write.
- **Tombstones** keep the row with `deleted = true` and `data = null`; pull sends them with `data: null`.
- **Cursors are per user and per space** (`syncMeta` key `cursors:<userId>`, one number per space). Every space of
  the user is sent on each pull; a space with no cursor yet is sent as 0 and gets all its records.
- **A space the pull no longer lists** (left, removed, deleted) is removed from the device, but only if this user
  had pulled it before. Records with a pending put are first copied into the personal space as
  `<name> (bản của tôi)` and queued; then the space's records, settings, outbox rows and wristband picks go.
- **Triggers** (FR-SYNC-07): app start, sign-in, `online`, 3 s after the last local write, every 5 min while
  visible, and window focus only when the last attempt (successful or not, `lastAttemptAt`) is over 60 s old. One
  run at a time per tab and across tabs (Web Lock `flagbook-sync`); triggers during a run collapse into one
  follow-up.
- **Request timeout** 30 s: a hung request is aborted and treated as offline, so it never holds the lock.
- **Push order** (T14.F). Each batch is taken from the whole outbox sorted by kind: puts of plays, athletes,
  lineups, matchups, installs, then settings; then deletes in reverse (installs, matchups, lineups, athletes,
  plays); `seq` within a kind. The server checks references in request order and a coalesced row keeps its old
  `seq`, so queue order could send an install before a matchup it now references. A `missing-ref` whose target was
  accepted earlier in the run, or is still queued for a put without `syncError`, leaves the row queued (no
  `syncError`); otherwise the record keeps `syncError` as before.
- **A record the database refuses** (T14.F; Postgres data error, SQLSTATE class 22 or 54, e.g. `\u0000` in a
  string, which jsonb rejects) is rejected alone as `invalid`; the other changes of the batch commit. Other server
  errors (database down) still fail the request with 500, and the client keeps the batch queued.
- **Session** (T14.F). Better Auth sessions last 90 days and roll forward (`updateAge` 1 day) while used. Only "no
  valid session" (no or bad cookie, unknown or expired token, Better Auth's UNAUTHORIZED) is a 401; any other
  session lookup error (database down) is a 500, and the client keeps its snapshot as offline instead of signing
  out. A session restored from the snapshot (offline start, 5xx) asks `/api/me` again on the browser's `online`
  event and after each successful sync run, while it is still offline.
- **Sign-out** pushes first; if changes are still unpushed it asks before dropping them. Then it deletes this
  user's synced spaces from the device and returns to `local`. A 401 from `/api/me` (the server ended the
  session) drops the snapshot and also deletes `migrated:<userId>`, so the next sign-in offers what was drawn in
  `local` meanwhile (moved, or the merge question).
- **First sign-in on a device** moves the `local` playbook into the personal space when the account is empty
  (samples included, seed ids re-keyed). When the account already has data, a dialog asks: "Gộp dữ liệu trên máy
  này vào tài khoản" (unchanged samples skipped, the rest re-keyed and pushed) or "Bỏ dữ liệu trên máy này" (the
  account is used as is; `local` stays on the device). Done once per user and device. Signing in again on a
  device that already migrated switches an active `local` space to the personal space (T14.F).
- **Offline on a fresh device (NFR-OFF-01).** The service worker uses `clientsClaim: true`: the first install
  controls the page it was installed from, so screens never opened online (the lazy editor chunk) load offline
  without a reload. There is no `skipWaiting`, so a later version still waits for the user's "update" prompt
  (`registerType: 'prompt'`, `src/app/pwa.ts`). Every JS chunk is in the precache manifest (`globPatterns`).
- Code: `server/sync/`, `src/sync/`, `src/store/syncStore.ts`, `pwa.config.ts`. SRS §16 (FR-SYNC-04) points here.

## D-74 Team rules as built (Phase 14, T14.17–T14.22, checked end to end in T14.I3)
- Context: D-71 and the spec describe the team plan. This records what was built and tested against the real
  server: `src/sync/__tests__/realServerTeams.test.ts` (the browser API client and sync engine over the in-process
  server app) and e2e `23-teams` (an owner and a member, two browser contexts of two test users).
- **Roles** are `owner` and `member`. Any signed-in user can create a team (name trimmed, 1 to 60 characters,
  create answers 201 with the new space) and becomes its owner. The owner renames, deletes, invites and removes
  members; a member can leave. The owner can neither leave nor be removed (409 `conflict`).
- **Status codes.** A caller who is not a member of a live team gets 404 `not-found` on every team route, so a
  team id reveals nothing. A member calling an owner action gets 403 `forbidden`. Lists answer JSON arrays;
  delete team, remove member, leave and revoke invite answer 204; rename answers 200 with the space (the client
  ignores the body).
- **Delete is soft.** `spaces.deleted_at` is set once; records and memberships are kept, and every live share link
  of the team is revoked in the same transaction. A deleted team answers like a missing one (404), and members'
  clients drop it on their next pull.
- **Invite links.** 32 random bytes (base64url), stored only as a SHA-256 hash; the URL `/join/<token>` is returned
  once, by create (201). The list answers `url: ''` and the client drops the field. A link is valid 7 days and
  has unlimited uses until revoked; `uses` counts only joins that added a member (accepting twice changes
  nothing). A revoked or expired link, or one of a deleted team, answers 410 `gone`; an unknown token 404. A removed
  member can rejoin with a link that is still valid.
- **Write rights** use one rule, `canWriteRecord` (`src/api/permissions.ts`), on both sides: personal always; team
  owner always; a member only for new records or records whose stored `createdBy` is theirs, never `settings`.
  The server reads `createdBy` from the stored row (never from the push), and stamps it with the session user on
  insert. A refused change answers HTTP 200 with `rejected [{ id, reason: 'forbidden', current }]`, where
  `current` is the stored record. The client turns a refused edit of an existing record into a "(bản của tôi)" copy
  in the personal space and takes the team copy back (D-73).
- **Read-only UI.** A team record the user may not write opens read-only. The editor shows "Play của <tên> —
  Nhân bản về của tôi để sửa" with the copy-out button and disables its tools. Its auto-save is enabled only when
  `useCanWrite` answers `true` (`editable` in `EditorPage`), so it never runs on a read-only play or while the
  rights load. The matchup page disables the controls that save, and its auto-save is gated on the same rights.
  The card's delete explains that only the creator or the owner may delete. While the rights are loading (session
  snapshot, `spaces` row) the editor and matchup page stay on "loading" and the editor store refuses edits, so no
  write can slip through before the rule answers.
- **Copy rules** (`planCopy` in `src/domain/copy.ts`, applied by `src/db/repos/copy.ts`):
  - closure: a play copies itself; a matchup copies its two plays, its lineups and their athletes; an install
    copies its matchups and everything they need;
  - matching: two records are the same when one is the other's origin, either way, or they share an origin. A
    matched dependency is reused, not copied again;
  - "Đưa vào đội" shows only in the personal space (the team picker shows even with one team). When the team
    already holds a match the user may write, it asks "Cập nhật bản trong đội" or "Thêm bản mới". Update keeps the
    match's id, `createdBy`, `originId` and version, and lists matched dependencies the user may not write, which
    stay as they are. When the match is another member's, a new copy is added with a notice. The user stays in the
    personal space;
  - "Nhân bản về của tôi" shows in a team, always adds a new copy, switches to "Của tôi" and opens it;
  - new copies get new ids, rewritten references, `originId` = source id and no `createdBy`: the server stamps the
    pushing user.
- **Removal on the client.** When a pull no longer lists a team (left, removed, deleted), the space-removal path of
  D-73 runs: pending puts become "(bản của tôi)" copies in the personal space, the team's rows go, a
  "Đã rời không gian: <tên>" notice shows, and the active space moves to "Của tôi". A push of a removed member
  answers `not-member`; that refusal is quiet because the pull that follows removes the space with its own notice.
- **Known gaps.**
  - Roster records (athletes, lineups) of another member are not read-only in the UI for members. The server still
    refuses the edit, and the client keeps it as a "(bản của tôi)" copy.
  - The owner's open team page does not refresh its member list when someone joins; it shows on the next visit.
  - A member who left, was removed, or whose team was deleted sees the same notice, "Đã rời không gian: <tên>".
    A pull only shows that the space is no longer listed, so the client cannot tell the three cases apart.
  - Test infra: `server/db/__tests__/schema.test.ts` T-SRV-05 (a PGlite migration test) can hit the 5 s Vitest
    timeout under the load of a full `pnpm test` run (1 of 6 runs in T14.I3). It passes when run alone.
- **Requirement tags.** The FR-TEAM ids follow SRS §16: 01 spaces and switcher, 02 teams, members and invite /
  join, 03 "Đưa vào đội", 04 "Nhân bản về của tôi", 05 write rights and read-only, 06 team settings. The
  T14.20–T14.22 commit messages used older tags (04 read-only, 05 copy in, 06 copy out). The code comments were
  retagged to the SRS in T14.I3; invite and join belong to FR-TEAM-02.
- Code: `server/teams/`, `src/api/permissions.ts`, `src/features/team/`, `src/db/permissions.ts`,
  `src/db/repos/copy.ts`, `src/domain/copy.ts`. SRS §16 (FR-TEAM) points here.

## D-75 Share link rules as built (Phase 14, T14.23–T14.25, checked end to end in T14.I4)
- Context: D-71 and the spec describe share links. This records what was built and tested against the real
  server: `server/shares/__tests__` (create, list, revoke, public view, the no-names test over a seeded space) and
  e2e `24-share` (a member shares an install whose matchup uses a lineup of named athletes; a fresh browser with no
  cookies and no storage opens it; the owner revokes; the owner shares plays in Simple mode and revokes in
  Settings).
- **What a link holds.** A share stores record ids, not a copy: the viewer sees the live records, and a deleted
  record drops out. `GET /api/shares/<id>` (no session, `cache-control: no-store`) answers the title, the kind, the
  plays, for an install its playable items, their matchups and those matchups' plays, and the space's `fields` and
  `defaultFormat`. The response is built by `toPublicShare` (`server/shares/publicShare.ts`), which copies named
  fields only (an allow-list): a field added to a record later stays out of links until it is named there.
- **What a link never holds:** athletes, lineups, a matchup's `offenseLineupId` / `defenseLineupId`, stat
  `overrides`, stats of any kind, and the space's `presets`, `tuning` and `routePriors`. Players show by their
  slot label (X, Y, CB1…). An install item stays only when its matchup and both plays are live.
- **Viewer** (`/s/<id>`, `src/features/share/SharePage.tsx`). The app skips its startup on `/s/` paths: it never
  opens or creates the local IndexedDB and registers no service worker; there is no session, sync, nav or sign-in
  prompt, only a "Flagbook" footer link (a full page load into the normal app). Feature flags are fixed to Simple
  mode, and the engine runs with the forced Simple sim input (D-26: avg stats for every slot, noise off, seed 1,
  anticipation 0.5) over default presets and tuning with the share's field settings, so playback can differ
  slightly from what the team sees with its own roster. A plays link shows a grid of read-only diagrams; an install
  link shows present-mode slides (← → items, N notes, L loop; no exit). Unknown, revoked and deleted-team links
  answer 404 and show "Link không còn hiệu lực"; so do `/s/` and `/s/a/b`, without a request. The page adds
  `<meta name="robots" content="noindex">`, and `vercel.json` sends `X-Robots-Tag: noindex` for `/s/(.*)`.
- **Create** (`POST /api/shares {spaceId, kind, recordIds, title}`): any member of the space (personal or team)
  may create. Not a member of a live space: 404. An id stored in another space: 403. An id that is missing,
  deleted or of the wrong kind, or an install share with other than one id: 400. At most 500 records (more is
  400; the dialog blocks it first). Title trimmed, 1 to 100 characters. Answers 201 with the share and its URL.
- **Revoke** (`DELETE /api/shares/<id>`): the creator or the space owner, while they belong to the live space.
  Another member: 403; unknown share or a caller outside the space: 404. Idempotent: a second revoke answers 204
  and keeps the first `revokedAt`. Deleting a team revokes all its links in the same transaction (D-74). A link
  keeps working after its creator leaves or is removed; the owner can still revoke it.
- **Deleted install.** An install link whose install was deleted answers 200 with `install: null` and no
  matchups; the viewer shows "Link này hiện không còn play nào để xem". A plays link whose plays are all deleted
  shows the same message.
- **Unsynced records.** A record drawn on this device may not be on the server yet, which the server answers with
  400. The dialog then runs one sync and retries once; a second failure shows "Không tạo được link: có mục chưa
  được đồng bộ…".
- **D-26 amendment.** The playbook's select mode ("Chọn play") also shows in Simple mode when a share space is
  available (signed in, online, a synced space), so plays can be shared without Advanced mode. "Xuất JSON" of the
  selection stays Advanced-only.
- **T-SHR-12.** Where sharing is not possible (signed out, the `local` space, offline) the "Chia sẻ link" control
  is disabled with the reason "Cần đăng nhập và có mạng" next to it, not hidden. (The test names still say
  "hidden"; the assertions check disabled plus the reason.) In Simple mode the select toggle itself stays hidden
  there, so the playbook shows no share control at all.
- **Lists.** "Link chia sẻ của tôi" on the team page (that team's links) and in Settings (every space, each row
  names its space) lists the caller's own live links with revoke.
- **Known gaps.**
  - The list shows only the caller's own links, also to the owner. The owner can revoke a member's link through
    the API but has no UI for it, so a departed member's link can be revoked from the UI only by deleting the team.
  - Free text the coach typed goes out in the link as written: play, matchup and install names, tags, player slot
    labels, play and matchup notes, install descriptions and coach notes, and the link title. The dialog warns
    only about notes ("Ghi chú sẽ hiện trong link").
  - No rate limit on the public endpoint. The 21-character random id (about 126 bits) is the only secret.
  - The server does not stop a non-owner from deleting a team play that another member's matchup uses; the
    matchup (and any link showing it) then loses that slide.
- Code: `server/shares/`, `src/features/share/`, `src/app/App.tsx` (`PublicApp`), `src/app/router.tsx`,
  `vercel.json`. SRS §16 (FR-SHR) points here.

## D-76 Public privacy page for Google sign-in (user request 2026-12-12)
- Context: Google only lets an External OAuth app leave "Testing" (where only listed test users can sign in)
  once Branding has a home page and a privacy policy link.
- Decision: a static `public/privacy.html` (Vietnamese), served at `/privacy.html`. It is plain HTML outside the
  React app, so it never opens the app or the local DB, and Vercel serves it before the SPA rewrite. It says what
  Google data is used (name, email, avatar), where synced data lives (Vercel + Neon), who sees team data and share
  links, and how to delete data. It holds no personal email; contact goes through the support email on the Google
  consent screen. Its text is not in `src/i18n/vi.ts` because it is not part of the React UI.
- Google Cloud project `flagbook-517503`: Branding home page `https://playbook-ashy-eight.vercel.app`, privacy link
  `https://playbook-ashy-eight.vercel.app/privacy.html`, authorized domain `playbook-ashy-eight.vercel.app`.
- Test: T-SRV-25.

## D-77 One API function reached by a rewrite (production check 2026-12-12)
- Context: the first production deploy answered `/api/me` but returned Vercel `NOT_FOUND` for every deeper path
  (`/api/auth/callback/google`, `/api/sync/pull`, `/api/shares/<id>`): outside Next.js a `api/[...path].ts` file
  only matches one path segment, so Google sign-in and sync could not work.
- Decision: the entry is `api/index.ts`, and `vercel.json` rewrites `/api/(.*)` to `/api` before the SPA rewrite.
  The function still receives the original URL and the app routes on it as before. Test: T-SRV-26.

## D-78 A production deploy applies migrations (production check 2026-12-12)
- Context: after D-77 every `/api` path reached the function, but sign-in failed with
  `relation "verification" does not exist`: the Neon database was empty because nobody had run `pnpm db:migrate`,
  and running it by hand needs the Neon connection string (a database password) on someone's machine.
- Decision: `vercel.json` sets `buildCommand` to `node scripts/vercel-build.mjs`. It runs `pnpm build`, then
  `pnpm db:migrate` only when `VERCEL_ENV=production`, with the `DATABASE_URL` Vercel provides at build time. A failed
  migration fails the deploy, so the previous deploy keeps serving. Preview builds share the production database
  (D-73 deploy checklist), so they never migrate. Manual `pnpm db:migrate` still works: Drizzle's journal skips
  migrations already applied. Test: T-SRV-27.

## D-79 The backup reminder only shows on this device's local data (user request 2026-12-13)
- Context: FR-IO-05 dates from when IndexedDB was the only store. Since D-71 a signed-in user's personal and team
  spaces sync to the server, so a reminder to export them nags about data that is already kept.
- Decision: the banner shows only when the active space is `local` (signed out, "Máy này"); in a personal or team
  space it never shows. The 14-day rule and the dismiss for the session are unchanged. Export stays available in
  Cài đặt for everyone.

## D-80 Play name suggestions from the drawn routes (user request 2026-12-13)
- Context: coaches get stuck naming plays. Design: `docs/superpowers/specs/2026-12-13-play-name-suggest-design.md`.
- Decision: a "Gợi ý tên" button next to the name of an offense play (hidden for defense and read-only plays) lists up
  to 3 names. Picking one renames the play as one undo step. `src/domain/playName.ts` (pure) names each route from
  its route-tree `templateId`, or else by shape in the receiver's local frame. It then finds the concepts Mesh, Smash,
  Flood, Four Verts, Levels, Stick and Slant-Flat, and builds `<formation> [Motion] <Concept>` followed by
  `<formation> <routes left to right>`. A name another play of the space already uses gets " 2", " 3"… No AI and no
  network (works offline). New requirement FR-ED-10 (P2).

## D-81 Freestyle replaces Matchup; Install hidden (user request 2026-12-19)
- Context: Matchup and Freestyle overlapped; coaches wanted to try any two plays together and tweak them.
  Design: `docs/superpowers/specs/2026-12-19-freestyle-replaces-matchup-design.md`.
- Decision, removed: the Matchup page and the matchup tab and count on Playbook; Random defense; the Matchup-only
  Advanced controls (seed, noise, run many, lineup, anticipation, debug overlay, per-player level). Old `/matchup/*`
  links redirect to `/freestyle`.
- Decision, hidden (code and data kept): Install, Present, "Thêm vào Install" and creating install shares.
  Already-shared install links still open in the share viewer.
- Decision, Freestyle: each side can load a saved 5v5 play of the active space ("Chọn play có sẵn"); it replaces
  that side and can be undone. Side labels show the source name, plus "•" when edited. "Lưu" opens a dialog, one row
  per side: edited and loaded gives overwrite or new play (default new); unchanged is skipped; drawn from scratch is a
  new play named from Gợi ý tên. Overwrite changes only the content (name, tags, notes kept) and is blocked, with a
  reason, when the original is in another space, deleted, or not writable. A save stays in Freestyle. Entry points:
  card "Thử trong Freestyle", Suggest "Mở trong Freestyle" (`/freestyle?offense=&defense=`).
- Data: Matchup and Install records stay on device and server, still sync, and stay in JSON export. Deleting a play
  no longer touches matchups or installs (FR-DAT-02); a hidden install with a missing play skips that item when
  Install returns.
- Sync caveat: a hidden matchup or install whose play was deleted is rejected by the server (`missing-ref`). While
  Install is hidden it stays local and is not synced, with no notice (`syncError` marks it until it is edited).

## D-82 Three underneath zones, LOS to 7 yd (user request 2026-12-19)
- Context: a coach wanted 3 short defenders to cover everything from the LOS to 7 yd. No menu combination did it:
  flat-L + hook-M + flat-R leaves 4 yd gaps, shallow-half + hook-M overlaps and starts at 3 yd, and curl-flat is
  off the 5v5 menu (D-70).
- Decision: new presets `under-L` [−15, −5], `under-M` [−5, 5], `under-R` [5, 15] (W = 30, scaled by W / 30),
  y [0, 7], drop points (∓10, 5) and (0, 5). They tile the width with no gap or overlap and line up with the
  deep-third columns. Kinds: under-L/R play like flats, under-M like a hook. In the 5v5 menu (now 18 zones), flip
  mirrors L ↔ R, accepted by import.
- Like every preset (D-29) the zone follows its defender: the three tile exactly when each defender stands on its
  drop point.
