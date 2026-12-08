import type { Anchor, Map as GameMap } from '../types/schema';

type OnFloor = { floor?: string };

/** Whether something shows on a floor: it names that floor, or no floor and so belongs to every floor. */
export const onFloor = ({ floor }: OnFloor, shown: string) => !floor || floor === shown;

/**
 * The map as one floor shows it: its layers, entities, spatial primitives and links on that floor or on every
 * floor. A map without floors comes back unchanged.
 */
export function floorView(map: GameMap, shown: string | null): GameMap {
  if (!map.floors?.length || shown === null) return map;
  const keep = <T extends OnFloor>(items: T[] | undefined) => items?.filter((item) => onFloor(item, shown));
  const primitives = map.spatialPrimitives;
  const triggers = keep(primitives?.triggers);
  return {
    ...map,
    layers: map.layers.filter((layer) => onFloor(layer, shown))
      .map((layer) => layer.entities ? { ...layer, entities: keep(layer.entities) } : layer),
    entities: keep(map.entities)!,
    // A link stands where its trigger is.
    locationLinks: map.locationLinks?.filter(({ triggerId }) => triggers?.some(({ id }) => id === triggerId)),
    spatialPrimitives: primitives && {
      paths: keep(primitives.paths),
      areas: keep(primitives.areas),
      anchors: keep(primitives.anchors),
      triggers,
      collisions: keep(primitives.collisions),
    },
  };
}

/** The floor a map opens on: its first floor, or none for a map without floors. */
export const firstFloor = (map: GameMap) => map.floors?.[0]?.id ?? null;

/** The floors the map's layers, entities and spatial primitives name. */
export const namedFloors = (map: GameMap) =>
  [
    ...map.layers, ...map.layers.flatMap((layer) => layer.entities ?? []), ...map.entities,
    // Loading writes back each kind of primitive, undefined where the map has none.
    ...Object.values(map.spatialPrimitives ?? {}).flatMap((kind) => kind ?? []),
  ].flatMap(({ floor }: OnFloor) => floor ? [floor] : []);

/** Floors are for interior maps; every floor named by the map's content must be one of its floors. */
export function validateMapFloors(map: GameMap) {
  const floors = map.floors ?? [];
  const named = namedFloors(map);
  if (!floors.length) {
    if (named.length) throw new Error(`Map '${map.id}' names floor '${named[0]}' but has no floors.`);
    return;
  }
  if (map.metadata?.locationType !== 'Indoor')
    throw new Error(`Map '${map.id}' has floors, which only indoor maps can have.`);
  const ids = new Set(floors.map(({ id }) => id));
  if (ids.size !== floors.length || floors.some(({ id, name }) => !id || !name))
    throw new Error(`Map '${map.id}' needs a unique ID and a name for each floor.`);
  const unknown = named.find((floor) => !ids.has(floor));
  if (unknown) throw new Error(`Map '${map.id}' names floor '${unknown}', which is not one of its floors.`);
}

/** Something new goes on the floor the editor shows, unless it names its own. */
export const onShownFloor = <T extends OnFloor>(item: T, shown: string | null): T =>
  shown && !item.floor ? { ...item, floor: shown } : item;

/** An anchor's name, with its floor's name on a map with floors. */
export function anchorLabel(map: GameMap, anchor: Anchor) {
  const floor = map.floors?.find(({ id }) => id === anchor.floor);
  return floor ? `${anchor.name} · ${floor.name}` : anchor.name;
}
