# Pixel world (proof of concept)

A 3D world drawn as 16 px pixel art, built at runtime from 2D maps. Open `Assets/Scenes/PixelWorldPoc.unity` and
press Play; WASD moves a walker among scattered market stalls and trees, and the camera follows it.

## Coordinates

The logical grid stays on XY with one unit per tile, as in the rest of the game. Height rises towards the camera
along -Z; one level is one unit (16 px of cliff).

`PixelWorldCamera` uses a sheared orthographic projection: a point at (x, y) with height h appears on screen at
(x, y + h). Ground tiles and south-facing upright faces therefore both show one texel per pixel. Depth runs along
(0, 1, 1), so the depth buffer sorts by "further north or lower is further away". East, west and north faces are
never visible.

The camera renders into a low-resolution target whose size is even and snapped to whole texels, shown at the largest
integer scale that still fits `referenceResolution`. The focus's sub-texel remainder moves the shown image by whole
screen pixels, so scrolling is smooth without mixels. It uses the 3D `PixelWorldRenderer`
(`Assets/Settings/PixelWorldRenderer.asset`, renderer index 1); game scenes stay on the 2D renderer.

## Generation

`WorldMapGenerator` (a session service in `GameServices`) produces `WorldMaps`: a level map from two octaves of simplex
noise and a ground map with dirt along Voronoi cell borders and in simplex patches. `TerrainMeshBuilder` turns the
maps into one mesh of tile tops and south cliff faces, one cliff tile per level.

Tops mark every level change next to them, from the level map (`PixelLightTop` in `PixelWorld.hlsl`): west and east
drops get a three-texel side face inside the top with an outline on the border (the projection shows those faces
edge-on), a north drop a one-texel outline, a south drop a light lip over its cliff face, and the foot of a cliff a dark
line along it.

### Ground materials

The generated location draws its ground from a `GroundMaterialMap`: one `GroundMaterial` per cell at 4×4 cells per
tile, filled by `WorldMapGenerator.GenerateMaterials` (dirt, mud and gravel paths, stone on rocky high ground, sand on
dry low ground, forest floor in woods, grass elsewhere). The location adds forest floor under its trees and a cobbled yard
in front of the house. Gameplay reads one material per tile (`MainAt`, the most common one) as its `TerrainType`: stone,
gravel and cobblestone have their own types, mud counts as dirt and forest floor as grass.

`TerrainMeshBuilder.BuildGround` builds only the tops, drawn by `PixelWorld/Ground`; `BuildCliffs` builds only the faces,
drawn by `PixelWorld/Terrain` with the cliff sheet. The ground shader decides per texel which material covers it, then
takes that texel from the material's sample tile. Materials are stacked in the enum's order: next to a cell stacked
higher, a texel is taken over by that material within a ragged reach of up to 2.5 texels, so borders are crisp texel
steps that do not follow the cell grid. Texels that border a material stacked lower are darkened by the rim tint.

`Art/GroundTiles.png` is the ground sheet: one row per material in enum order from the top, four 16 px sample tiles per
row. Every world tile picks one of the four by hash. Borders and rims stay procedural, so a sample tile only needs to
repeat with itself. The current tiles are generated placeholders.

### Sandbank preview

1. Open a project in Vulcanus. Use **Choose editor** in the left explorer to select **Islands**, then click **+** to create a named island or select an existing island to open it.
2. Set the seed and shape controls on the left, then choose **Generate Terrain**. Use `-1` to roll a fresh seed each time. The editor shows and saves the actual seed. Paint sand or water and move the pink arrival marker in the **Terrain** preview. Every piece of sand needs an edge-connected route to the arrival, and the outer row and column must stay water. Switch to **Height Map** to inspect the grayscale image.
3. Use the workspace **Save** action to write the `.visland` resource inside the project's `islands` folder. **Import Island** brings a previous `.visland` export into the open resource. **Export Island** writes a copy for Unity when the project lives outside `Assets`.
4. In `Assets/Scenes/PixelWorldPoc.unity`, select the object with the `PixelWorldPoc` component and assign the imported asset to **Island**. Enter Play Mode and use WASD to walk from the arrival. Water blocks walking.

The `.visland` file is [JSON](../../../Schemas/island.schema.json) with an embedded lossless PNG. Its recipe records the seed and original generation parameters. The baked image and arrival contain the current edits. **Export Height PNG** saves the height map separately. The sandbank uses elevation 0 for water and 1 for sand. Clearing **Island** in the scene selects the noise and tree demo.

**Generated Elevation** shows the continuous surface from the applied recipe before it is converted to playable height levels. Zero is sea level. The surface feeds the starting coastline for each archetype. Use **Height Map** to inspect the baked terrain after archetype rules and brush edits.

**Drainage** shows where runoff gathers on the generated surface. Brighter cells collect runoff from more land and amber marks inland sinks. Click a land cell to trace its route to a sink or the sea.

**Erosion Preview** shows the cuts and newly submerged coastline for the applied seed and shape. To bake it in, check **Erode terrain** and choose **Generate Terrain** before making brush edits. Drainage then follows the eroded surface. The `.visland` recipe records the erosion setting alongside the seed.

[Sandbank.visland](Examples/Sandbank.visland) is a ready-to-preview example from seed 42 with a hand-widened shore and a moved arrival point.

Choose **Fly-in Island** as the archetype and generate again to make a cliff coast. It has water at elevation 0, a walkable landing shelf at elevation 2, and a ridge at elevation 3. The authoring tools let you paint the shelf or ridge and move the flight arrival. **Camera Preview** shows the same terrain projection as PixelWorld. The editor and Unity importer require the shelf to stay visible from the fixed camera and connected to the arrival. The preview walker stays on the shelf. The export provides a flight arrival point for the preview.

[FlyIn.visland](Examples/FlyIn.visland) is the seed 42 fly-in preview.

In the Islands editor, choose **Fly-in Island** and tune **Coastal relief**, **Inland ridge relief**, and **Landing shelf width**. Coastal relief changes the continuous rise at the shore, which affects drainage and erosion. Inland ridge relief raises the generated ridge and extends its shoulders into the baked terrain. The bake uses levels 0, 2, and 3. The landing shelf width reserves a square of flat land around the flight arrival. Choose **Save as New Archetype** to store those settings under `island-archetypes/` and reuse them with different seeds. Choose a saved archetype to edit or make a copy. Each generated island saves its applied settings alongside the seed.

**Small Forested Island** generates a pine grove using moisture and the fixed-camera projection, with a clear approach from the southern shore. **Plant tree** and **Remove tree** edit the stored tree layer. Camera Preview shows the trees above the land. Trees need separate land cells and cannot cover the arrival, split the walking route, or obscure clear ground to their north. Unity places the preview pines at the exported cells, casts their shadows, and keeps the walker out of their footprints.

[Forested.visland](Examples/Forested.visland) is the seed 42 forested preview.

In Vulcanus, **Moisture Map** combines seeded patches, distance from the current shore, and runoff from the generated surface. Land cells that collect runoff also moisten neighboring land. Runoff follows the applied erosion setting, and shore exposure updates as you paint terrain. On **Small Forested Island**, **Generate Terrain** also generates the grove, favoring wetter cells wherever the trees leave open ground visible and connected. After brush edits, use **Regenerate Grove** to replace the trees in one step before placing individual trees by hand. Island files save the resulting tree placements.

**Surface Map** shows sand along the forested island's shore, with grass and damp ground inland. Sandbanks show sand, and fly-in islands show rock. The forested island's **Camera Preview** uses these same colors under the trees. **Export Surface PNG** saves the color map as a separate image.

## Lighting

Textures keep their own colors; there is no global palette. Light never varies smoothly: every texel is in one of
three steps. Lit texels keep their texture color, faces turned away from the sun are multiplied by the away tint, and
anything inside a cast shadow by the shadow tint. Both tints are cool (blue-purple), set on `PixelWorldPoc`.

`TerrainShadowBaker` computes cast shadows from the level map, not from Unity shadow maps: one texel per world texel,
so shadow edges are crisp texel steps. `shadowPerLevel` sets how far shadows reach per level and in which direction
(slightly north by default, from a sun almost overhead, as in classic top-down games). The baked map covers tile tops. `PixelWorldLook` bakes it, uploads the
level map (one texel per tile) and the occluder field and publishes them with the sun and tints as shader globals for the `PixelWorld/Terrain`
and `PixelWorld/Sprite` shaders.

## Upright sprites

Logic stays on XY. `UprightSprite` sits on a child of the logical object and stands its sprite upright in a plane
facing south, with the sprite's pivot on the terrain under the parent's ground point. The sprite's corner is snapped to
world texels, so it draws one texel per pixel. Characters keep their foot pivot; the POC props are given a
bottom-edge pivot. The camera follows the walker's snapped ground point, so the walker stays still on screen.

The `PixelWorld/Sprite` shader draws a renderer's sprite in its own colors. It cuts out transparent texels and writes
depth instead of blending, so terrain and other sprites hide it correctly. Each sprite texel is tested for terrain
shadow at its own height by marching the level map towards the sun, so walking into a shadow moves the shadow edge up
the sprite row by row. Animated `SpriteRenderer`s keep working unchanged.

## Hybrid sprites (trees)

A tree is an upright sprite plus a `TreeProxy`: a trunk cylinder and an ellipsoid canopy, sized in tiles above its
ground point. The POC composes the sprite from the Vulcanus object `base:tree` and pivots it on the trunk base, so
the drop shadow painted into the art ends up below ground and is hidden by the terrain.

`OccluderField` is a 2D map of what stands on the terrain, one texel per world texel. Each texel holds the bottom and
top height of the proxies there. The shadow baker and the per-texel sprite test trace through it as well as the level
map, so trees cast stepped shadows on the ground, cliffs, sprites and each other. Lit cliff faces use the same per-texel
test.

The `PixelWorld/HybridSprite` shader finds where each texel's view ray meets the canopy ellipsoid and shades by that
surface's normal: below `_AwayBelow` sun facing it takes the away tint, otherwise it is traced for cast shadows from
just off the surface. `_AwayBelow` is a stylized terminator: with a high sun almost all of the canopy faces the light,
so the threshold keeps the shaded side visible and the tree reads as round. Texels outside the canopy (the trunk) are
traced from the sprite plane.

## Live 3D houses

`HouseBuilder` builds a house as a real mesh from a `HouseSpec` (footprint, wall rows, door and window columns) and a
building kit sheet in the standard 16 px layout of the Vulcanus building editor (`Art/KitRomanBasic.png`, copied from
the `building-editor` branch). It composes one texture per house from the kit pieces: the front wall with the door and
windows as overlays, the gable above it, and the roof slope.

Only surfaces that the projection shows one texel per pixel are built. The front wall and gable face south. The roof
is a front gable: its ridge runs north–south and both slopes rise at 45°, so the projection only shears them into
1 px diagonal steps. A ridge running east–west would stretch its south slope to twice its height, so houses avoid it.
East, west and north faces are never visible and are not built.

The house is drawn with `PixelWorld/Lit` (stepped light, per-texel shadow test started just off the surface) and adds
its volume (walls up to the eave, then the roof) to the occluder field, so it casts and receives shadows like
everything else. The POC levels the footprint and a one-tile margin before building the terrain.

## Generated location (integration)

`Assets/Scenes/PixelWorldLocation.unity` runs the real game on a generated world: press Play and the level manager
spawns the main character in front of the house; the game systems and HUD load as on any map.

`PixelWorldLocation` generates the maps in `Awake`, before the level manager enters the location, and builds the
scenery through `PixelWorldScenery` (terrain, trees, house). `MapManager` finds the location and reads its tiles from the
maps instead of an imported map's tilemaps: one cell per map tile, ground converted to `TerrainType`, the same unit grid
anchored at the world origin. The location also adds a `VulcanusImportedMap` with only its map ID, so routines and Lua
see a current map, and a `Grid` under which the map manager creates its farmland and overlay tilemaps.

The scenery sits half a tile below the logical cells, exactly like imported maps (`MapManager.TileVisualOffset`): the
pixel world takes that offset as its origin (`_PixelWorldOrigin` in the shaders), so navigation, interaction and Lua
positions keep their existing rules. `UprightSprite` keeps the offset a character's graphics have from its root (the feet
sit about a tile below it), so the tile drawn under the feet is the tile the game queries. The pixel world camera follows
the main character.

Collision covers the tiles where they are drawn, like imported maps' tile colliders: edge colliders run between
neighbouring tiles at different levels and around the map, each tree blocks its tile and the house its footprint. There
are no ramps yet, so a character stays on the level it starts on.

## Known limits

- The preview scene has no production location spawn target, so `LevelManager` logs an error. The island preview starts its walker at the exported arrival point.
- The noise demo's ground has no grass/dirt transition tiles. Plateau edges are shader marks, not edge art.
- The ground tiles are placeholders. The grass overhang of the cliff top face ignores the material above it. Stone,
  gravel and cobblestone use the dirt footstep sound.
- `Art/CliffTiles.png` is a placeholder rock cliff: top tile on the left, body tile on the right.
- Plain sprites (walker, stalls) cast no shadows; only proxies do. Trees and houses do not block walking.
- Proxy sizes and the tree ground pixel are POC settings, not authored content.
- In the generated location the character has no ramps between levels and no farmland yet. The tile highlight, held items and emotes still draw flat on the ground. Camera shake and mouse picking still use the
  Cinemachine camera.
- In the noise demo the walker moves freely and steps straight onto any level.
- Shadow baking runs on the main thread (about 2.4 million texels for the 96×96 POC map).
