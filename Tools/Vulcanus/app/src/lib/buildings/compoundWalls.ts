import type { BuildingMassing, CompoundWall } from '../../types/building';

type Cell = { x: number; y: number };

const key = ({ x, y }: Cell) => `${x},${y}`;

/** Vertical spans for the rails, with the top rail ending at the fence height. */
export function fenceRailBands(height: number, count: number, pixelsPerTile: number) {
  const thickness = Math.min(3 / pixelsPerTile, height / (2 * count));
  return Array.from({ length: count }, (_, index) => ({
    top: height * (index + 1) / count,
    thickness,
  }));
}

/** The straight runs between a wall's points, closing back to the first point when the wall is closed. */
export function compoundWallSegments({ points, closed }: CompoundWall): [Cell, Cell][] {
  const segments = points.slice(1).map((point, i): [Cell, Cell] => [points[i], point]);
  return closed && points.length > 2 ? [...segments, [points[points.length - 1], points[0]]] : segments;
}

/** The tiles along a segment, both ends included. */
export function segmentCells([a, b]: [Cell, Cell]): Cell[] {
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  return Array.from({ length: steps + 1 }, (_, i) => ({ x: a.x + i * dx, y: a.y + i * dy }));
}

/** Every tile a wall stands on, each once, gates included. */
export function compoundWallCells(wall: CompoundWall): Cell[] {
  const cells = new Map<string, Cell>();
  for (const segment of compoundWallSegments(wall)) for (const cell of segmentCells(segment)) cells.set(key(cell), cell);
  return [...cells.values()];
}

/** The tiles the massing's walls block on the map: their tiles less the gates. */
export function compoundWallBlockedCells(massing: Pick<BuildingMassing, 'walls'>): Cell[] {
  return (massing.walls ?? []).flatMap((wall) => {
    const gates = new Set((wall.gates ?? []).map(key));
    return compoundWallCells(wall).filter((cell) => !gates.has(key(cell)));
  });
}

/** What is wrong with the massing's walls; `occupied` says whether a block stands on a tile. */
export function compoundWallProblems(massing: BuildingMassing, occupied: (cell: Cell) => boolean): string[] {
  const walls = massing.walls ?? [];
  const problems: string[] = [];
  if (new Set(walls.map(({ id }) => id)).size !== walls.length) problems.push('Wall IDs must be unique.');
  for (const wall of walls) {
    const { id, points, height, gates = [] } = wall;
    if (points.length < 2 || points.some(({ x, y }) => !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0)) {
      problems.push(`Wall ${id} needs at least two points on tiles.`);
      continue;
    }
    if (compoundWallSegments(wall).some(([a, b]) => (a.x !== b.x) === (a.y !== b.y))) {
      problems.push(`Wall ${id} must run straight along rows and columns of tiles, between distinct points.`);
      continue;
    }
    if (height !== undefined && !(Number.isFinite(height) && height > 0)) problems.push(`Wall ${id} needs a positive height.`);
    const cells = compoundWallCells(wall);
    if (cells.some(occupied)) problems.push(`Wall ${id} runs through a block.`);
    const along = new Set(cells.map(key));
    const corners = new Set(points.map(key));
    for (const gate of gates)
      if (!along.has(key(gate)) || corners.has(key(gate)))
        problems.push(`Gate (${gate.x}, ${gate.y}) of wall ${id} must be on a straight stretch of the wall.`);
  }
  return problems;
}
