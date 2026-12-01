import { noiseField, randomStream, tileIndex } from './islandGeography';
import type { IslandCandidate, RoadConnection, RoadStyle } from './islandPlanningModel';
import { roadConnectionKey, roadStyles } from './islandTrailEndpoints';

export function resolveRoadStyle(link: RoadConnection, style: RoadStyle): RoadStyle {
  return {
    ...style,
    width: link.width ?? style.width,
    routing: link.routing ?? style.routing,
    coverage: link.coverage ?? style.coverage,
  };
}

/** An explicit road owns its painted surface. A gap exposes the ground underneath. */
export function islandRoadSurface(candidate: IslandCandidate) {
  const {
    width,
    height,
    instances,
    provenance: { seed, definitions },
  } = candidate;
  const styles = roadStyles(definitions);
  const cells = new Map<number, (RoadStyle & { name: string }) | null>();
  for (const instance of instances) {
    for (const segment of instance.roadSegments ?? []) {
      if (!segment.style || !segment.corridor) continue;
      const style = styles.get(segment.style)!;
      const surface = { ...resolveRoadStyle(segment, style), name: style.name };
      const noise = noiseField(
        width,
        height,
        3,
        randomStream(seed, `road-surface/${instance.request}/${roadConnectionKey(segment)}`),
      );
      for (const point of segment.corridor) {
        const index = tileIndex(point, width);
        if (surface.coverage === 1 || (surface.coverage > 0 && noise(point) < surface.coverage))
          cells.set(index, surface);
        else if (!cells.has(index)) cells.set(index, null);
      }
    }
  }
  return cells;
}
