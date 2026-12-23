import { buildRockSurface, type RockMap, type RockSurface } from './rockMesh';
import type { RockType } from './rockTypes';

export interface SurfaceRequest {
  request: number;
  map: RockMap;
  listed: RockType[];
}

/** The answer to a request: the surface, or why it could not be built. */
export interface BuiltSurface {
  request: number;
  surface?: RockSurface | null;
  error?: string;
}

self.onmessage = ({ data: { request, map, listed } }: MessageEvent<SurfaceRequest>) => {
  try {
    const surface = buildRockSurface(map, listed);
    self.postMessage({ request, surface } satisfies BuiltSurface, { transfer: surface ? buffersOf(surface) : [] });
  } catch (error) {
    self.postMessage({ request, error: error instanceof Error ? error.message : String(error) } satisfies BuiltSurface);
  }
};

/** The surface's memory, handed over instead of copied. */
function buffersOf(surface: RockSurface) {
  const fields = [...Object.values(surface), ...surface.rocks.flatMap(({ rocks, fill, rubble }) => [rocks.data, fill.data, rubble.data])];
  return [...new Set(fields.flatMap((field) => (ArrayBuffer.isView(field) ? [field.buffer as ArrayBuffer] : [])))];
}
