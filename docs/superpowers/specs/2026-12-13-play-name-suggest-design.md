# Play name suggestions (short design, 2026-12-13)

## Intent
When a coach can't think of a name for an offense play, the app suggests names from the routes on the field.

## Goals / non-goals
- Goal: one button next to the play name field that offers 2–3 names. Clicking one sets it, and Ctrl+Z undoes it.
- Goal: it runs on the device only, with no AI and no network.
- Non-goal: defense plays. The button is offense only.
- Non-goal: renaming plays on its own. The coach always picks.

## Approaches
1. **Concept first, then the route list (chosen).** Recognise each receiver's route. Name a known concept when one
   is found ("Trips Smash"). Otherwise join the routes left to right ("Trips Slant-Go-Out").
2. A route list only. Simpler, but long names that don't match how coaches talk.
3. An LLM call. This needs a network and an account, which goes against "works offline without an account".

## Design
- **Pure domain module `src/domain/playName.ts`** (NFR-ARC-01):
  - `routeName(slot)`: a route made from the route tree keeps its `templateId`. Otherwise the shape is classified in
    the receiver's local frame (`outwardSign`), using the last segment's direction, the break depth and earlier
    lateral moves. The result is one of the route-tree names (slant, out, in, go, post, corner, hitch, curl, comeback,
    flat, drag, wheel, out-and-up, sluggo), or null when the shape is too short or unclear. An option route is named
    "Option".
  - `findConcepts(play)` returns, in priority order: Mesh (two drags in opposite directions), Smash (outside
    hitch/curl + inside corner on one side), Flood (deep go/corner + out + flat on one side), Four Verts (≥ 4 go),
    Levels (two ins on one side at least 3 yd apart), Stick (hitch/curl + flat on one side) and Slant-Flat (outside
    slant + inside flat).
  - `suggestPlayNames(play, takenNames)` returns up to 3 names. Concept names come as `<formation> <Concept>`, then the
    route list. "Motion" goes after the formation when the play has a motion. A name already used in the space gets
    " 2", " 3"… added. It returns [] when no receiver has a route.
- **UI:** a "Gợi ý tên" button in the editor top bar (desktop and phone) opens a small list. Picking a name applies
  `setMeta({ name })` as one undo step. The button is disabled, with an explanation, when no route is drawn, and is
  hidden for defense and read-only plays.

## Left to the builder
The exact geometry thresholds, checked against the route-tree templates and the seed plays (Mesh, Smash, Trips
Flood must name their own concept).
