# Terrain maps and the terrain editor

Status: design draft, 2026-12-20. Nothing here is built yet unless it says so.

## Goal

A map is a terrain, not a stack of tile layers. You paint heights, ground materials and water with brushes in
Vulcanus. You draw roads and rivers as curves, and you place objects, buildings, stamps, anchors and triggers. Unity
builds everything else from that: the ground's look, the cliffs, the collision and the navigation.

Every map runs on the one 3D runtime. The 2D map runtime goes away.

## What a map holds

| Part | Authored as | Stored as |
|---|---|---|
| Terraces | level brush, ramp and ladder tools | a level per tile, ramps and ladders (today's `relief`) |
| Rock and mountains | rock brush | see [Rock and mountains](#rock-and-mountains) |
| Ground materials | material brushes | weights per material (see [Ground materials](#ground-materials)) |
| Sea | levels below zero | part of the terraces |
| Ponds and rivers | water brush; rivers also as curves | a water mask; river curves like roads |
| Roads | curves | `spatialPrimitives.paths` (today's roads) |
| Stamps | placed tile art | a tile image at a tile position |
| Objects, buildings | placed | today's object and building layers |
| Anchors, triggers, links | placed | today's spatial primitives |

Nobody paints collision. It comes from the terrain, the water, the objects and the buildings.

### Terraces

Walkable ground stands on whole levels, one per tile. A drop between levels is a cliff. You go up through ramps,
stairs or ladders. This is what the runtime already does (`MapTerrain`, `CliffCollision`, `WorldMaps.CanStep`).

A map with no painted heights is flat ground at level 0.

### Ground materials

Each cell (4×4 per tile) holds a weight per material, and the ground blends between them. To start with, a cell
blends at most two materials (beach into grass, for example). The stored format holds weights so more can come later
without a format change. One material on a tile is a full weight (255) on all its cells.

The terrain palette's surfaces (`terrain/*.terrain.json`) stay the materials. Whether a tile can be farmed comes from
its material.

### Stamps

Stamps are tile art placed on the ground: a flower patch, a painted path piece, a mosaic. They are drawn in their
authored colour over the ground material, follow the terrace they stand on and take its shadows. They have no
collision. They replace visual tile layers.

## Rock and mountains

Mediterranean islands have steep cliffs and exposed rock, and some rise into mountains. Terraces alone give only
stepped cliffs.

- **Rock** is a separate kind of ground, painted with its own brush. It is drawn as exposed stone and cannot be walked
  on.
- Rock can rise above the terraces around it, into a mountain, or fall to the sea as a cliff face.
- Paths through rock are terraces cut into it: the walkable ground stays terraces.
- Island generation prefers terraces and adds rock where the shape calls for it (coastal cliffs, a peak).

Rock stores its height like terraces: rock tiles keep a whole level like terraces, plus a rock flag. One height
field and one set of brushes serve both. Collision is simple (rock blocks), and cliffs and the 3D view need no second
height model. Unity breaks up rock surfaces and faces with noise, so a mountain reads as rough stone, not as stairs. If
that still looks too stepped, rock can later store a free height on top of its level.

## Vulcanus editor

The map editor works like the building editor: a 2D top view where you paint, and a 3D view of the result beside it.
It grows from what exists: the elevation brush, ramp and ladder tools, the water brush and `Map3DLayerView`.

The 3D view starts simple: heights, cliffs and flat material colours. It does not have to match the game's look. Unity
stays the judge of the final look.

## What goes away

- Visual tile layers on maps (replaced by stamps), tile collision, the collision tile layer and the `FarmLand` layer.
- The 2D map runtime: tilemap collision, `IndoorWallBake` and the flat-map import path in `MapImporter`.

The 2D runtime and `indoor` stay until interiors have a 3D answer: building interiors bake into tile maps with floors
today (`interiorBake.ts`). Interiors still need fixing; that is planned separately.

`map-1` and `map-2` are converted, not deleted: many play tests, Fabia's routine and two cutscenes use `map-1`.

## Steps

One reviewable chunk each, in this order:

1. **Stamps.** Built: a stamp layer holds rectangles of tileset tiles, and outdoor maps paint them into the ground
   texture under farmland. Map-1's Ground tiles are stamps now. Visual tile layers go in the clean-up.
2. **Ground material weights.** An outdoor map's main terrain layer stores `groundWeights` in place of `terrainData`:
   each terrain's weight per cell at 4×4 cells per tile, 0 to 255, adding up to 255 (format built; maps converted). A
   tile's main terrain covers most of its cells. Built: a soft brush in Vulcanus (size, strength, fading edge) that adds
   weight, and Unity drawing a blend as a ragged per-texel mix, at most two materials per cell.
3. **Rock.** A rock brush, a rock flag on the terrain, and Unity drawing rock as rough stone that blocks. Built: `relief.rock`,
   one flag per tile in the order of `levels`, painted with the Elevation layer's **Paint Rock** brush (a right-click
   removes it). Rock lies on land only, never on a ramp or a ladder; Unity checks this on import. Unity draws rock tops
   with the terrain palette's **Rock** surface, and nothing walks, routes or steps onto rock: the walkable area leaves it
   out, so the enclosure walls it off. Still to come: rock raised above its level by noise, with rock faces.
4. **Vulcanus 3D view.** A simple 3D view beside the 2D paint view: heights, cliffs, flat material colours.
5. **Clean-up.** Remove visual tile layers, tile collision, the collision tile layer and `FarmLand` from outdoor maps.

Interiors and the 2D runtime are planned separately.
