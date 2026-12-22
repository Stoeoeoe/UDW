# Interior bake and map floors

Status: design agreed 2026-12-08. Map floors and chunks 1–3 are built; chunk 4 has its first version.

A building's interior plan bakes into its interior map. The bake gives the shell; rules dress the rooms with
props; everything stays editable by hand in the map editor, and regenerating keeps the hand work.

## Map floors

One interior map holds every floor of a building. An interior map can list **floors**; each floor shows its own
layers, and the player sees only the floor they stand on. Floors are for interior maps only for now. They are not
called levels, which already means relief `levels` (ground height on islands) and Unity's `LevelManager` (the
location loader).

### Data

```jsonc
// map
"floors": [{ "id": "ground", "name": "Ground floor" }, { "id": "upper", "name": "Upper floor" }],
// layer, anchor, trigger, entity: on one floor; without it, on every floor
"floor": "upper"
```

- A map without `floors` works as today. A layer, anchor, trigger or entity without `floor` belongs to all floors.
- All floors share the map's width, height and pixel coordinates, so stairs line up between floors.
- Location links need no new field: a link targets an anchor, and the anchor's floor is where the player arrives.
  Stairs are links whose source trigger and target anchor are on different floors of the same map, which Unity
  already runs through `LevelManager.TransitionWithinCurrentLocation`.

### Editor

- Floors are added, renamed and removed in the map's metadata dialog, on indoor maps. A floor that still holds
  something can't be removed, and a map with floors can't be switched to outdoor.
- A floor switcher in the map editor shows one floor's layers at a time, plus the layers on every floor.
- Layers, anchors, triggers and collisions have a Floor field to move them between floors.
- New layers, anchors, triggers and entities go on the shown floor.
- The link editor lists anchors with their floor, so a stair link can target the floor above.

### Unity

- The importer groups each floor's tilemaps, colliders, anchors and entities under one object per floor.
- Arriving at an anchor activates its floor and deactivates the others, for drawing and collision.
- NPC routines stay on one floor at first, the first floor, which alone goes into the navigation grid. Moving NPCs
  between floors is STO-134.
- Persistent entities (saved world objects) stay on every floor for now; the importer rejects one on a floor.

## Interior bake

### Chunks

1. **Shell.** **Bake interior** creates the interior map on first use and links it with `interiorMapId`, then
   rebakes it on later uses. Each floor renders in cutaway through the game camera at 16 px per tile and is cut
   into a tileset generated for the building; identical tiles are stored once. Baked layers per floor: floor, and
   walls sorted by depth (`pivotY` to the wall's ground contact), with solid wall cells. Map floors come with this
   chunk.
2. **Doors and stairs.** The entrance gets a trigger and an arrival anchor inside, and the building's door on the
   outside map leads in; stairs become links between floors.
3. **Kit props as objects.** A one-time import turns a kit's furniture art into object resources, which are then
   edited like any other object.
4. **Furnishing rules.** Each kit defines room kinds and rules that pick objects by tag; plan rooms get a kind.
   Rebaking places objects by rule, and the building preview shows them (not yet).
5. **Hand dressing.** Take apart (baked props become hand props), redress a room completely (its rules off), and
   per-room rules on or off.

### The shell bake

- The button is in the building editor's toolbar. The map is `<building ID>_interior`, named "<building name>
  interior"; its tileset is `<building ID>_interior_tiles`, with the sheet in `assets/interiors/`.
- The cutaway keeps each room's north wall standing: the building's north walls, inner wall cells with floor south of
  them, and a court's south wall. An inner wall running south from the north wall to a door stands whole too: its top
  runs on from the north wall's, and its end above the door shows the wall's height in the kit's wall and wainscot. They stand to the kit's **Inside back wall height** (2.5 tiles by default, which
  keeps every window whole; the tallest reaches 2.3), or lower when the storey is lower, and the stairs rise no higher.
  The map's rows above the plan follow that height. The other walls are cut to half a tile. Each wall face the camera
  sees whole is panelled and framed. A room's **Inside wall** material lines its face round its doors and windows,
  so each room can have its own wall. With an **Inside wainscot material**, boards cover it up to the wainscot height
  under a timber rail. In the kit's frame material it gets a beam under its top, a post at each end and a skirting
  board along its foot. Panels, rail and skirting stop at doors. The kit's **Inside skirting**, **Inside wall beam**,
  **Inside post** and **Wainscot rail** members size them, each standing out of the panels by its own projection; the
  wainscot height is an **Interior walls and furniture shadows** setting.
- The map is the plan plus rows above it for the tallest north wall to rise into, and a row below it when the ground
  floor has a door in its south wall. Each floor is drawn twice through
  the game camera, the floor slabs alone and then the walls, which become the floor's `floor` and `walls` layers.
  The floor is darkened beside walls in pixel steps: two bands under a north wall, a thin band beside a west or east
  wall. Each floor pixel touching a wall is then inked in the grade's outline colour, as the exterior is. Stairs
  are inked where they rise in front of a wall and shade a band of the wall beside them (the kit's side shadow
  width); they use the kit's **Stairs material** when set.
- The wall tops are drawn as one border round the rooms, as a hand-drawn cutaway does. A third pass draws the walls
  coloured by the way each surface faces; the upward faces, in runs of four pixels or more down a column (so the thin
  tops of trim do not count), are the tops, run up the back wall with the side wall tops. They are painted in the
  kit's **Wall top border colour**, shaded as blocks lit from the north-west (a lighter edge along their north and
  west sides, a darker one along their south and east), with two pixels of its inner line colour where they meet the
  room and one of its outline colour where they meet the dark; corners sticking out into the dark lose their corner pixel, and corners round the room gain three, which rounds
  them. Below each cut outer south wall the
  outside face, and the floor and slab edge under it, are cleared to the dark, except in door gaps. Each door in an
  outer south wall sits in a notch: the wall top runs down both sides of the doorway, as thick as the wall top beside
  it, and closes a tile below the plan, where the doorway's floor continues. The wall top beside the doorway is closed
  up to the door's cell so the notch's sides continue it straight, and the notch's floor fades into shadow in four
  steps towards its bottom, marking the way out. A door between rooms in a wall running north–south shows a whole tile
  of floor: the cut wall south of it would rise into the doorway, so its top there is cleared and starts at the door's
  south edge. When the ground floor has such a door, the
  map gets that extra row below the plan (`bottom` in the frame); the door's trigger and arrival stay on the plan. The kit's inside wall beam defaults to none, since the border sits on top of the wall. It is laid over black, so cells that are neither floor nor wall, such as a corner an L-shaped plan leaves out,
  are dark; the game clears round a small interior to black too. Where the floor and walls meet the dark, at the
  map's border or beside empty cells the dark reaches, the bake frames them: a one-pixel outline, then a band fading
  into the art; holes inside the building are not framed. The kit's **Interior walls and furniture shadows** settings
  set the outline colour, the band colour and the band width.
- A window in a north wall, which shows nothing behind it, is filled with daylight: three bands of sky, lighter
  downwards, crossed by glazing bars in the wall top's inner line colour.
- Upstairs, the opening over the stairs reaches the faces of the outer walls beside and behind the flight, as the
  flight does below, and shows the flight from below, uncut, darkening in four steps towards the opening's south
  edge. Its edge along the floor takes the grade's outline colour.
- The cutaway leaves side walls half a tile high, and the taller wall behind them would hide where their tops
  start. The bake runs the tops of outer side walls up that wall's face to its cap, so each room edge is one strip.
- Everything standing on the floor (not rugs, hung objects or what stands on furniture) is grounded by shadows baked
  into the floor: its shape offset by the kit's shadow offset, darkened towards the shadow colour, and a darker contact
  line just under it. Only the columns of its art that reach down to its foot (within 3 px) cast, so what overhangs,
  such as a plant's leaves over its pot, casts nothing and does not look afloat. A prop moved by hand after the bake leaves its baked shadow behind; rebake to move it.
  The **Furnished** preview draws the same.
- Walls are solid through baked collision rectangles, one per run of wall cells in a row. Doors between rooms stay
  open; doors out of the building or onto a court are open when they lead somewhere.
- Doors and stairs (chunk 2) are baked as ordinary triggers, arrival anchors and open links tagged `baked`. Each
  door out of the massing (the entrance and any court door) gets a trigger on its plan door and an arrival anchor a
  tile inside; on the map where the building is placed, a trigger on the door tile and an anchor a tile outside.
  The bake writes both maps. A building placed nowhere keeps its doors closed. After placing or moving the
  building, bake again.
- Stairs link the floors on the same map: stepping onto the stair cell goes up to the landing; upstairs, stepping
  into the opening goes down to the cell south of the stair cell. The flight climbs over every cell north of the stair
  cell up to the wall; those cells are solid. Arriving shows the anchor's floor.
- Unity does not yet sort tiles by `pivotY` (it clamps the pivot to the tile), so the player draws over inner walls
  they stand north of.

### Kit props

- **Make prop objects** in a building kit makes an object resource for each of the kit's standing furniture and
  clutter sprites (billboards). Wall-hung art, such as shelves and lamps, stays with the walls.
- The art is drawn in the kit's colour grade onto whole tiles, its anchor pixel on the middle of the bottom row,
  where an object stands. All props share one tileset, `<kit ID>_props`, with the sheet in `assets/props/`; each
  distinct tile is stored once.
- Objects are `<kit ID>_<sprite ID>`, tagged `kit-prop` and the sprite's category. Making them again redraws the
  art and keeps the names, descriptions, tags and folders given to the objects.

### Furnishing

- A kit's **Rooms** section lists room kinds, such as Bedroom. Each kind has rules, applied in order: place between
  the fewest and most objects tagged with the rule's tag, each chosen at random. With **Per tiles**, the count is
  placed again for every that many floor tiles, so larger rooms get more. **Per wall tiles** does the same for every that many
  tiles of the room's north wall, for wall decor. With **Spread out**, each object keeps away from what already
  stands in the room instead of joining it, for fillers such as plants and baskets. With **Near objects tagged**, each object keeps close to what already
  has that tag, such as a chest near the bed. When the object chosen does not fit,
  another with the tag stands in.
- A plan room's **Kind** chooses its kind; a room without one stays bare.
- **Furnishing tags** steer the choice. The building's tags hold in every room, a room's in all of it, and a tagged
  area's (drawn with **Tag area (A)**) only in the room cells inside it. Among a rule's objects, those sharing an
  area's tag are tried first and stand inside that area; then those sharing the room's tags; then the rest. A rule
  with **Only in rooms tagged** applies only where its tag holds: in the whole room, or only inside the room's areas
  with the tag. For example, a storage room tagged `fish` picks fish crates over plain ones, and a `fish` area in a
  large storeroom keeps them in one corner.
- **Max per floor** and **Max per building** cap the number of objects a furnishing rule places after applying the room's count and size. The limits are shared by rooms using that rule. Floors are furnished from the ground floor up. A blank limit is unlimited and zero disables placement by the rule. Only objects the rule places directly use the limit.
- The Mediterranean kit lines each room's north wall: one `back-row` piece (cupboard, dresser, bookcase, wardrobe)
  per five tiles of it in bedrooms and multi-purpose rooms, one counter per six in kitchens, and one hung object per
  three. The dresser, counter, wine rack, bookcase and wardrobe are drafts in the **Interior drafts** tileset.
- The Mediterranean kit's themes, set as building, room or area tags:
  - `baker`: flour and grain sacks in the kitchen, bread on the tables.
  - `fish`: a crate of fish in the kitchen, fish on boards on tables and shelves.
  - `dairy`: a bucket in the kitchen, cheese and milk on the tables.
  - `wine`: amphorae and wine racks in storage, a crate of grapes or bottles in the kitchen, jugs and grapes on the
    tables.
  - `herbalist`: potted herbs, herb and garlic bundles, and peg racks.
  - `smith`: the **Workshop** kind gets a furnace, an anvil and firewood before its workbench.
- Where an object stands is the object's own `furnishing` (for now edited in its JSON):
  - a **stance**: `back-wall`, `back-corner` (in a north corner: back to the north wall, against a west or east wall),
    `wall`, `corner`, `free` (clear of every wall), or none for anywhere. `wall-hung`
    objects hang on the face of a room's north wall, `hang` pixels above the floor (higher, clear of furniture standing
    below, when they still fit under the top of the wall): over plain wall (not a door,
    window or the stairs), clear of other hung objects and of the art of what stands in front, spread apart and
    towards the middle. They take no floor, and only their `on` slots fill (herbs on a peg rack). `rug` objects lie
    on open floor clear of furniture, towards the room's middle; `doormat` objects lie centred on a cell inside a door.
    Both lie on whole tiles under everything, take no floor, and stay off the stairs and other rugs;
  - a **clearance**: rectangles of floor kept walkable, such as the row in front of an oven;
  - **slots**: places for objects that come with it, by tag and chance. The chosen object's bottom centre goes on the
    slot's point, in pixels from the object's top-left. `beside` stands it on free floor near the point (stools at a
    table); `on` stands it exactly there, over the object (a candle on a nightstand); `under` lays a rug on the whole
    tiles nearest the point, under the object (a rug under a table, a runner at a bed's foot). Slots fill up to three
    deep.
  - a **weight**: how often it is chosen against the other objects with the same tag (default 1), such as a bed 4
    and a bedroll 1.
- An object takes the floor under the tiles it blocks (tiles whose collision is not none); an object that blocks
  nothing, such as a rug, takes the floor under its bottom row.
- Objects stay on the room's floor and out of other objects' clearance; off the cells inside each door, the stairs
  with their landing and foot; and never cut the room's free floor in two.
- Only `free` objects and objects with slots stand in the open; every other object touches a wall or an object
  that does, so piles stay one deep from the wall and the middle of the room stays clear. The south wall is cut away in the view, so it does not count:
  nothing leans on it, and `wall` objects stand against the north, west or east wall.
- Each object already in the room is half as likely to be chosen again, so a rule mixes what has its tag. A hung
  object hangs at least a tile from a copy of itself.
- Of the spots left, each is scored. Objects with slots keep away from each other, so groups spread over the room;
  other objects lean on walls and objects, so they join what is there. Furniture with its back to the north wall
  leans on the wall and objects alike. The outer north wall's inside face stands within its own row, short of the
  floor, so what stands right under it along its whole top is drawn and baked a row higher to meet it, with what
  stands on or beside it. What is at least 24 px tall (1.5 tiles of art) and stands along plain outer south wall,
  not a door, stands down on its cut top half the time, as far as the wall is thick. The plan keeps the cell each
  stands on; the rest lean most on the west and east walls, so barrels, sacks and chests
  fill the sides and corners and leave the back wall to the furniture. Nothing likes to stand right inside a door,
  and back-wall and free-standing objects keep to the room's middle. A rule `near` a tag keeps its objects, rugs
  too, close to what already has that tag, such as a chest near the bed or sacks near the oven; with nothing of
  that tag in the room it places as usual. The object takes one of the best spots at random.
- The building's **furnishing seed** picks among the ways to furnish it; the same seed furnishes the same way on
  every bake. The plan shows the floor furnished as the bake will, with the seed, a button to furnish another way,
  and how many rules did not fit.
- Each furnished floor gets a `baked-<floor>-props` object layer, and a `baked-<floor>-props-on` layer above it for
  what stands on furniture. Rugs are baked as tiles from their own tileset on a `baked-<floor>-rugs` tile layer
  between the floor and the walls, so they lie under everything standing and the player; the map lists their
  tileset. After the bake, a warning lists the rules that
  could not place everything: no object has the tag, or no room was left.

### Baked and hand content

- Baked layers have IDs starting with `baked-`; baked collisions have the `baked` tag. Floors keep the names given
  them in the map editor.

- Baked layers and baked props are marked as baked, with the rule that placed each prop.
- Regenerate rewrites only baked content, with the same or a new seed. Hand layers and hand props stay. Hand props
  that end up in a wall, doorway or stair cell are reported, not removed.
