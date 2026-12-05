import type { Tile } from './islandPlanningModel';

/** A point in island tile units: tile (x, y) covers [x, x + 1] × [y, y + 1], with y running north. */
export type CurvePoint = { x: number; y: number };

export interface RoadCurveInput {
  /** The routed tiles, one step apart. */
  centerline: Tile[];
  /** The tiles reserved for the road, which the curve must stay on. */
  corridor: Tile[];
  /** Painted width in tiles. */
  width: number;
  /** 0 keeps straight runs with small rounded corners; higher widens the corners and adds a gentle wander. */
  bend: number;
  /** How much of the road is painted; below 1 the curve breaks into stretches with gaps between them. */
  coverage: number;
  /** Tiles the road must cross straight from tile centre to tile centre, such as ramps and steps between levels. */
  straight: (tile: Tile) => boolean;
  random: () => number;
}

/** A painted stretch of a road, and whether each of its ends meets a gap, where the road fades into the ground. */
export interface RoadStretch {
  /** Sampled about every quarter tile. */
  points: CurvePoint[];
  fadesIn: boolean;
  fadesOut: boolean;
}

export interface RoadCurve {
  /** The painted stretches of the curve. */
  stretches: RoadStretch[];
  /** The tiles the painted road covers for the most part. */
  tiles: Tile[];
}

/** Largest corner radius, in tiles, at full bend. */
const MaximumRadius = 3;
/** Smallest corner radius, in tiles, with no bend. */
const MinimumRadius = 0.6;
/** How far the wander strays from the line at full bend, in tiles. */
const MaximumWander = 0.35;
/** Tiles between the wander's turns. */
const WanderSpacing = 5;
/** Tiles between the gaps' turns. */
const GapSpacing = 3;
/** Tiles near the road's ends, at its stops and junctions, and either side of a bend that are always painted. */
const QuietNearEnds = 2;
const QuietNearBends = 1.5;
/** How far the road's heading must turn over a tile to count as a bend. */
const BendAngle = (15 * Math.PI) / 180;
/** Shortest painted stretch and shortest gap, in tiles. */
const MinimumStretch = 3;
const MinimumGap = 1;
/**
 * How far, in tiles, the simplified line may pass from the routed tile centres. A one-tile staircase lies about 0.71 off
 * its diagonal, so this turns staircases into straight diagonals.
 */
const Straighten = 0.75;
/** Distance between samples, in tiles. */
const Step = 0.25;

/**
 * Tiles a road reserves on each side of its width so its curve can swing: none with no bend, one from a bend of a
 * quarter, two from three quarters. A full-bend corner reaches about a tile inside the corner and its wander a third
 * of a tile further.
 */
export function curveRoom(bend: number) {
  return Math.round(bend * 2);
}

/**
 * Shapes a routed road into a curve. The tile steps are simplified into straight runs, the corners between them rounded
 * by the bend, and with more bend the runs wander a little. The curve stays on the road's corridor: where a shape would
 * leave it, the bend is halved until it fits, and with no bend left the road follows its tile centres. Tiles that must
 * be crossed straight, such as ramps, are kept as fixed points with straight lines between them.
 */
export function shapeRoadCurve(input: RoadCurveInput): RoadCurve {
  const { centerline, corridor, width, coverage, random } = input;
  const allowed = new Set(corridor.map(key));
  for (const tile of centerline) allowed.add(key(tile));
  const wanderSeed = random();
  const gapSeed = random();

  let line: CurvePoint[] | undefined;
  const inside = (point: CurvePoint) => allowed.has(key({ x: Math.floor(point.x), y: Math.floor(point.y) }));
  for (let bend = input.bend, attempt = 0; attempt < 5 && !line; attempt++, bend /= 2) {
    const shaped = shape(input, attempt === 4 ? 0 : bend, wanderSeed, inside);
    if (shaped.every(inside)) line = shaped;
  }
  line ??= resample(centerline.map(centre));

  const stretches = cut(line, coverage, gapSeed);
  return { stretches, tiles: coveredTiles(stretches, [...allowed.values()].map(fromKey), width) };
}

function shape(
  { centerline, straight }: RoadCurveInput,
  bend: number,
  wanderSeed: number,
  inside: (point: CurvePoint) => boolean,
) {
  // Runs between fixed tiles are simplified and rounded; fixed tiles join their neighbours with straight lines.
  const points: CurvePoint[] = [];
  const fixed: boolean[] = [];
  let run: CurvePoint[] = [];
  const flush = () => {
    // Bendier roads have room beside their route (see curveRoom), so they simplify more loosely into fewer, longer
    // legs, which round into wide, flowing bends instead of many small corners.
    const tolerance = Straighten + curveRoom(bend) * 0.5;
    if (run.length) for (const point of round(simplify(run, tolerance, inside), bend)) push(point, false);
    run = [];
  };
  const push = (point: CurvePoint, isFixed: boolean) => {
    const last = points[points.length - 1];
    if (last && last.x === point.x && last.y === point.y) {
      fixed[fixed.length - 1] ||= isFixed;
      return;
    }
    points.push(point);
    fixed.push(isFixed);
  };
  centerline.forEach((tile, i) => {
    if (straight(tile)) {
      run.push(centre(tile));
      flush();
      push(centre(tile), true);
      run.push(centre(tile));
    } else {
      run.push(centre(tile));
    }
    if (i === centerline.length - 1) flush();
  });
  const sampled = resampleFlagged(points, fixed);
  return wander(sampled.points, sampled.fixed, bend * MaximumWander, wanderSeed);
}

/**
 * Douglas–Peucker: the fewest points that keep every original point within the tolerance, using only straight lines
 * that stay on the allowed tiles, so a short turn is not cut across ground the road may not use.
 */
function simplify(points: CurvePoint[], tolerance: number, inside: (point: CurvePoint) => boolean): CurvePoint[] {
  if (points.length < 3) return points;
  const first = points[0];
  const last = points[points.length - 1];
  let furthest = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = distanceToSegment(points[i], first, last);
    if (distance > furthest) {
      furthest = distance;
      index = i;
    }
  }
  if (furthest <= tolerance && resample([first, last]).every(inside)) return [first, last];
  // Split at the furthest point, the corner the straight line cut; on a straight run it never leaves the tiles.
  const split = index || Math.floor((points.length - 1) / 2);
  return [
    ...simplify(points.slice(0, split + 1), tolerance, inside).slice(0, -1),
    ...simplify(points.slice(split), tolerance, inside),
  ];
}

/** Rounds each corner with a curve whose ends lie up to the bend's radius back along both legs, at most half a leg. */
function round(points: CurvePoint[], bend: number): CurvePoint[] {
  if (points.length < 3) return points;
  const radius = MinimumRadius + (MaximumRadius - MinimumRadius) * bend;
  const result = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = [points[i - 1], points[i], points[i + 1]];
    const into = length(before, corner);
    const out = length(corner, after);
    const reach = Math.min(radius, into / 2, out / 2);
    const start = towards(corner, before, reach);
    const end = towards(corner, after, reach);
    const samples = Math.max(2, Math.ceil(reach / Step) * 2);
    for (let s = 0; s <= samples; s++) {
      const t = s / samples;
      // A quadratic curve from the start to the end, pulled towards the corner.
      result.push({
        x: (1 - t) * (1 - t) * start.x + 2 * (1 - t) * t * corner.x + t * t * end.x,
        y: (1 - t) * (1 - t) * start.y + 2 * (1 - t) * t * corner.y + t * t * end.y,
      });
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

/** Moves points sideways by smooth noise along the curve, fading to nothing at its ends and at fixed points. */
function wander(points: CurvePoint[], fixed: boolean[], amplitude: number, seed: number): CurvePoint[] {
  if (amplitude === 0 || points.length < 3) return points;
  const along = distances(points);
  const anchors = along.filter((_, i) => fixed[i] || i === 0 || i === points.length - 1);
  return points.map((point, i) => {
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const span = Math.hypot(dx, dy) || 1;
    const fade = Math.min(1, Math.min(...anchors.map((anchor) => Math.abs(anchor - along[i]))) / 1.5);
    const offset = (smoothNoise(along[i] / WanderSpacing, seed) * 2 - 1) * amplitude * fade;
    return { x: point.x - (dy / span) * offset, y: point.y + (dx / span) * offset };
  });
}

/**
 * Cuts the curve into the stretches that are painted: where the noise along it falls below the coverage, but never
 * near the road's ends, where it meets its stops and other roads, nor around a bend, so the road always visibly
 * arrives and turns as a whole. Gaps shorter than a tile are painted over and stretches shorter than three tiles
 * dropped, so the road neither flickers nor leaves specks.
 */
function cut(line: CurvePoint[], coverage: number, seed: number): RoadStretch[] {
  if (coverage >= 1) return [{ points: line, fadesIn: false, fadesOut: false }];
  const along = distances(line);
  const total = along[along.length - 1];
  const bends = bendsAlong(line, along);
  const painted = line.map(
    (_, i) =>
      along[i] < QuietNearEnds ||
      total - along[i] < QuietNearEnds ||
      bends.some((bend) => Math.abs(bend - along[i]) < QuietNearBends) ||
      smoothNoise(along[i] / GapSpacing, seed) < coverage,
  );
  for (const [first, last] of runs(painted, false))
    if (along[last] - along[first] < MinimumGap) painted.fill(true, first, last + 1);
  for (const [first, last] of runs(painted, true))
    if (first > 0 && last < line.length - 1 && along[last] - along[first] < MinimumStretch)
      painted.fill(false, first, last + 1);
  return runs(painted, true).map(([first, last]) => ({
    points: line.slice(first, last + 1),
    fadesIn: first > 0,
    fadesOut: last < line.length - 1,
  }));
}

/** The first and last index of each run of the value. */
function runs(values: boolean[], value: boolean): [number, number][] {
  const result: [number, number][] = [];
  values.forEach((current, i) => {
    if (current !== value) return;
    if (i > 0 && values[i - 1] === value) result[result.length - 1][1] = i;
    else result.push([i, i]);
  });
  return result;
}

/** Where along the curve its heading turns by more than the bend angle over a tile. */
function bendsAlong(line: CurvePoint[], along: number[]): number[] {
  const reach = Math.round(0.5 / Step);
  const result: number[] = [];
  for (let i = reach; i < line.length - reach; i++) {
    const before = Math.atan2(line[i].y - line[i - reach].y, line[i].x - line[i - reach].x);
    const after = Math.atan2(line[i + reach].y - line[i].y, line[i + reach].x - line[i].x);
    const turn = Math.abs(((after - before + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    if (turn > BendAngle) result.push(along[i]);
  }
  return result;
}

/** Tiles of which the painted road covers more than half, sampled on a 4 × 4 grid per tile. */
function coveredTiles(stretches: RoadStretch[], candidates: Tile[], width: number): Tile[] {
  const half = width / 2;
  return candidates.filter((tile) => {
    let inside = 0;
    for (let sy = 0; sy < 4; sy++)
      for (let sx = 0; sx < 4; sx++) {
        const point = { x: tile.x + (sx + 0.5) / 4, y: tile.y + (sy + 0.5) / 4 };
        if (stretches.some((stretch) => distanceToLine(point, stretch.points) <= half)) inside++;
      }
    return inside > 8;
  });
}

/** Evenly spaced samples along a polyline, keeping its points. */
function resample(points: CurvePoint[]): CurvePoint[] {
  return resampleFlagged(points, points.map(() => false)).points;
}

/** Evenly spaced samples along a polyline, keeping its points and their flags; samples between two flagged points are flagged. */
function resampleFlagged(points: CurvePoint[], fixed: boolean[]) {
  const result: CurvePoint[] = [];
  const flags: boolean[] = [];
  points.forEach((point, i) => {
    if (i > 0) {
      const from = points[i - 1];
      const pieces = Math.floor(length(from, point) / Step);
      for (let s = 1; s < pieces; s++) {
        result.push({ x: from.x + ((point.x - from.x) * s) / pieces, y: from.y + ((point.y - from.y) * s) / pieces });
        // Samples between two fixed points lie on a straight crossing and stay fixed too.
        flags.push(fixed[i - 1] && fixed[i]);
      }
    }
    result.push(point);
    flags.push(fixed[i]);
  });
  return { points: result, fixed: flags };
}

/** Smooth value noise in [0, 1] along one axis. */
function smoothNoise(t: number, seed: number) {
  const i = Math.floor(t);
  const f = t - i;
  const blend = f * f * (3 - 2 * f);
  return hash(i, seed) + (hash(i + 1, seed) - hash(i, seed)) * blend;
}

function hash(i: number, seed: number) {
  let h = Math.imul(i ^ Math.floor(seed * 0x7fffffff), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 0xffffffff;
}

function distances(points: CurvePoint[]) {
  const result = [0];
  for (let i = 1; i < points.length; i++) result.push(result[i - 1] + length(points[i - 1], points[i]));
  return result;
}

function distanceToLine(point: CurvePoint, line: CurvePoint[]) {
  if (line.length === 1) return length(point, line[0]);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, distanceToSegment(point, line[i - 1], line[i]));
  return best;
}

function distanceToSegment(point: CurvePoint, a: CurvePoint, b: CurvePoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function towards(from: CurvePoint, to: CurvePoint, distance: number): CurvePoint {
  const span = length(from, to);
  return { x: from.x + ((to.x - from.x) / span) * distance, y: from.y + ((to.y - from.y) / span) * distance };
}

const length = (a: CurvePoint, b: CurvePoint) => Math.hypot(b.x - a.x, b.y - a.y);
const centre = ({ x, y }: Tile): CurvePoint => ({ x: x + 0.5, y: y + 0.5 });
const key = ({ x, y }: Tile) => `${x},${y}`;
const fromKey = (value: string): Tile => {
  const [x, y] = value.split(',').map(Number);
  return { x, y };
};
