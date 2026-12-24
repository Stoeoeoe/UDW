---
name: add-furnishing-object
description: Add furniture or clutter to a Vulcanus project so interior bakes furnish rooms with it - find or draw its art in a tileset sheet, give its tiles collision, write the object with tags and furnishing data (stance, clearance, slots, weight), add it to a building kit's room kinds, then validate and preview rooms by seed. Use for furnishing content; not for changing the furnishing code.
---

# Add a furnishing object

An interior bake furnishes each plan room that has a **kind** by its kit's rules. A rule picks objects by tag; each
object's own `furnishing` data says where it stands and what comes with it. This skill adds such an object end to end.
Read `Tools/Vulcanus/app/docs/interior-bake.md` (Furnishing section) and `Schemas/object.schema.json` first; they are
authoritative over this file.

In this repository the project is normally `Assets/Vulcan/0204project` (`vulcan.vproj`), the app is
`Tools/Vulcanus/app`, schemas are in `Schemas/`. Respect the project the user names.

## 1. Find or draw the art

- **Art already in a sheet:** find its tiles (tile index = row × columns + column). Check that no other object uses
  them and that the art does not bleed into neighbouring tiles. If it overlaps other art, ask the user to move it
  rather than cutting it apart.
- **New art:** draw it in the style of its neighbours.
  - Sample the palette from similar objects in the sheet (count the opaque colours of a few objects); do not invent
    colours. Light from the upper left, outline with the sheet's darkest brown, soften inner edges with mid shades.
  - Size it against existing furniture: render it beside a comparable object at 6× and look before placing it.
  - Find space with `python scripts/free-tiles.py <project> <folder>/<sheet>.vts <width> <depth>`; prefer a spot near
    related furniture.
  - The sheet's source is usually an `.aseprite` file with a `.png` export next to it. Back the `.aseprite` up to a
    scratch folder, then paste with
    `aseprite -b <sheet>.aseprite --script-param art=<png> --script-param x=<px> --script-param y=<px> --script scripts/paste-art.lua`
    (it refuses to cover drawn pixels), and export with `aseprite -b <sheet>.aseprite --save-as <sheet>.png`. On
    Windows Aseprite is usually under `C:/Program Files (x86)/Steam/steamapps/common/Aseprite/Aseprite.exe`; its
    "Could Not Find" lines are harmless.
  - Diff the old and new PNG: only the new art's box may change. If the `.aseprite` was saved later than the PNG
    before you started, the user has unexported edits: tell them they will be in the export.

## 2. Give it collision

Furnishing takes the floor under the tiles that collide, so collision is the object's footprint as well as what the
player bumps into. Decide how many rows from the bottom block: the bottom row for things standing against a wall or
tall things (barrels, cupboards, trees), every row for things you cannot walk across (beds, tables), none for things
on walls or underfoot (racks, rugs, small items). Then
`python scripts/collide.py <project> <object id> <rows|all>` fits a rectangle to each tile's drawn pixels. It keeps
hand-made collision and refuses tiles another object shares.

## 3. Write the object

Create `<id>.object.json` in the folder of similar things (e.g. `Props/Furniture/`) like its neighbours: `$schema`, `formatVersion: 1`, a namespaced `id`
(`base:` for shipped content), `name`, optional `description`, `tags`, `tilesetId`, `tiles` (offsets from the
top-left, with `tileIndex`), `furnishing`.

- **Tags** are how rules and slots find it. Reuse the project's existing tags (list them from all objects) before
  inventing one. Conventions so far: a kind tag (`bed`, `barrel`, `crate`), a category (`furniture`, `container`,
  `food`), `dining` for tables people sit at, `tabletop` for small things that stand on tables and shelves,
  `back-row` for furniture that lines a room's north wall in any room (cupboards, dressers, bookcases, wardrobes).
- **furnishing.stance**: `back-wall` (its back to the north wall: ovens, cupboards), `back-corner` (its back to the
  north wall, against a west or east wall, in a real corner: beds), `wall` (the north, west or east wall; the south wall is cut away:
  barrels, sacks, chests), `corner`, `free` (clear of every wall: dining tables, anvils), or none (anywhere; such
  objects lean on furniture and walls).
- **Wall decor** (`stance: "wall-hung"`, tag `wall-decor`) hangs on a room's north wall, `furnishing.hang` pixels
  above the floor line to its bottom. The baked north wall is the kit's inside back wall height (2.5 tiles,
  40 px, by default), so keep `hang` plus the art's height under that. It takes no floor and needs no collision; give it `on` slots for
  what hangs on it (herb bundles on a peg rack's pegs, items on a shelf).
- **Rugs** lie flat under everything on whole tiles and need no collision. `stance: "rug"` (tag `rug`) lies on open
  floor towards the middle of a room; `stance: "doormat"` (tag `doormat`) lies centred inside a door. A rug that
  comes with furniture is an `under` slot on it (below), with its own tag so only rugs of the right shape come:
  `table-rug` under tables, `runner` at a bed's foot. Draw rugs in whole tiles; the bake lays them as tiles.
- **furnishing.clearance**: tile rectangles from the object's top-left that stay walkable, usually the row in front
  of something used from the front: `[{ "x": 0, "y": <height in tiles>, "width": <footprint width>, "depth": 1 }]`.
- **furnishing.slots**: what comes with it. `{ id, tag, kind, x, y, chance }`: the chosen object's bottom centre goes
  on the point `x`, `y`, in pixels from this object's top-left. `beside` stands it on free floor near the point
  (stools at a table, nightstands at a bed's head, firewood by an oven); `on` stands it exactly on the point and draws
  it over this object (bowls on a table, a candle on a nightstand); `under` lays a rug on the whole tiles nearest the
  point (a rug centred under a table: x at the table's centre, y at its centre plus half the rug's depth). Measure surfaces from the drawn pixels (opaque
  bounds) rather than guessing; an item's tile bottom is its anchor, so items with empty rows at the bottom sit a
  little high. Objects with slots spread over the room, so give slots to an object that anchors a group.
- **furnishing.weight**: how often it is chosen against other objects with the same tag (default 1). A stand-in
  such as a bedroll gets a low weight against the real thing (bed 4, bedroll 1); it also stands in whenever the
  object chosen first does not fit.

## 4. Add it to the rooms

Room kinds live in the building kit (`Architecture/<kit>/<kit>.kit.json`, `roomKinds`); plan rooms choose one with `kind`.

- A rule is `{ id, tag, count: [fewest, most], perTiles?, perWall?, spread?, onlyIn?, near? }`. Rules run in order, so put what a room must have first
  (the bed in a bedroom). `perTiles` repeats the count for every that many floor tiles, `perWall` for every that many tiles of north
  wall (wall decor). `spread` keeps each object away from what already stands, for fillers. `near` keeps each object close
  to what already has that tag (a chest near the bed, sacks near the oven), so put the rule after the one it is near. Only
  `free` objects and objects with slots stand in the open; the rest touch a wall or an object that does. Put must-have
  rules first, then the `near` rules right after the rule they are near. Put free rugs and door mats last, so a rug finds the floor left open. Give door mats only to
  room kinds that have a door (not upstairs bedrooms), or the bake reports them as not fitting.
- Buildings, plan rooms and tagged areas (`floors[].areas`) carry furnishing `tags`. A rule prefers objects sharing
  those tags, and objects sharing an area's tag stand in it; `onlyIn` limits a rule to where its tag holds. So a
  themed variant (a fish barrel) needs the theme's tag besides the rule's tag (`barrel`, `fish`), not a new rule.
  Existing themes: `baker`, `fish`, `dairy`, `wine`, `herbalist`, `smith` (see `docs/interior-bake.md`). Never use a
  slot tag (`tabletop`, `herbs`, `jug`, `candle`, `stool`, `firewood`…) as a theme tag, or themed objects land in slots.
- If the object's tag is already used by the right rules, it is already in; adding a weight may be all that is
  needed. Otherwise add or change a rule. Things that come with a group belong in slots, not rules.
- Edit kit JSON textually or rewrite only the `roomKinds` block; keep the rest of the file's formatting. If the user
  has the kit or object open in Vulcanus, tell them to reopen the project before saving there.

## 5. Validate and preview

- From `Tools/Vulcanus/app`: `node <skill>/scripts/validate.mjs ../../../Schemas object <project>/objects`, and the
  same with `tileset` for the sheet's `.vts` and `building-kit` for the kit.
- Preview the rooms the way a bake furnishes them: copy `scripts/furnish-preview.test.ts` into
  `Tools/Vulcanus/app/src/lib/buildings/`, run it with vitest (from uppercase `C:\` in PowerShell on this machine)
  with `FURNISH_PROJECT`, `FURNISH_BUILDINGS` (building IDs), `FURNISH_SEEDS` (such as `0,1,2`), `FURNISH_OUT`
  and optionally `FURNISH_KINDS` (room kinds to try without editing buildings), delete the copy, then
  `python scripts/render-furnished.py <project> <out.json> <png> [zoom] [wall height]` and look at the picture;
  it draws the north wall faces so wall decor shows. Try a small and
  a large room, and several seeds. Each panel lists the rules that did not fit.
- In the editor the same preview is the building's Interior view, with its furnishing seed and **Furnish another
  way**; the user can bake from there.

## 6. Report

Say what was drawn or found and where, which tiles got collision, the object's tags and furnishing, which rules or
slots now use it, the validation result and the preview's path, and what still looks wrong. Do not commit unless
asked; the art files are the user's.
