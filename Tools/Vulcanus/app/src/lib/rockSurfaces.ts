import type { Map as GameMap, MapRelief } from '../types/schema';
import { useTerrainStore } from '../store/useTerrainStore';
import { buildRockSurface, type RockSurface } from './rockMesh';
import type { BuiltSurface, SurfaceRequest } from './rockSurface.worker';
import RockSurfaceWorker from './rockSurface.worker?worker';
import type { RockType } from './rockTypes';

const surfaces = new WeakMap<object, { listed: RockType[]; surface: RockSurface | null }>();
/** The surface last built and what it was built from. */
let latest: { map: GameMap; relief: MapRelief; listed: RockType[]; surface: RockSurface | null } | null = null;

/**
 * The map's rock surface, or null when it has none; built once per relief and list of rock types, and the same one while
 * a new relief changes only what the surface does not follow, such as the rocks placed on their own. The types come
 * from the terrain palette, so a map with rock needs the palette loaded.
 */
export function rockSurface(map: GameMap): RockSurface | null {
  if (!map.relief?.rockHeights) return null;
  const listed = useTerrainStore.getState().palette?.rockTypes;
  if (!listed) throw new Error(`Map '${map.id}' has rock, but the terrain palette is not loaded.`);
  if (!isBuilt(map, listed)) keep(map, listed, buildRockSurface(map, listed));
  return surfaces.get(map.relief)!.surface;
}

/** Builds the map's rock surface in the background, so `rockSurface` has it at once when this is done. */
export async function prepareRockSurface(map: GameMap): Promise<void> {
  const listed = useTerrainStore.getState().palette?.rockTypes;
  if (!map.relief?.rockHeights || !listed || isBuilt(map, listed)) return;
  const surface = await buildInBackground(map, listed);
  // The types as the palette holds them, not the worker's copies.
  if (surface) surface.types = surface.types.map(({ id }) => listed.find((type) => type.id === id)!);
  keep(map, listed, surface);
}

function keep(map: GameMap, listed: RockType[], surface: RockSurface | null) {
  latest = { map, relief: map.relief!, listed, surface };
  surfaces.set(map.relief!, { listed, surface });
}

/** Whether the map's surface is there, taking over the latest one where that is the same. */
function isBuilt(map: GameMap, listed: RockType[]) {
  if (surfaces.get(map.relief!)?.listed === listed) return true;
  if (latest?.listed !== listed || !sameRock(latest, map)) return false;
  surfaces.set(map.relief!, { listed, surface: latest.surface });
  return true;
}

/** Whether `buildRockSurface` makes the same of the map with that relief and of `next`. */
function sameRock({ map, relief }: { map: GameMap; relief: MapRelief }, next: GameMap) {
  if (map.id !== next.id || map.width !== next.width || map.height !== next.height) return false;
  // The ladders shape the ground the rock stands on, as they do the cliffs' lines.
  if (JSON.stringify(relief.ladders) !== JSON.stringify(next.relief!.ladders)) return false;
  return (['rockHeights', 'rockTypes', 'levelCells', 'slopes'] as const).every((part) => {
    const [before, after] = [relief[part]!, next.relief![part]!];
    return before === after || (before.length === after.length && before.every((value, index) => value === after[index]));
  });
}

let worker: Worker | null = null;
let requests = 0;
const waiting = new Map<number, (built: BuiltSurface) => void>();

async function buildInBackground({ id, width, height, relief }: GameMap, listed: RockType[]): Promise<RockSurface | null> {
  if (!worker) {
    worker = new RockSurfaceWorker();
    worker.onmessage = ({ data }: MessageEvent<BuiltSurface>) => {
      waiting.get(data.request)!(data);
      waiting.delete(data.request);
    };
  }
  const request = ++requests;
  const built = await new Promise<BuiltSurface>((resolve) => {
    waiting.set(request, resolve);
    worker!.postMessage({ request, map: { id, width, height, relief }, listed } satisfies SurfaceRequest);
  });
  if (built.error !== undefined) throw new Error(built.error);
  return built.surface!;
}
