import { randomStream, tileIndex } from './islandGeography';
import type { IslandCandidate, RoadConnection, RoadStyle, Tile } from './islandPlanningModel';
import { type RoadStretch, shapeRoadCurve } from './islandRoadCurve';
import { roadConnectionKey, roadStyles } from './islandTrailEndpoints';

export function resolveRoadStyle(link: RoadConnection, style: RoadStyle): RoadStyle {
  return {
    ...style,
    width: link.width ?? style.width,
    routing: link.routing ?? style.routing,
    coverage: link.coverage ?? style.coverage,
    bend: link.bend ?? style.bend,
  };
}

export type RoadSurface = RoadStyle & { name: string };

/** One styled road between two stops, shaped into a curve (see shapeRoadCurve). */
export interface IslandRoad {
  /** The road's instance and connection, such as trail/landing-track. */
  key: string;
  from: string;
  to: string;
  surface: RoadSurface;
  /** The painted stretches, in island tile units with y running north. */
  stretches: RoadStretch[];
}

/**
 * The island's styled roads as curves, the surface of each tile, and the tiles of trails without a style. A tile the painted road covers for the most part
 * takes the road's surface. The rest of a styled road's corridor maps to null: its ground shows, under the curve's
 * edge and in its gaps. Tiles off styled roads are missing.
 */
export function islandRoadSurface(candidate: IslandCandidate) {
  const {
    width,
    instances,
    elevation,
    slopes,
    provenance: { seed, definitions },
  } = candidate;
  const styles = roadStyles(definitions);
  const cells = new Map<number, RoadSurface | null>();
  const nearest = new Map<number, number>();
  const roads: IslandRoad[] = [];
  for (const instance of instances) {
    for (const segment of instance.roadSegments ?? []) {
      if (!segment.style || !segment.corridor) continue;
      const style = styles.get(segment.style)!;
      const surface = { ...resolveRoadStyle(segment, style), name: style.name };
      const key = `${instance.request}/${roadConnectionKey(segment)}`;
      const level = (tile: Tile) => elevation?.[tileIndex(tile, width)];
      const { centerline } = segment;
      const curve = shapeRoadCurve({
        centerline,
        corridor: segment.corridor,
        width: surface.width,
        bend: surface.bend,
        coverage: surface.coverage,
        // Ramps, and tiles where the road steps between levels, are crossed straight.
        straight: (tile) => {
          if (slopes?.[tileIndex(tile, width)]) return true;
          const i = centerline.findIndex(({ x, y }) => x === tile.x && y === tile.y);
          return [centerline[i - 1], centerline[i + 1]].some(
            (next) => next !== undefined && level(next) !== level(tile),
          );
        },
        random: randomStream(seed, `road-curve/${key}`),
      });
      for (const point of segment.corridor) {
        const index = tileIndex(point, width);
        if (!cells.has(index)) cells.set(index, null);
      }
      // Where roads overlap, a tile takes the road whose curve passes nearest its middle, as the game paints them.
      for (const tile of curve.tiles) {
        const index = tileIndex(tile, width);
        const distance = distanceToStretches(tile, curve.stretches);
        if (distance < (nearest.get(index) ?? Infinity)) {
          nearest.set(index, distance);
          cells.set(index, surface);
        }
      }
      roads.push({ key, from: segment.from, to: segment.to, surface, stretches: curve.stretches });
    }
  }
  // Trails without a style stay dirt tiles in the ground: the corridors of placed trails, apart from styled roads.
  // Dirt anywhere else, such as an abandoned planning attempt's route, is not a trail.
  const trails = new Set<number>();
  for (const instance of instances)
    if (instance.geometry === 'line')
      for (const point of instance.corridor) {
        const index = tileIndex(point, width);
        if (!cells.has(index)) trails.add(index);
      }
  return { cells, roads, trails };
}

/** How far a tile's middle lies from the nearest painted point of a road. */
function distanceToStretches({ x, y }: Tile, stretches: RoadStretch[]) {
  let best = Infinity;
  for (const { points } of stretches)
    for (const point of points) best = Math.min(best, Math.hypot(point.x - x - 0.5, point.y - y - 0.5));
  return best;
}
