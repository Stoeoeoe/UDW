import { describe, expect, it } from 'vitest';
import type { BuildingBlock, BuildingMassing } from '../../types/building';
import { blockHandles, massingMesh, type MassingPart } from './massingMesh';

const block = (id: string, x: number, y: number, width: number, depth: number, roof: BuildingBlock['roof']): BuildingBlock =>
  ({ id, x, y, width, depth, storeys: 1, roof });
const massing = (blocks: BuildingBlock[], extra: Partial<BuildingMassing> = {}): BuildingMassing =>
  ({ blocks, entrance: { id: 'entrance', x: 0, y: blocks[0].depth - 1, side: 'south' }, ...extra });

type Triangle = { points: number[][]; normal: number[] };
const trianglesOf = ({ positions }: MassingPart): Triangle[] => {
  const result: Triangle[] = [];
  for (let i = 0; i < positions.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((at) => positions.slice(i + at, i + at + 3));
    const u = b.map((value, k) => value - a[k]);
    const v = c.map((value, k) => value - a[k]);
    result.push({ points: [a, b, c], normal: [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] });
  }
  return result;
};
const part = (parts: MassingPart[], id: string) =>
  parts.find(({ item }) => (item.kind === 'entrance' ? 'entrance' : item.id) === id)!;

describe('massing mesh', () => {
  it('builds a flat block as a box with its roof up and its walls out', () => {
    const parts = massingMesh(massing([block('box', 0, 0, 2, 1, { kind: 'flat' })]), new Map([['box', 3]]), []);
    expect(parts.map(({ item }) => item)).toEqual([{ kind: 'block', id: 'box' }]);
    const triangles = trianglesOf(parts[0]);
    const roofs = triangles.filter(({ normal }) => normal[1] > 0);
    const walls = triangles.filter(({ normal }) => normal[1] === 0);
    expect(roofs).toHaveLength(16);
    expect(roofs.every(({ points }) => points.every(([, height]) => height === 3))).toBe(true);
    expect(walls).toHaveLength(24);
    // Each wall faces away from the middle of the box.
    for (const { points, normal } of walls) {
      const [x, , y] = points[0].map((value, k) => (value + points[1][k] + points[2][k]) / 3);
      expect(normal[0] * (x - 1) + normal[2] * (y - 0.5)).toBeGreaterThan(0);
    }
  });

  it('raises a gable to its ridge, with the gable ends in its walls', () => {
    const parts = massingMesh(massing([block('hall', 0, 0, 4, 2, { kind: 'gable', ridge: 'x', rise: 1 })]), new Map([['hall', 2]]), []);
    const heights = trianglesOf(parts[0]).flatMap(({ points }) => points.map(([, height]) => height));
    expect(Math.max(...heights)).toBe(3);
    const ridge = trianglesOf(parts[0]).flatMap(({ points }) => points).filter(([, height]) => height === 3);
    expect(ridge.every(([, , y]) => y === 1)).toBe(true);
  });

  it('leaves a hole open, walled round, with its floor to pick', () => {
    const court = massing([block('house', 0, 0, 3, 3, { kind: 'flat' })], { holes: [{ id: 'court', x: 1, y: 1, width: 1, depth: 1 }] });
    const parts = massingMesh(court, new Map([['house', 2]]), []);
    const house = trianglesOf(part(parts, 'house'));
    const over = (x: number, y: number) => house.some(({ points, normal }) => normal[1] > 0 &&
      points.every(([px, , py]) => px >= x && px <= x + 1 && py >= y && py <= y + 1));
    expect(over(1, 1)).toBe(false);
    expect(over(0, 0)).toBe(true);
    // The court's walls face into it.
    expect(house.some(({ points, normal }) => normal[0] < 0 && points.every(([x]) => x === 2))).toBe(true);
    expect(trianglesOf(part(parts, 'court')).every(({ normal }) => normal[1] > 0)).toBe(true);
  });

  it('keeps each block its own solid, so crossing roofs meet where they cut into each other', () => {
    const blocks = [
      block('nave', 0, 0, 4, 6, { kind: 'gable', ridge: 'y', rise: 2 }),
      block('transept', -1, 2, 6, 2, { kind: 'gable', ridge: 'x', rise: 1 }),
    ];
    const parts = massingMesh(massing(blocks), new Map([['nave', 3], ['transept', 3]]), []);
    const peak = (id: string) => Math.max(...trianglesOf(part(parts, id)).flatMap(({ points }) => points.map(([, h]) => h)));
    expect([peak('nave'), peak('transept')]).toEqual([5, 4]);
    // The transept's wall runs right through the nave, down to the ground.
    const walls = trianglesOf(part(parts, 'transept')).filter(({ points, normal }) => normal[1] === 0 && points.every(([x]) => x === 5));
    expect(Math.min(...walls.flatMap(({ points }) => points.map(([, h]) => h)))).toBe(0);
  });

  it('marks an opening the size of its art, just in front of its wall', () => {
    const shell = massing([block('box', 0, 0, 2, 2, { kind: 'flat' })]);
    const parts = massingMesh(shell, new Map([['box', 3]]),
      [{ kind: 'entrance', id: 'entrance', x: 0, y: 1, side: 'south', bottom: 0.25, width: 0.5, height: 1 }]);
    const points = trianglesOf(part(parts, 'entrance')).flatMap(({ points }) => points);
    expect(points.every(([, , y]) => y === 2.02)).toBe(true);
    expect([Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))]).toEqual([0.25, 0.75]);
    expect([Math.min(...points.map(([, h]) => h)), Math.max(...points.map(([, h]) => h))]).toEqual([0.25, 1.25]);
    expect(trianglesOf(part(parts, 'entrance')).every(({ normal }) => normal[2] > 0)).toBe(true);
  });

  it('puts the wall head handle on the south eave and the peak handle on the ridge or high edge', () => {
    expect(blockHandles(block('hall', 0, 0, 4, 2, { kind: 'gable', ridge: 'x', rise: 1 }), 2)).toEqual({ wall: [2, 2, 2], roof: [2, 3, 1] });
    expect(blockHandles(block('lean', 2, 0, 2, 4, { kind: 'shed', side: 'east', rise: 1 }), 2).roof).toEqual([2, 3, 2]);
    expect(blockHandles(block('deck', 0, 0, 2, 2, { kind: 'flat' }), 3)).toEqual({ wall: [1, 3, 2] });
  });
});
