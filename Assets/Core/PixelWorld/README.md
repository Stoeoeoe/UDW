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

## Known limits

- The scene has no imported map or spawn point, so `LevelManager` logs that it found no spawn target.
- Ground has no grass/dirt transition tiles yet. East and west plateau edges have no edge tiles; only their shadow
  shows them.
- `Art/CliffTiles.png` is a placeholder rock cliff: top tile on the left, body tile on the right.
- Plain sprites (walker, stalls) cast no shadows; only proxies do. Trees and houses do not block walking.
- Proxy sizes and the tree ground pixel are POC settings, not authored content.
- The walker moves freely and steps straight onto any level; there is no collision.
- Shadow baking runs on the main thread (about 2.4 million texels for the 96×96 POC map).
