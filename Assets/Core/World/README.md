# World (proof of concept)

A 3D world drawn as 16 px pixel art, built at runtime from 2D maps. Open `Assets/Scenes/TerrainPoc.unity` and
press Play; WASD moves a walker among scattered market stalls and trees, and the camera follows it.

## Coordinates

The logical grid stays on XY with one unit per tile, as in the rest of the game. Height rises towards the camera
along -Z; one level is one unit (16 px of cliff).

`LowResCamera` uses a sheared orthographic projection: a point at (x, y) with height h appears on screen at
(x, y + h). Ground tiles and south-facing upright faces therefore both show one texel per pixel. Depth runs along
(0, 1, 1), so the depth buffer sorts by "further north or lower is further away". East, west and north faces are
never visible.

The camera renders into a low-resolution target whose size is even and snapped to whole texels, shown at the largest
integer scale that still fits `referenceResolution`. The focus's sub-texel remainder moves the shown image by whole
screen pixels, so scrolling is smooth without mixels. It uses the 3D `LowResRenderer`
(`Assets/Settings/LowResRenderer.asset`, renderer index 1); game scenes stay on the 2D renderer.

## Generation

`WorldMapGenerator` (a session service in `GameServices`) produces `WorldMaps`: a level map from two octaves of simplex
noise and a ground map with dirt along Voronoi cell borders and in simplex patches. `TerrainMeshBuilder` turns the
maps into one mesh of tile tops and south cliff faces, one cliff tile per level.

The noise demo (`TerrainPoc`) draws those meshes with its tile atlas. The generated location draws its land
differently, as below.

### Land in the generated location

`TerrainHeightField` holds the terrain's height at texel resolution (16 per tile). Plateau outlines are smoothed from
the tile levels: each level's outline follows the bilinear blend of its tiles, which keeps straight runs on tile borders
but rounds corners and turns stair-stepped borders into diagonals, plus a wobble of a few texels so edges look drawn.
Tile centres keep their level, so gameplay still reads one level per tile. Ramps keep their exact slope, and next to a
ramp outlines keep to the tile edges, so the walls beside it run straight.

`Scenery.CreateLand` draws all of it with one flat quad and the `World/Land` shader. Each pixel walks
the height field along its view ray from the nearest candidate to the farthest and shows the first surface it meets:
since height h at ground (x, y) shows at screen (x, y + h), the pixel at screen texel (x, s) looks at ground texels
(x, s - k) at height k, and the first one standing at least k tall is visible. Standing exactly k tall, it shows its top
and writes its depth, so sprites and houses sort against the land. Standing taller, it would show its south face: the
cliff meshes draw those, so the land fills such a pixel with the ground in front of the face, set back six texels in
depth behind any wall nearby, which keeps stray rock from peeking out where a wall and the height field differ by a texel
or two. North ramps on paved ground (gravel or cobblestone) are drawn as stone steps over the painted paving: a dark
riser with a shadow line at its foot, a light nosing, then the tread, one step per four texels of height. They are the
same walkable ramp underneath. Height steps of up to 1.5 texels per texel count as ramps, not drops. Every texel is traced
for cast shadow through the height field and the occluders.

### Cliffs

Cliffs are meshes along the terrain's outlines (`Scenery.CreateCliffs`), drawn with the location's `CliffDefinition`.
`CliffOutlines` traces every level's outline along the texel borders of the height field, with the higher ground on the
left, then straightens it (stair steps of up to two texels become straight runs), rebuilds each run from the slopes pixel
art draws cleanly (straight, 1:3, 1:2, 1:1 and their steeper mirrors) and rounds the corners only. On an island, cliffs
start at the drops onto the beach; the beach meets the sea without one.

`CliffMeshBuilder` puts along each outline:

- a wall one level tall. South walls stand upright, east and west walls lean out at their feet (Lean Texels), and walls
  facing mostly north are hidden. Beside a ramp a wall's top and foot follow the ground and taper. All visible walls
  sample the same rock texture by projected world texel. A hash of each shared edge selects its crack profile, and
  a second hash picks a block from the matching atlas group. Broad stone tones and moss patches use those coordinates.
  Moss also hangs over exposed south-facing tops and fades into side walls and ramp tapers. The east-facing tint
  blends around bends. Cast shadows fall on the ground below;
- a lip on the higher ground along the top edge, showing the painted ground from a few texels further in;
- one-pixel outlines along every top edge and every wall's foot (the outer edge of a leaning wall), in the definition's
  outline tint, and a foot shadow under walls facing south.

Everything is pulled a little towards the camera along (0, -1, -1), which keeps its place on screen but sorts it in front
of the land drawn at the same spot. Ladders stand a little in front of their face.

For cliff art, lay out 16 equal groups of square, power-of-two rock blocks in one row. A group's four bits encode
west, east, south and north edge profiles, low bit first. Opposite edges with the same profile match pixel for pixel,
and every block shares the same corner pixel. The optional growth strip uses 16×16 blocks and matching side borders.
Keep both textures uncompressed to preserve the matching pixels.
`Core.World.Editor.CliffTests` checks the assigned art's borders and the shared vertices and shading inputs of wall joins.

Collision follows the same outlines at each wall's foot (`Scenery.CreateCliffCollision`): drops of one level are one-way
ledges, edge colliders with a `PlatformEffector2D` grouped by the side the high ground lies on, solid from the low ground
and open from the high ground, so nothing walks into a face from below but a character still walks off from above.
Taller drops are solid, and so is the map's border. A ladder's face is left open. The ground under a leaning wall counts as
the cliff top for movement (`CliffMeshBuilder.Aprons`, read by `TerrainGround`), so walking off the top drops a character
at the wall's foot and a jump never lands inside the rock. A jump passes them: its path check skips them and the character's collider ignores them while it is in the
air. Land a character could reach by dropping or jumping but never walk out of (outside the `WalkableArea`, the largest
area joined by `WorldMaps.CanStep`, with water, trees and buildings blocked) is walled off (`CreateEnclosure`).
A character walks off one-level cliffs from the high side
and drops down along a short arc with its air shadow, and its `TerrainMovement` also stops it walking up them: every physics step it checks the
feet and the leading side of the character's collider, swept along the step, against the height field and drops any
axis that would climb onto higher ground (ground the collider already lies over does not count, so a character that has
just dropped off a diagonal edge is never stuck), on the actual velocity (`Controller2D.Constrain`), so momentum cannot carry it in and it slides along them as
along a wall. Walking straight into a corner it only clips, by up to 0.3 tiles, it slips sideways around it, like
`Controller2D`'s corner forgiveness at colliders. Jumps and ladders are exempt.
Jump (Space, the `Jump` input action) keeps the character's momentum: it flies on in the direction it moves at its
speed for about half a second, peaking a tile and a half above the take-off point however high it lands, and lands
without losing that speed, so running jumps further than walking, passing one-level cliffs in the air and
stopping short of anything solid on the way, and lands wherever it ends up, up to one level higher
(`UprightSprite.Leap`). Standing still, on a ladder, or with only higher ground ahead, it hops in place. A jump pressed up to 0.15 s too early, still in the air, happens as soon as it can (jump buffer); one pressed up to 0.1 s after walking off a cliff edge still takes off from the edge (coyote time). The camera leads in the direction the character moves, by 0.06 s of its movement and at most 0.6 tiles, easing over in about 0.8 s (tunable under Lead on the camera's `CameraFollow`). In the air during a jump or hop it holds the `Jumping` pose (for now the first frame of the run). Landing from a jump or drop plays the character's `Land` animation (a quick kneel) and sprays dust out to both sides; landing from a hop in place plays `LandLight` (a crouch). Touchdown plays the landing sound (Movement effects on the location), triggered a moment early (0.08 s) since audio starts a little late: louder and a little lower after a jump or drop than after a hop, slightly varied in pitch each time. The camera can dip on landing (Landing dip on the camera's `CameraFollow`, off by default). Starting to walk or run cuts the pose short. Running kicks up a small puff behind the feet at every footstep, and
turning around from a fast run a skid puff. How strongly the ground dusts up is set per ground material under Movement effects on
the location (dirt strongest, grass weakest); it scales the opacity of every puff, and 0 raises none. Both clips are put together by `MemaoPngImporter` from the atlas's Downed and Pickup frames. Ramps have no
cliff along them, so characters walk up them. Upright sprites stand on an `IGroundHeight`: in the generated location the height field, so
characters and trees rise along ramps texel by texel; in the noise demo the tile levels. `TerrainMovement` also steers the character's
`Controller2D` (`Steer`) to keep its on-screen speed constant on ramps: climbing m levels per tile along a
direction d moves the sprite (d.x, d.y + m) on screen, so the speed is divided by that length (two thirds up or down a
north ramp, about 0.71 along an east or west ramp). The character animator plays the walk and run cycles at the controller's
`SpeedFactor`, so strides keep pace, and the camera follows the character raised by the height it stands on inside a
centered dead zone with soft-zone bounds and axis damping (`CameraFollow`), so small moves left, right, or over a
ledge stay calm without the screen shifting. In the air the camera never rises above the take-off height so hops and
jumps do not bob it, and when leaving the dead zone it eases cleanly toward the target rather than snapping or lagging
behind. The camera follow does not snap the focus, so the world scrolls smoothly in screen pixels at any speed; the
character, drawn on whole texels, may wobble by less than a texel on screen.

### Ramps

`WorldMaps.Slopes` gives each tile a shape: flat, or a ramp rising from its level on the low side (`HeightAt`). A ramp
rising east or west climbs one level in one tile; a ramp rising north climbs it over two tiles, a lower and an upper
half (`AddNorthRamp`), cut into the higher ground. Ramps rising south would face away from the camera and are not used.
Vulcanus authors the ramp and ladder positions in the map's relief.

### Ladders

`WorldMaps.Ladders` lists ladders by the tile at their foot. The height field keeps the cliff behind a ladder straight,
its collision opens there, and `Scenery.CreateLadders` leans a ladder sprite (`Art/Ladder.png`, a placeholder)
on the face. Characters stand on `TerrainGround`: the height field, raised over a climbing zone half a tile deep in
front of each ladder, so a character walking into the ladder rises up the face and comes out on top. The zone is
shallower than the gap a character's collider keeps from a cliff, so walking along a cliff's foot never enters it.
A ladder is a rail: a character walking at it (up from below the face, down from above) gets on, is pinned to its
centre so its collider fits the opening, faces the cliff (`Orientation2D.Lock`, so input cannot turn it), and moves
only up or down, slowed to keep its on-screen speed,
until it leaves at either end (`TerrainMovement.Steer`, through `Controller2D.Steer`). Without input it hangs still,
and input pressing sideways holds the walk cycle on its first frame. Climbing over the top edge, it makes a short hop
(`UprightSprite.Hop`, visual only) while a drop shadow stays on the ground under it, stepping to a smaller, fainter size every half tile of height
(`Art/AirShadow.png`, `AirShadowMedium.png`, `AirShadowSmall.png`). Breaking into a run from standing or walking
kicks up a short puff of dust behind the feet, and landing from a jump, drop or hop one at the feet (`Art/Dust0..3.png`, played by `DustPuff`).

Ramps rising east or west shear into one-texel diagonal steps. A ramp rising north covers one and a half tiles of
screen per tile, so its painted ground (see Ground materials) is stretched on screen there. The level map carries each tile's slope in its green
channel.

### Ground materials

The generated location draws its ground from a `GroundMaterialMap` at 4×4 cells per tile. A cell holds one
`GroundMaterial` or blends two, the lighter with its weight out of 255. Outdoor maps fill it from the Vulcanus map's
ground weights (`VulcanusImportedMap.GroundWeights`), indoor maps from their terrain cells. Gameplay reads one material
per tile (`MainAt`, the one with the most weight) as its `TerrainType`. Stone,
gravel and cobblestone have their own types, mud counts as dirt, forest floor as grass and rock as stone.

The ground is painted once when the location loads (`GroundPainter`, proof of concept) into a texture with one texel
per world texel, which the land shader and the cliff lips show. The location's **Terrain Palette** holds one
`TerrainDefinition` per material (`Art/Ground`): its tiles, 16 px variants of which every world tile picks one by
hash, and detail scattered over it. Each material's weight is smoothed between cell centres; a texel shows the
heaviest material, or the next heaviest where its share beats the texel's noise (uniform: mostly two-texel bumps, the
rest single texels). So a blended cell shows each material on its share of texels, never a mix of their colours, and a
border between whole cells mixes both ways over about two texels either side. Cells at another level never mix in.
Texels that border a material stacked lower, by the palette's overlap priority, take the palette's rim tint. Then each definition's
scatter stamps its detail (tufts and flowers on grass, pebbles on dirt, shells on sand, twigs on forest floor) at random
spots where the material covers the stamp and a margin around it. The sand definition also uses
`Art/Ground/BeachShells.png` for scallops, spiral shells and mussel clusters. **Beach Only** places this detail
on low island sand near the sea and on the shallow shelf, where the wash can pass over it.
**Per Tile** controls overall density. **Rarity** names each stamp from left to right and gives it a relative weight.
The large mussel cluster has one chance in 100 per coastal stamp. Empty rarity lists give every stamp equal odds.

### Farmland, objects on the ground and picking

`GroundCanvas` keeps the painted ground and repaints it as farmland changes: a tilled tile takes the palette's tilled
soil (watered soil once watered), tilled neighbours join into one bed, and the bed's sides that meet untilled ground take
the farmland edge tint; untilling paints the ground back as it was. Only the tiles around a change are painted again and
uploaded. `MapManager.ShowFarmland` routes farmland to the canvas on generated locations; a tile is farmable when its
material is (`TerrainDefinition.farmable`).

`GroundObject` marks objects that stand on the ground, such as forage, crops and drops: while a location with heights
is loaded (`GroundSurface.Current`), every sprite below the object stands upright on the terrain on its bottom edge
(`UprightSprite`), including sprites added later, such as a crop's next stage. `GroundSurface` turns a screen position
into the ground point and tile under it, as the land shader draws the ground, and into the view point that upright
sprites are hovered at; the pointer, the tile highlight and tile marks use it, a hair above the ground of their tile.

### Roads

Styled island roads are curves, shaped in Vulcanus from their routed tiles: straight runs, rounded corners and, with
more bend, a gentle wander, crossing ramps straight. The bake keeps the ground under them and writes their tiles into an
`island-roads` layer and each painted stretch as a path tagged `island-road`, `surface:<terrain>`, `fades-in` or
`fades-out` where it meets a gap, and `look:patchy` for patchy trails. The map importer keeps these apart from the ground
(`VulcanusImportedMap.Roads`, `RoadCells`); road tiles take the road's material for gameplay.

`GroundPainter` paints each road along its curve, only at the level of the curve beside it, so a road never spills over
a cliff. A worn path has a smooth edge that swells along it, grass tufts over it and a noisy blend into the ground, with
a faint worn rim, and on wide roads a lighter middle and ruts; towards a gap it narrows and thins out. A patchy trail
breaks into Voronoi cells a few texels across instead: bare dirt near its middle, flattened grass around, thinning out
towards its edge, each cell with its own shade.

### Ponds

Ponds are drawn water layers on an island map, painted by hand or generated by a pond element in Vulcanus, which plans
them on ground the relief levels for them. Their mostly-water tiles block the way and mark freshwater, which refills the
watering can. `MapTerrain.PondWater` holds every pond's pixels; a pond and its bank must lie on flat land at one level.
The water is drawn with `World/Pond` (`Art/PixelPond.shader`, material `Art/PixelPond.mat`, the location's **Pond
Material**): the sea's look without surf, its colour deepening with the distance from the shore, sunlight on the shallow
bed and ripples that rise and fall in place. The ground painter lays mud under the water and paints the bank: a thin ring
of wet mud along the waterline and damp grass fading into the ground. The drawn surfaces and banks of the 2D game are
hidden on islands.

## Lighting

Textures keep their own colors; there is no global palette. Light never varies smoothly: every texel is in one of
three steps. Lit texels keep their texture color, faces turned away from the sun are multiplied by the away tint, and
anything inside a cast shadow by the shadow tint. Both tints are cool (blue-purple). Imported terrain maps take the
sun and tints from the Vulcanus project's game light (`gameLight` in the project file, set in Vulcanus's project
settings, imported onto `VulcanusProject.GameLight`), the same light the building editor's game view shows; a terrain
map in a project without one fails to import. The noise demo sets its own on `TerrainPoc`.

`TerrainShadowBaker` computes cast shadows from the level map, not from Unity shadow maps: one texel per world texel,
so shadow edges are crisp texel steps. `shadowPerLevel` sets how far shadows reach per level and in which direction
(the project's default sun stands high in the west and a little to the south, so light falls from the top left and shadows reach east and a little north). The baked map covers tile tops. `WorldLook` bakes it, uploads the
level map (one texel per tile) and the occluder field and publishes them with the sun and tints as shader globals for the `World/Terrain`
and `World/Sprite` shaders.

Time of day only colours the picture; the sun and shadows stay put. `WeatherManager` samples the season's (or the
weather's override) daylight gradient over the day, as it does for the old maps' 2D global light, and publishes it as
`_PixelDaylight`. Every World shader multiplies its final colour by it through `PixelDaylit` in `World.hlsl`. Its alpha
says whether it applies: outside play it is clear, so the Scene view shows the plain light.

`PixelLight` is a local light such as a torch: four hard bands of its colour, from full at the source down to a quarter
at its radius, measured in 3D from a point `height` tiles above the object. The band edges fray with a fixed pixel noise,
and each light flickers in quick steps and slowly breathes its radius, out of step with the others. It reaches through walls and cliffs. The 32 lights
nearest the drawing camera go to the shaders (`_PixelLightPositions`, `_PixelLightColors`), where `PixelDaylit` adds
them as far as the daylight is dark: not at noon, fully at night, and not outside play.

A Vulcanus object's `light` (the flame in pixels, a colour and a radius) becomes a `PixelLight` on a child of the
object's prefab: across from the flame, and as high as the flame is drawn above the object's bottom edge, since the
object stands upright on it. An island decoration copies its object's light, raised with the ground it stands on.

## Upright sprites

Logic stays on XY. `UprightSprite` sits on a child of the logical object and stands its sprite upright in a plane
facing south, with the sprite's pivot on the terrain under the parent's ground point. The sprite's corner is snapped to
world texels, so it draws one texel per pixel. Characters keep their foot pivot; the POC props are given a
bottom-edge pivot. The camera follows the walker's snapped ground point, so the walker stays still on screen.

The `World/Sprite` shader draws a renderer's sprite in its own colors. It cuts out transparent texels and writes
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

The `World/HybridSprite` shader finds where each texel's view ray meets the canopy ellipsoid and shades by that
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

The house is drawn with `World/Lit` (stepped light, per-texel shadow test started just off the surface) and adds
its volume (walls up to the eave, then the roof) to the occluder field, so it casts and receives shadows like
everything else. The POC levels the footprint and a one-tile margin before building the terrain.

A 3D model that is not a house (the Suzanne test object) stands on the ground through `GroundMesh`: `GroundObject.Stand` sets
the mesh's parent upright (height along -Z) at the ground height under the object, and `Spin` turns it about its up axis.
It is lit by `World/Model` (the texture, three light steps, the world's cast shadows and, if set, lines where the surface turns
edge-on) and shown by `ModelSprite`, which keeps it from shimmering as it turns: a second camera with the same sheared
projection renders the model alone, on the `ModelCapture` layer (the world's camera leaves that layer out), at
`supersample` times the world's resolution, and an upright quad at the south edge of the model's footprint shrinks the image to world
pixels by averaging (`World/Model Sprite`), keeps pixels the model mostly fills and outlines them. The model sorts against the
world as one sprite. Textures need their empty areas filled with border colour, as mipmaps blend them.

## Island preview

**Tools > World > Island Preview** shows the open scene's imported island outside play mode. It renders the imported
scenery through the world's sheared low-res camera (`LowResCamera.Aim`). Drag to look around and scroll to zoom.
Saving terrain art or saving the map in Vulcanus updates the preview after Unity imports the changes. The preview
steps aside while the game plays.

## Baked buildings

Vulcanus bakes a building's exterior into `buildings/baked/<building>/` each time the building is saved
([building-editor.md](../../../Tools/Vulcanus/app/docs/building-editor.md)). `BuildingBakeImporter` imports the bake's
`exterior.vbake` as a prefab: the mesh from `exterior.glb` (read through glTFast and turned into world axes, height along
-z), with the `World/Building` material on the baked `exterior.png` and `exterior_normal.png`. The mesh's texture
coordinates point at each vertex's pixel on those images, so the building shows exactly as Vulcanus drew it through the
same camera, lines included, while its depth sorts it against characters. The prefab's origin is the massing blocks'
south-west corner on the ground.

A bake that lists `seasons` has a colour image per listed season, `exterior_<season>.png`, each imported as a material of
its own. The prefab's `SeasonalBuilding` swaps to the material of `TileSeason.Current` and back to the base material in
other seasons, as `SeasonalSprite` does for objects; the Scene view's season switch applies it too.

`World/Building` matches Vulcanus's `gameLit`. Sideways turns of the normal select warm highlights or
cool shade bands. Front walls keep their painted midtone. Three rays sample the height field for soft cast shadows. Where the shadow light would
trace through the front wall, the rays follow the shade light outward to catch projecting towers and eaves.
Cast shadows suppress highlights and deepen on upward-facing surfaces. The cast on the lower roof uses 40% of
the ground reach, so the shadow of the Hall's tower ends on the shingles.

The prefab's `BakedBuilding` holds the footprint tiles, the entrance tile and, from `exterior_height.png`, the bottom and
top height of what stands over each texel of the building, features beside the footprint included, all from the origin with y north.

A Vulcanus map's building layer places baked buildings (`VulcanusImportedMap.PlacedBuildings`, with the tile the origin
stands on). The map importer finds each building's bake by its ID among the project's `.vbake` files and fails for a
building with no bake, or for buildings on an interior map. On a terrain map each building needs level,
flat ground under its whole footprint. The prefab, navigation grid and collision use the same blocked footprint tiles,
leaving the entrance open. On maps with 3D traversal, each blocked tile has a solid box up to its highest baked texel.
The occluder field uses the baked heights for shadows. The door leads inside through the trigger, arrival anchor and location link that
Vulcanus's interior bake writes onto the map.

## Imported 3D maps

`Assets/Scenes/GeneratedLocation.unity` runs the game on the Vulcanus Test Island. Press Play to start at the landing
with the regular game systems and HUD.

Every Vulcanus map except an interior (location type Indoor) imports as 3D terrain, baked through `Scenery`. A map
without painted heights is flat ground at level 0. Each Vulcanus project draws its terrain maps in the one
`TerrainMapStyle` in its folder (`TerrainStyle.asset`), which names its terrain palette, tree object and sea; the
importer fails unless exactly one exists. The scene generator adds `LowResCamera.prefab` to a new terrain map's
scene. Tile layers on terrain maps are not drawn yet. The imported
prefab contains the terrain meshes, colliders, navigation, anchors and spawn placements. The Test Island play scene
uses `base:generated_world` as its existing runtime map ID. The catalog scene for the same source uses
`base:test_island`.

`TerrainMap` binds the imported terrain to the live scene. It gives `MapManager` a `GroundCanvas`, which supplies
terrain, farmability and freshwater and draws farmland changes on the painted ground. The imported grid holds overlay
tilemaps.

The scenery sits half a tile below the logical cells, exactly like imported maps (`MapManager.TileVisualOffset`): the
world takes that offset as its origin (`_WorldOrigin` in the shaders), so navigation, interaction and Lua
positions keep their existing rules. The location listens for `CharacterLocationEvent` and gives every character
entering the terrain scene, including NPCs, a `TerrainMovement`, which holds the
terrain movement rules (upright sprite and air shadow, cliffs, drops, jumps and hops, ladders, slope speed) and
reports each take-off and landing with its `AirMove`, and a `MovementEffects`, which plays the dust, poses and
landing sound for them with the location's Movement effects settings. The player's `MovementAbility` asks the `TerrainMovement` to jump on the jump input, and the location has the
low-res camera's `CameraFollow` follow the character. `UprightSprite` keeps the offset a character's graphics have from its root (the feet
sit about a tile below it), so the tile drawn under the feet is the tile the game queries. The low-res camera follows
the main character (`CameraFollow`).

Collision covers the tiles where they are drawn, like imported maps' tile colliders: edge colliders run between
neighbouring tiles at different levels and around the map, each tree blocks its tile and each placed building its footprint.

Routes (`NavigationPlan`) are planned on the navigation grid built by `WorldMaps`: one cell per tile, all at the default cost, the
trees' and the placed buildings' tiles blocked. Cliffs lie between cells, so the grid's step rule (`WorldMaps.CanStep`) limits the
steps between them: a character steps onto a tile only where both tops meet at the same height along their shared edge,
or straight up or down a ladder. Routes therefore change levels only along ramps and ladders, never by dropping or
jumping. Regular tilemap scenes use their baked collision grid.

### Authored terrace

Open **Terrain** in the Vulcanus project explorer and choose a surface such as **Sand** or **Grass**. Each surface
has its own document, history and `terrain/*.terrain.json` source. **Terrain Palette** holds the default transition
settings and coast audio. Unity imports `terrain.terrainpalette` and its referenced surfaces for the island and
authored terrace. Use the shared Save and Save All commands to write changes.
The Terrain editor shows each tile or stamp with its relative frequency. Importing art or audio copies it into the
Vulcanus project's assets. Unity generates footstep cues from the palette's walk and run clips, volume and pitch range.

Variations are evaluated from top to bottom. Each rule limits where a patch can grow, and coverage and patch size
control its distribution inside that area. `random` applies everywhere on the surface, `height > 1` uses the
drawn height in levels, `shore < 2` uses distance to the sea in tiles, and `moisture < 0.4` uses the island bake's
moisture in 0–1. Older island maps need a rebake to supply moisture. Dry maps have no shoreline distance. Rules
that require an unavailable map field do not match.

Open `Assets/Scenes/Maps/authored-terrace.unity` and press Play to start in the lower yard. In Vulcanus, edit
`base:authored-terrace` to change the height or surface of the cobblestone path and terrace. Reimporting the map updates
the scene's source. The north ramp is the walking route to the `house-door` anchor. The cliff blocks walking up from
the rest of the yard.

The terrace is a dry map with relief, a terrain surface on every tile and one anchor tagged `debug_spawn_point`. The
terrain palette maps the map terrain IDs to ground materials. The location uses the map's ID and anchors for character
navigation.

Islands baked in Vulcanus carry their ground shape in the map's `relief` block. The map importer stores it on
`VulcanusImportedMap` (`ReliefLevels`, `ReliefSlopes`, `Ladders`) in `WorldMaps`' tile order, row-major from the
south-west corner, and rejects relief that does not cover every tile, uses an unknown slope or puts a ladder at the
top row. Negative levels are water depth.

Every 3D map reads its relief through `MapTerrain`; one whose relief goes below zero has sea.
The island stands one level higher than baked, since the height field starts at level 0: the seabed lies
at level 0, one level below the beach, whatever its depth. Ramps and ladders come from the bake; the location adds no
ramps, ladders or trees. **Island ground** gives the ground material for each terrain type of the island's
terrain layer, and a terrain type missing from it fails the location. The seabed is sand. The edge of the sand is
rounded below tile size (`MapTerrain`): each unblended material cell near it takes sand where the sand of the four tiles around
it, blended by distance plus a little noise, outweighs the rest, so beaches curve and wander instead of following tile
edges. Near the shore the seabed rises into a shelf (`TerrainHeightField.RaiseShelf`) that slopes up to one texel under
the water surface over the terrain palette's beach slope (`TerrainPalette.beachSlope`, authored in Vulcanus), so sand runs on under the shallows as the water fades in over it. Collision runs along the
drawn shore, where the height field drops below the sea level, like the cliffs' collision, and the navigation
grid blocks the water tiles, so nothing walks or drops into the sea. The player
starts at the anchor tagged `island-landing`. The map importer lists every placed Vulcanus object on the map
(`VulcanusImportedMap.PlacedObjects`, with the object asset and bottom centre). Trees use the generated world's
tree renderer and block their tiles for routes. Collision-free objects such as the forage hub's wildflowers and
loose rocks use their imported sprites, standing upright at the authored pixel positions on the terrain. Objects
off the island and decorations with collision fail location setup. The island's authored entities, such as forage spots,
are the location's persistent entities, so the spawner places them as on an imported map.

Everything the spawner places in the location (`WorldObjectSpawner.Materialized`), such as forage spots and their
pickups, has each sprite stood upright on the terrain on its bottom edge (`UprightSprite`, `onBottomEdge`): the art is
drawn for the top-down view, so the sprite stands where its bottom edge lies in that drawing and keeps its place on
screen on flat ground. Sprites must sit on a child of the spawned object; one on its root fails. The object's own
code can still move its art: a move of the sprite's local position counts as a shift on screen, so a pickup lifting its
art when collected rises off the ground. `World/Sprite` takes the renderer's colour, and below full alpha thins the
sprite out by an ordered dither (`PixelDitherClip`), so a fading pickup keeps whole texels and depth. The interaction
highlight outlines upright sprites with `World/Sprite Outline` (`Art/PixelSpriteOutline.mat`, the highlighter's
**World Highlight Material**), the same two rings as the 2D outline.

The island's sea (`Scenery.CreateSea`) is one flat surface over the whole map at `SeaLevel`, one texel below the beach,
so the sand meets the water; all land stands higher and hides it through the depth test. It is drawn with
`World/Ocean` (`Art/PixelOcean.shader`, material `Art/PixelOcean.mat`) in a Mediterranean look, set on the material:
seven depth colors blend smoothly from clear turquoise over the sand to sapphire open sea. Broken sunlight filaments fade across the
shelf. **Surface Animation FPS** sets how often swells, surf, foam and sunlit filaments update. Zero uses the sea
profile's animation rate. This material setting can be tuned in Play Mode and water interactions keep their profile
rate. On the land material, **Seagrass tip travel** sets the bend in logical pixels and **Seagrass sway period**
sets the seconds per cycle. Grounded walking and running steps leave alternating prints on the movement effects'
**Footprint Surfaces** (sand by default). Each sole darkens the ground and fades in five seconds.
Through the shallows the land shader shows rippled sand, scattered pebbles and pale limestone shelves with seagrass.
Offshore, short ripple strokes grow, drift with the swell and disappear. Breaking waves leave lacy foam. Sand darkens
where the wash soaks in. Foam and water fade at the furthest reach, leaving a damp outline that dries between waves.
On the ocean material, **Breaker intensity** widens the wash and whitewater and adds a lull after each breaker.
At zero, breakers follow the shore wash period. At one, they arrive half as often. The surf audio follows the same interval.
`_TideOffset` shifts the visual waterline in logical pixels across the shelf (positive inland). The sea mesh height and
collision boundary still use `Scenery.SeaLevel`. The ocean
`WaterProfile` (**Sea profile**, `Content/Water/IslandSea`) gives only the animation rate, swell direction, which
interactions show; the beach slope comes from the terrain palette. Its distance to land comes from `ShoreDistances`, an exact distance
transform of the height field, one value per texel in pixels and capped at `SeaShoreRange` (96); the palette's import
refuses a beach slope reaching further. Rock counts as a cliff, not a beach: the texture also holds the
distance to rock, where the sea stays deep and foams, and sea under rock makes no wet sand or surf inland.
The rock bake goes on about a level under the sea; `World/SunkenRock` draws that part over the water, fading with its depth. Texels in a cast shadow take the shadow tint. As on the 2D ocean, the
weather's sea state roughens the swell and surf, and `WaterInteraction`'s ripples, rain splashes and water contact foam
draw on it when the profile enables them. `WaterContact` still finds water through 2D water bodies only, so contacts
standing in the island's sea raise no foam, splash or wake yet. The map's `swellDirection` (imported onto
`VulcanusImportedMap.SwellDirection`) replaces the profile's. Object reflections are not ported. The surface fades over
the palette's beach slope near the shore, which shows the sand shelf beneath it.

Coastal gusts travel across the shallows and bend grass tufts inland from the beach. Both surfaces read the same front.
**Shallows Width Variation** on the ocean material makes the tinted water extend farther offshore along some stretches
of coast. The painted ground's alpha marks grass exposed to the wind and clears the effect on tilled soil.

## Known limits

- The preview scene has no production location spawn target, so `LevelManager` logs an error.
- The noise demo's ground has no grass/dirt transition tiles. Plateau edges are shader marks, not edge art.
- The ground tiles and scatter stamps are placeholders. Stone, gravel and cobblestone use the dirt footstep sound.
- Plain sprites (walker, stalls) cast no shadows; only proxies do. Trees and houses do not block walking.
- Proxy sizes and the tree ground pixel are POC settings, not authored content.
- In the generated location sprites are shadowed from the tile level map, not the height field. Only north ramps on
  paved paths become stairs; east and west ramps stay plain, and generated paths are rarely paved. Held items and emotes
  still draw flat on the ground, and camera shake still uses the Cinemachine camera.
- In the noise demo the walker moves freely and steps straight onto any level.
- Shadow baking runs on the main thread (about 2.4 million texels for the 96×96 POC map).

For debugging, **Terrain preview** on the location shows the terrain as 3D blocks in the Scene view (`TerrainPreview`,
drawn with `Art/PixelTerrainPreview.shader`): the height field sampled per material cell and raised towards -Z, one
unit per level, in the game's own world coordinates, so characters, trees and the house stand on it. Tops are colored by
ground material, slightly brighter per level, and cliff faces are grey. The game view is unchanged, and the Scene view
hides the flat land quad and the game image's overlay canvas (which it draws as a huge rectangle at the origin)
meanwhile.
