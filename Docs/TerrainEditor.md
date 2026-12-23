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

Mediterranean islands have steep cliffs and exposed rock, and some rise into mountains and sea cliffs: white limestone
first, red volcanic rock later. Terraces alone give only stepped cliffs.

- **Rock heights** are painted with the **Mountain** brush (raise and lower, size, strength, soft edge): a free height
  per cell, at 4×4 cells per tile like the ground weights, in texels from level 0. Where a cell's rock stands above the
  ground, it is rock. Rock may stand in the sea, as sea stacks.
- Nothing walks on rock. Paths through rock are terraces cut into it: the walkable ground stays terraces.
- A rock mass reads as one cliff, not a stair of levels: its steep parts are faces, its gentle tops show whatever
  ground is painted there. Rock is also a paintable ground material, so a top can be bare rock or grass and scrub.
- Vulcanus builds the rock as ragged procedural meshes from the painted heights (noise, ledges, rock layers), textured
  with the rock's face art and lit like buildings, and bakes them like buildings: a mesh with colour, normal and
  height images that Unity imports. One generator serves the editor and the game.
- Island generation prefers terraces and adds rock where the shape calls for it (coastal cliffs, a peak).
- Later (after 3e): rock types, each a set of shape values (layer height, ledge width, warp, crags) and its own art
  (ramp and detail sprite), such as limestone and red volcanic; and rock pieces (boulders, overhangs, ledge pieces,
  plant tufts) placed by hand or scattered along ledges and feet, baked into the rock's images with the same light,
  outline and export. The rock surface is a height field, so overhangs and arches come only from pieces.
  Decided 2026-12-21: types first, then pieces. A rock type is a terrain palette file
  `terrain/<name>.rocktype.json` (`base:` id; layer height, ledge, layer wander, warp, crags; a five-shade ramp, an
  outline and a tiling detail sprite), edited in the Terrain editor. The Mountain brush picks a type and stores it per
  cell; types blend where they meet. Red volcanic is the second type. Chunks: types-1 the format, limestone moved into
  `terrain/limestone.rocktype.json` and `assets/terrain/LimestoneDetail.png` (its `.sprite` source beside it), the
  map's rock using the palette's first type; types-2 the type per cell, the brush's picker and blending; types-3 the
  Terrain editor UI; types-4 red volcanic art. Built: types-1. Built types-2: `relief.rockTypes`, each cell's type id
  ('' where the rock height is 0), stored as runs over a list of ids beside `rockHeights`; the Mountain brush's type
  picker (default the palette's first type) stamps its type on cells it raises, across the brush's stronger half or
  where a cell had none, so a soft rim does not repaint a neighbour; each type's cells are spread by two box blurs so
  shapes blend over about a tile, each grid point taking its types where its warped shape is read; the art draws one
  material per type, each texel showing one type by a clumped dither, and the bake outlines each edge in the colour of
  the type beside it. Unity is unchanged: it reads only the bake. Built types-3 (user 2026-12-21: listed in the Terrain group, a
  sample preview, create but no delete): rock types are terrain resources beside the surfaces, each its own tab, undo
  and save unit (`terrain:<id>`); the Terrain editor edits name, shape values, ramp, outline and detail sprite, beside
  a fixed sample cliff baked as the game view bakes rock under the project's game light; out-of-range values are
  shown and refused on save; "New rock type from this" writes a copy (`<namespace>:new-rock`, then `-2`, ...) and
  lists it in the palette.

## Vulcanus editor

An outdoor map's main view is 3D, through the game's camera: top-down with the game's shear, so faces show as they do
in the game. A switch shows the flat top view for precise layout. Brushes and tools work in both: in the 3D view the
pointer is cast as a ray onto the terrain and hands the tools the map position under it.

**The indoor editor stays roughly as it is** (user, 2026-12-21): the flat 2D view, tile layers, the layer panel and
today's tools. Everything below that changes the map screen (the game view, the map outline, regrouped tools, removing
tile layers) is for outdoor maps only.

A throwaway prototype shows the outdoor editor's intended end state: https://claude.ai/artifact/WUTNNxNRB3HhBaSBjmjDAE.
Beyond the steps below it adds two outdoor-only changes to the map screen, built with the clean-up (step 5):

- a **map outline** (terrain, water, roads, stamps, buildings, objects, anchors and triggers) in place of the layer
  panel;
- **tools grouped by what they shape** (ground, terraces, mountain, water, roads, place), each one button with its
  settings beside the map.

The 3D view starts simple: heights, cliffs and flat material colours, then the baked rock. Unity stays the judge of the
final look. How the view feels, looks and behaves: [TerrainEditorView.md](TerrainEditorView.md).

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
3. **Rock, first take.** Built, then removed in 3c: a per-tile rock flag (`relief.rock`) with a Paint Rock brush, and
   in Unity a Rock surface on rock tops and blocking. The free-height rock below replaces it.
4. **Vulcanus 3D view** (before the rest of rock).
   - 4a: a three.js view of outdoor maps through the game's camera: heights, ramps, cliffs, flat material colours and
     water, with a switch to the flat top view.
   - 4b: the existing tools and brushes work in it through the ray adapter.
   - Then rock: 3c `rockHeights` and the Mountain brush; 3d the ragged limestone rock mesh in Vulcanus; 3e bake and
     export to Unity, with blocking, collision and shadows. Built in 3c-1: `relief.rockHeights` (texels from level 0
     per cell, stored as runs); the rock flag is gone from Vulcanus and Unity, so Unity has no rock blocking until 3e.
     Built in 3c-2: the Mountain brush with the elevation tools (grows while held, from the ground's top; a right-click
     lowers; size, strength, hardness). Until 3d the game view draws rock as a smooth height field, steep parts in
     lit rock grey and gentle tops in the ground's colour, lit the same way; the flat view shades rock grey by height.
     3d-1 (shape): the ragged rock surface (`rockMesh.ts`, 8 points per tile, seeded by the map's id): the painted
     shape warped sideways so outlines wander, broken into layers of ledges and risers where steep, with crags; only
     broad gentle tops of the unwarped shape show the ground. 3d-2 (look): limestone art in the sprite palette's `stone`
     ramp, each texel shaded by its place in the layers and nudged by a hand-drawn tiling detail sprite
     (now `assets/terrain/LimestoneDetail.sprite`, see rock types); while the rock changes the game view draws it live with the away tint,
     and after each change it bakes it like a building (game camera, 16 texels per tile, silhouette outline, `gameLit`
     with the rock's own shadows; its ground shadow is left out). The bake stays in memory: files and export are 3e.
     3e-1 (export): saving a map with rock writes `maps/baked/<map file>/` (each mountain's unlit art, normals and mesh as
     `rock_<number>.*`, mountains over 32 tiles cut into pieces (`rockCut.ts`) and each rock placed on its own (`rockPieces.ts`) a piece too, the whole rock's heights, and
     `rock.vrock`, which lists the pieces; since game-view step 4-1 broad tops show the ground painted under them, in the view and the bake); Unity imports it as a prefab with
     one renderer per piece and a `BakedRock`, the map importer requires it when the map has rock, and the terrain map draws it and adds its heights
     to the shadow field. 3e-2 (blocking): rock collision along its outline in 4-texel cells, like the shore, in 2D
     and as a 3D wall; navigation blocks the tiles whose centre is rock.
5. **Clean-up.** Remove visual tile layers, tile collision, the collision tile layer and `FarmLand` from outdoor maps.
   Indoor maps keep theirs. The outdoor map screen gets the map outline and the regrouped tools.

Interiors and the 2D runtime are planned separately.
