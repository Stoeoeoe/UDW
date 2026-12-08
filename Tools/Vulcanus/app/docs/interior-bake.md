# Interior bake and map floors

Status: design agreed 2026-12-08. Nothing here is built yet.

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
3. **Kit props as objects.** Each kit prop becomes an object resource, so it can be placed in the map editor.
4. **Furnishing rules.** Each kit defines room kinds and rules; plan rooms get a kind. Rebaking places props by
   rule, and the building preview shows them.
5. **Hand dressing.** Take apart (baked props become hand props), redress a room completely (its rules off), and
   per-room rules on or off.

### The shell bake

- The button is in the building editor's toolbar. The map is `<building ID>_interior`, named "<building name>
  interior"; its tileset is `<building ID>_interior_tiles`, with the sheet in `assets/interiors/`.
- The cutaway keeps each room's north wall at full height: the building's north walls, inner wall cells with floor
  south of them, and a court's south wall. The other walls are cut to half a tile.
- The map is the plan plus rows above it for the tallest north wall to rise into. Each floor is drawn twice through
  the game camera, the floor slabs alone and then the walls, which become the floor's `floor` and `walls` layers.
- Walls are solid through baked collision rectangles, one per run of wall cells in a row. Doors between rooms stay
  open; doors out of the building or onto a court are open when they lead somewhere.
- Doors and stairs (chunk 2) are baked as ordinary triggers, arrival anchors and open links tagged `baked`. Each
  door out of the massing (the entrance and any court door) gets a trigger on its plan door and an arrival anchor a
  tile inside; on the map where the building is placed, a trigger on the door tile and an anchor a tile outside.
  The bake writes both maps. A building placed nowhere keeps its doors closed. After placing or moving the
  building, bake again.
- Stairs link the floors on the same map: stepping onto the top of the flight goes up to the landing; upstairs,
  stepping into the opening goes down to the cell south of the flight's foot. Arriving shows the anchor's floor.
- Unity does not yet sort tiles by `pivotY` (it clamps the pivot to the tile), so the player draws over inner walls
  they stand north of.

### Baked and hand content

- Baked layers have IDs starting with `baked-`; baked collisions have the `baked` tag. Floors keep the names given
  them in the map editor.

- Baked layers and baked props are marked as baked, with the rule that placed each prop.
- Regenerate rewrites only baked content, with the same or a new seed. Hand layers and hand props stay. Hand props
  that end up in a wall, doorway or stair cell are reported, not removed.
