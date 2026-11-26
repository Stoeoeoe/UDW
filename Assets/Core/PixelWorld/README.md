# Pixel world (proof of concept)

A 3D world drawn as 16 px pixel art, built at runtime from 2D maps. Open `Assets/Scenes/PixelWorldPoc.unity` and
press Play; WASD pans the camera.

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

## Palette and lighting

`Art/Palette.png` holds the colors: one ramp per row (grass, dirt, rock from the top), 2–8 shades from dark to light.
Textures are not drawn in color at runtime. `TerrainAtlasBuilder` converts each source tile into an index atlas that
stores the nearest palette ramp and shade per texel. Art drawn in palette colors (like `Art/CliffTiles.png`) maps
exactly; the tileset tiles are snapped to their nearest shades.

The `PixelWorld/RampTerrain` shader moves whole shades along a ramp, so every drawn color is a palette color. Faces
turned away from the sun are `_AwayShades` darker. Tops inside a cast shadow are `_ShadowShades` darker.
`TerrainShadowBaker` computes cast shadows from the level map, not from Unity shadow maps: one texel per world texel,
so shadow edges are crisp texel steps. `shadowPerLevel` sets how far shadows reach per level and in which direction
(south-east from a north-west sun by default). Cast shadows only land on tile tops.

## Known limits

- The scene has no imported map or spawn point, so `LevelManager` logs that it found no spawn target.
- Ground has no grass/dirt transition tiles yet. East and west plateau edges have no edge tiles; only their shadow
  shows them.
- `Art/CliffTiles.png` is a placeholder cliff in the rock ramp: top tile on the left, body tile on the right.
- Shadow baking runs on the main thread (about 2.4 million texels for the 96×96 POC map).
