import { describe, expect, it } from 'vitest';
import type { Tile } from './islandPlanningModel';
import { type CurvePoint, shapeRoadCurve } from './islandRoadCurve';

/** A route east along y = 5 from x = 0 to 10, then north along x = 10 to y = 15. */
function corner(): Tile[] {
  const tiles: Tile[] = [];
  for (let x = 0; x <= 10; x++) tiles.push({ x, y: 5 });
  for (let y = 6; y <= 15; y++) tiles.push({ x: 10, y });
  return tiles;
}

/** The route's tiles and every tile within the given distance of them. */
function around(route: Tile[], reach: number): Tile[] {
  const tiles = new Map<string, Tile>();
  for (const { x, y } of route)
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) tiles.set(`${x + dx},${y + dy}`, { x: x + dx, y: y + dy });
  return [...tiles.values()];
}

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function shape(overrides: Partial<Parameters<typeof shapeRoadCurve>[0]> = {}) {
  const centerline = overrides.centerline ?? corner();
  return shapeRoadCurve({
    centerline,
    corridor: around(centerline, 2),
    width: 1,
    bend: 0,
    coverage: 1,
    straight: () => false,
    random: seeded(7),
    ...overrides,
  });
}

const nearest = (points: CurvePoint[], target: CurvePoint) =>
  Math.min(...points.map(({ x, y }) => Math.hypot(x - target.x, y - target.y)));

describe('shapeRoadCurve', () => {
  it('runs straight along a straight route and starts and ends on its end tiles', () => {
    const centerline = Array.from({ length: 12 }, (_, x) => ({ x, y: 3 }));
    const [{ points: line }] = shape({ centerline, bend: 1 }).stretches;
    expect(line[0]).toEqual({ x: 0.5, y: 3.5 });
    expect(line.at(-1)).toEqual({ x: 11.5, y: 3.5 });
    // Full bend lets a long straight stretch wander, but never off its tiles.
    expect(line.every(({ y }) => y >= 3 && y < 4)).toBe(true);
    expect(shape({ centerline, bend: 0 }).stretches[0].points.every(({ y }) => y === 3.5)).toBe(true);
  });

  it('turns stair-stepped routes into straight diagonal lines', () => {
    const centerline: Tile[] = [];
    for (let i = 0; i < 8; i++) centerline.push({ x: i, y: i }, { x: i + 1, y: i });
    centerline.push({ x: 8, y: 8 });
    const [{ points: line }] = shape({ centerline }).stretches;
    // One straight line from the first step's centre to the last's, with no steps left.
    const [first, last] = [line[0], line.at(-1)!];
    const direction = { x: (last.x - first.x) / Math.hypot(last.x - first.x, last.y - first.y), y: 0 };
    direction.y = Math.sqrt(1 - direction.x * direction.x);
    const offsets = line.map(({ x, y }) => Math.abs((x - first.x) * direction.y - (y - first.y) * direction.x));
    expect(Math.max(...offsets)).toBeLessThan(1e-9);
  });

  it('rounds corners more widely the more it bends', () => {
    const cornerCentre = { x: 10.5, y: 5.5 };
    const tight = nearest(shape({ bend: 0 }).stretches[0].points, cornerCentre);
    const wide = nearest(shape({ bend: 1 }).stretches[0].points, cornerCentre);
    expect(tight).toBeGreaterThan(0.1);
    expect(wide).toBeGreaterThan(tight * 2);
  });

  it('keeps to its corridor, easing the bend where a wide curve would leave it', () => {
    const centerline = corner();
    const corridor = centerline;
    const { stretches } = shape({ centerline, corridor, bend: 1 });
    const allowed = new Set(corridor.map(({ x, y }) => `${x},${y}`));
    expect(stretches[0].points.every(({ x, y }) => allowed.has(`${Math.floor(x)},${Math.floor(y)}`))).toBe(true);
    // Even on a strip one tile wide, the corner is rounded rather than following the tile centres.
    expect(nearest(stretches[0].points, { x: 10.5, y: 5.5 })).toBeGreaterThan(0.05);
  });

  it('crosses tiles that must stay straight through their centres', () => {
    const ramp = { x: 10, y: 9 };
    const { stretches } = shape({
      bend: 1,
      straight: ({ x, y }) => x === ramp.x && y >= ramp.y - 1 && y <= ramp.y + 1,
    });
    const line = stretches[0].points;
    for (let y = 8.5; y <= 10.5; y += 0.25) expect(nearest(line, { x: 10.5, y })).toBeLessThan(0.01);
  });

  it('leaves gaps by its coverage and marks the tiles its painted road mostly covers', () => {
    const whole = shape({ coverage: 1 });
    const patchy = shape({ coverage: 0.5 });
    expect(whole.stretches).toHaveLength(1);
    expect(patchy.stretches.length).toBeGreaterThan(1);
    expect(patchy.tiles.length).toBeLessThan(whole.tiles.length);
    // The road arrives at both stops and turns its bend painted; gaps fall only on the straight runs between.
    const points = patchy.stretches.flatMap(({ points }) => points);
    expect(nearest(points, { x: 0.5, y: 5.5 })).toBeLessThan(0.01);
    expect(nearest(points, { x: 10.5, y: 15.5 })).toBeLessThan(0.01);
    for (let t = -1; t <= 1; t += 0.25) expect(nearest(points, { x: 10.5 + Math.min(t, 0), y: 5.5 + Math.max(t, 0) })).toBeLessThan(0.6);
    // Only ends that meet a gap fade, and inner stretches are long enough to read as road.
    expect(patchy.stretches[0].fadesIn).toBe(false);
    expect(patchy.stretches.at(-1)!.fadesOut).toBe(false);
    expect(patchy.stretches.slice(0, -1).every(({ fadesOut }) => fadesOut)).toBe(true);
    const length = (line: CurvePoint[]) =>
      line.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - line[i].x, point.y - line[i].y), 0);
    expect(patchy.stretches.slice(1, -1).every(({ points: line }) => length(line) >= 3)).toBe(true);
    // A straight one-tile road along a row covers exactly its own tiles.
    const centerline = Array.from({ length: 6 }, (_, x) => ({ x, y: 0 }));
    expect(shape({ centerline }).tiles.map(({ x, y }) => `${x},${y}`).sort()).toEqual(
      centerline.map(({ x, y }) => `${x},${y}`).sort(),
    );
  });
});
