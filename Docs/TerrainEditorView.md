# Vulcanus game view: how the map editor feels, looks and behaves

Status: agreed 2026-12-21. 4a is built (the view, panning and zooming); the rest is planned. Parent plan: [TerrainEditor.md](TerrainEditor.md).

## The idea in one paragraph

An outdoor map is edited the way it is played: through the game's camera, with cliffs, terraces, water and (later)
rock and buildings standing up as they do in Unity. You shape the world with brushes and place things on it, and you
see the result while you paint. The flat top view stays as a precise layout mode. You switch between the two without
losing your place, your tool or your selection. Indoor maps stay flat.

## How it should feel

- **Like painting a landscape, not filling a grid.** Brushes are round and soft, strokes are continuous, and the
  ground answers under the cursor within the same frame.
- **What you see is what the game shows.** Same camera, same shear, same scale. Vulcanus is not the judge of the final
  look (Unity is), but shapes, heights, edges and positions match exactly.
- **Crisp, pixel-true.** Zoom goes in whole steps so texels stay square and sharp; nothing is smoothed or blurred.
- **Nothing surprising.** The brush outline shows exactly the cells a dab will change. A click lands where the cursor
  points on the visible surface. Every stroke undoes in one step.
- **The tools don't change between views.** A tool works the same in the game view and the flat view; only how the
  map is drawn differs.

## How it looks

### Camera

- The game camera: top-down with the game's shear. A point at map position (x, north, height) shows at screen
  (x, north + height). South-facing walls show; north-facing walls are hidden behind their tops.
- Orthographic, no perspective, no rotation.
- Zoom in whole steps of a quarter tile (4 px at 16 px tiles), from a quarter of 1× to 8×.
- **A map opens fitted** (decided): the whole map in the window, at the largest whole zoom step that fits.

### Drawing stages

The view grows richer step by step. Each stage replaces the one before:

1. **Flat colours (built, 4a).** Ground cells in their terrain type's colour blended by weight. Sea and ponds in two
   blues. Walls in one cliff colour, shaded by which way they face.
2. **Ground art.** The palette's ground art per material, mixed per texel the way Unity does it, so blends look the
   same in both programs.
3. **Placed things.** Stamps drawn on the ground. Objects, entities, anchors and triggers as their sprites or
   markers, standing at their tile's height. Buildings as their baked exterior mesh.
4. **Rock.** The ragged rock meshes from 3d.

Colour is authored colour in full sun (no day-night, no darkening by light). Shadows are not drawn in Vulcanus.

### Overlays

- **Brush outline:** a ring drawn on the surface under the cursor, following terraces and walls, with an inner
  ring where the soft edge starts. The cells the dab will change are tinted faintly.
- **Hover:** the tile or cell under the cursor gets a thin outline on its top. The status bar shows tile x/y, cell,
  level (or rock height later) and the main material.
- **Grid:** optional tile grid drawn on the ground tops (off by default, toggled like in the flat view).
- **Existing overlays** (collision, navigation cost, terrain) draw on the ground tops at their tile's height.
- **Selection:** selected things get the same highlight colour as in the flat view.

## How it behaves

### Mouse and keys

| Input | Does |
|---|---|
| Left button | Uses the tool (paint, place, select) |
| Right button | The tool's second action (lower, erase, remove), as it is in the flat view today |
| Middle drag, or Space + left drag | Pans |
| Wheel | Zooms one step about the cursor |
| `F` | Fits the map in the window |
| `[` and `]` | Brush size down and up |
| Alt + click | Picks what is under the cursor into the tool (its material, level or water body) |
| Ctrl+Z, Ctrl+Y | Undo, redo through the map's history |
| The toolbar's mountain button | Switches between the game view and the flat view |

Today's 4a pans with a left drag. That moves to middle drag and Space + drag in 4b (decided), because the left button
belongs to the tools.

### Picking: what is under the cursor

The view casts the cursor as a ray along the camera's view direction and takes the **first surface it hits**: a
ground top, a wall, the sea or a pond. Tools receive the map position of that hit (x, north, height) and the tile and
cell it falls in, exactly what the flat view hands them today.

- **On a top:** that cell.
- **On a wall:** the cell at the top of the wall, so painting a cliff edits the terrace it belongs to.
- **On water:** the water's cell, with its water body.
- **Ground hidden behind a tall wall or rock** cannot be picked in the game view. Use the flat view for it, or pan.
  (Walls are at most a few tiles high, so little ground is hidden; rock can hide more. Fading rock near the cursor
  was considered and left out for now.)
- **Off the map:** no hit, and the brush does nothing. A stroke that leaves the map and comes back continues.

### Brushes

These hold for every brush (ground materials, levels, water, later the Mountain brush):

- **Dabs follow the cursor** at a spacing of one cell, so a fast stroke leaves no gaps and a still cursor doesn't keep
  adding.
- **The stroke's surface is fixed at the first dab.** A brush that paints the ground keeps painting the terrace it
  started on: it doesn't jump onto a higher terrace when the cursor passes over a wall in front of it. (A level
  brush that raises ground would otherwise climb its own wall.)
- **One stroke is one undo step.**
- **The mesh updates during the stroke**, not only on release. On a 64×64 map a rebuild must stay under one frame.
  If it doesn't, only the region the stroke touched is rebuilt.
- **Size, strength and soft edge** are in the tool panel, as today. Size is in tiles.

### Each tool in the game view

| Tool group | In the game view |
|---|---|
| Ground material brush | Works as in the flat view. |
| Level brush, ramp, ladder, erase | Work as in the flat view. Ramps and ladders show their direction on the hovered tile before you click. |
| Rock flag (3a) | Not ported: it goes away with 3c. |
| Mountain brush (3c) | Built for the game view first. Left raises, right lowers, while held. |
| Water brush, erase, currents | Work as in the flat view. Currents draw as arrows on the water. |
| Stamps: place, select | Work as in the flat view; the stamp lies on its terrace. |
| Objects, buildings, entities: place, select, move, delete | Place on the picked tile; drag to move; the ghost stands at the height of the tile under it. Needs drawing stage 3. |
| Anchors, triggers, links | Work as in the flat view, drawn on the ground tops. |
| Select (global) | Works as in the flat view. |
| Tile layer tools (stamp, random, erase, fill, autotile) | Flat view only. They go away with tile layers (step 5). |
| Collision shapes | Flat view only. Collision on outdoor maps comes from the terrain (step 5). |

When a tool works only in the flat view, its toolbar button stays enabled, and choosing it switches to the flat view
(decided).

### Switching views

- The point at the centre of the window and the zoom stay the same across the switch (the same ground point, not
  the same screen point, since heights move things up the screen).
- The tool, its settings, the selection and the hover stay.
- **Outdoor maps open in the game view** (decided). The flat view is one click away. Indoor maps open flat and have
  no switch.

### Speed

- Opening a 64×64 map in the game view takes under half a second.
- Painting stays at 60 frames a second on a 64×64 map.
- The view draws only when something changed (a stroke, a pan, a zoom, a resize), not every frame.

## What it is not

- No free orbit, tilt or perspective camera. Unity's camera is the only camera.
- No lighting, shadows or day-night in Vulcanus. Unity shows those.
- Not a replacement for Unity's play test: walking, collision and navigation are still checked in the game.

## Steps for 4b

Each step is one reviewable chunk:

1. **Picking and the cursor.** The ray adapter, the hover outline, the brush outline on the surface, the status bar
   readout. Pan moves to middle drag and Space + drag; `F` fits. The map opens fitted.
2. **Brushes.** Ground material, level, ramp, ladder, erase and water tools take positions from the ray adapter. The
   stroke keeps its starting surface. The mesh updates during strokes. The game view becomes the default for outdoor
   maps.
3. **Placed things.** Drawing stage 3, and the stamp, object, building, entity, anchor and trigger tools.
4. **Ground art.** Drawing stage 2, in three chunks (decided 2026-12-21): 4-1 materials, 4-2 details and pond
   beds and banks, 4-3 roads. It is an exact port of Unity's painter (`groundPaint.ts`), checked by a parity test: Unity
   (`GroundPaintParityTests`) and Vulcanus paint the same fixture (`Assets/Tests/GroundPaint`) and must match its image
   texel for texel. Built in 4-1: each cell's materials, rounded sand edges, blends mixed per texel, ground keeping to
   its level, tile art with weighted variants and variations, and the rim tint; the game view paints the whole ground
   when it opens and, after a change, only the tiles around it. Built in 4-2: pond beds as mud with their banks (wet
   mud at the waterline, damp ground beyond), ponds drawn per texel over them, and each material's details, drawn from
   .NET's seeded random sequence as Unity draws them; a repainted block replays the whole sequence and keeps the
   stamps over it. With sea: the seabed's shelf over the terrain palette's beach slope (moved there from Unity's sea
   profile, decided 2026-12-21), each texel's distance inland, shore variations, beach details and the exposed grass
   in the alpha; the game view keeps the measured coast while the relief stays the same, and repaints the whole
   ground when a tile by the sea changes. Built in 4-3: roads from the map's `island-road` paths with a `surface:`
   terrain, as Unity imports them: solid roads keeping to their level, their edges swelling, tufted and blended, faded
   towards gaps, with a darker rim and on wide roads a worn middle and ruts; patchy trails as trodden or bare patches.
   A changed road repaints the tiles around it and the road. Not yet: patches (no terrain file sets them).

Then 3c (the Mountain brush) builds on step 2.

## Testing

- Headless unit tests for the ray adapter: a top, a wall, water, off the map, and a terrace hidden behind a wall
  map back to the expected cell.
- Headless tests for strokes keeping their starting surface.
- One hidden e2e test per step that paints in the game view and checks the saved map, plus a screenshot for review.
