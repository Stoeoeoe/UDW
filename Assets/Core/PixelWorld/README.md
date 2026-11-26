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
maps into one mesh: tile tops in submesh 0 (tileset tiles) and cliff faces in submesh 1, one cliff tile per level.

## Known limits

- The scene has no imported map or spawn point, so `LevelManager` logs that it found no spawn target.
- Ground has no grass/dirt transition tiles yet, and materials are unlit.
- `Art/CliffTiles.png` is a placeholder cliff: top tile on the left, body tile on the right.
