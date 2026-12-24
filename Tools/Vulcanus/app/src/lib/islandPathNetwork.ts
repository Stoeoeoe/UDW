import { searchGrid } from './gridPathSearch';
import { matchesConstraintTarget } from './islandConstraints';
import { noiseField, randomStream, tileIndex, walkingBlockers } from './islandGeography';
import type { IslandCandidate, Tile } from './islandPlanningModel';
import { adjacentIslandCells, isCliffEdge } from './islandRelief';

type WalkLayout = Pick<
  IslandCandidate,
  'width' | 'height' | 'terrain' | 'instances' | 'elevation' | 'slopes' | 'ladders'
>;
type HopRange = { min: number; max: number };
type WalkingLink = { from: Tile; to: Tile; steps: number };

export function connectWalkingStops(
  stops: Tile[],
  roots: Tile[],
  range: HopRange,
  measure: (from: Tile, to: Tile) => number,
) {
  const remaining = new Set(stops);
  const choices = new Map<Tile, WalkingLink>();
  const links: WalkingLink[] = [];
  function connect(to: Tile) {
    remaining.delete(to);
    choices.delete(to);
    for (const from of remaining) {
      const steps = measure(from, to);
      if (steps < range.min || steps > range.max) continue;
      if (steps < (choices.get(from)?.steps ?? Infinity)) choices.set(from, { from, to, steps });
    }
  }
  for (const root of roots) connect(root);
  while (choices.size) {
    let next;
    for (const choice of choices.values()) {
      if (!next || choice.steps < next.steps) next = choice;
    }
    links.push(next!);
    connect(next!.from);
  }
  return { links, unreachable: [...remaining] };
}

function walkingTopology(layout: WalkLayout, extraBlocked?: ReadonlySet<number>) {
  const { width, height, terrain, instances } = layout;
  const index = (tile: Tile) => tileIndex(tile, width);
  const blocked = walkingBlockers(instances, width);
  const walkable = (cell: number) => terrain[cell] !== 0 && !blocked.has(cell) && !extraBlocked?.has(cell);
  const canStep = (from: number, to: number) => walkable(to) && !isCliffEdge(layout, from, to);
  return { width, height, index, walkable, canStep };
}

export function walkingRoutes(layout: WalkLayout) {
  const { width, height, index, walkable, canStep } = walkingTopology(layout);
  return (from: Tile, targets: Tile[], cost: (point: Tile) => number = () => 1) => {
    if (!walkable(index(from))) return;
    const goals = new Map(
      targets.filter((point) => walkable(index(point))).map((point) => [index(point), point]),
    );
    if (!goals.size) return;
    const result = searchGrid(
      [from.x, from.y],
      width,
      height,
      (x, y, fromCell) => {
        const cell = y * width + x;
        return canStep(fromCell, cell) ? cost({ x, y }) : Infinity;
      },
      (cell) => goals.has(cell),
      (x, y) => {
        let nearest = Infinity;
        for (const point of goals.values())
          nearest = Math.min(nearest, Math.abs(x - point.x) + Math.abs(y - point.y));
        return nearest;
      },
    );
    return result?.cells.map((cell) => ({ x: cell % width, y: Math.floor(cell / width) }));
  };
}

/** Reuse one bounded flood for all proposed placements at a given walking distance from an anchor. */
export function walkingDistances(layout: WalkLayout, extraBlocked: ReadonlySet<number>) {
  const { width, height, index, walkable, canStep } = walkingTopology(layout, extraBlocked);
  return (from: Tile, limit: number): ReadonlyMap<number, number> => {
    const distance = new Map<number, number>();
    const start = index(from);
    if (!walkable(start)) return distance;
    const queue = [start];
    distance.set(start, 0);
    for (let i = 0; i < queue.length; i++) {
      const cell = queue[i];
      const steps = distance.get(cell)!;
      if (steps >= limit) continue;
      for (const next of adjacentIslandCells(cell, width, height)) {
        if (distance.has(next) || !canStep(cell, next)) continue;
        distance.set(next, steps + 1);
        queue.push(next);
      }
    }
    return distance;
  };
}

export function boundedWalkNetwork(
  stops: Tile[],
  roots: Tile[],
  range: HopRange,
  route: ReturnType<typeof walkingRoutes>,
) {
  const walkableRoots = roots.filter((root) => route(root, [root]));
  return connectWalkingStops(stops, walkableRoots, range, (from, to) => {
    if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) > range.max) return Infinity;
    const tiles = route(from, [to]);
    return tiles ? tiles.length - 1 : Infinity;
  });
}

export function islandPathNetwork(
  candidate: WalkLayout & Pick<IslandCandidate, 'provenance'>,
  winding: boolean,
) {
  const { width, height, instances, provenance } = candidate;
  const route = walkingRoutes(candidate);
  const noise = noiseField(width, height, 4, randomStream(provenance.seed, 'path-winding'));
  const windingCost = (point: Tile) => 1 + 20 * noise(point) ** 2;
  const definitions = new Map(
    provenance.definitions.map((definition) => [definition.id, definition]),
  );
  const routes: { tiles: Tile[] }[] = [];
  const unreachable: Tile[] = [];

  for (const request of provenance.specification.intent.requests) {
    const subjects = instances.filter((instance) => instance.request === request.id);
    if (!subjects.length) continue;
    const definition = definitions.get(request.definition)!;
    const constraints = [...(definition.constraints ?? []), ...(request.constraints ?? [])];
    for (const constraint of constraints) {
      if (constraint.kind !== 'reachable') continue;
      const targets = instances.filter((instance) =>
        matchesConstraintTarget(instance, constraint.target),
      );
      if (constraint.hopRange) {
        const network = boundedWalkNetwork(
          subjects.map(({ anchor }) => anchor),
          targets.map(({ anchor }) => anchor),
          constraint.hopRange,
          route,
        );
        unreachable.push(...network.unreachable);
        for (const { from, to } of network.links) {
          const shortest = route(from, [to])!;
          const alternate = winding ? route(from, [to], windingCost) : undefined;
          routes.push({
            tiles:
              alternate && alternate.length - 1 <= constraint.hopRange.max ? alternate : shortest,
          });
        }
        continue;
      }
      for (const subject of subjects) {
        const goals = targets.filter(({ id }) => id !== subject.id).map(({ anchor }) => anchor);
        const shortest = route(subject.anchor, goals);
        if (!shortest) {
          unreachable.push(subject.anchor);
          continue;
        }
        const selected = winding ? route(subject.anchor, goals, windingCost)! : shortest;
        routes.push({
          tiles: selected,
        });
      }
    }
  }
  return { routes, unreachable };
}
