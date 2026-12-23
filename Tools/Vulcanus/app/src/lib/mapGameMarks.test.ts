import { levelCellsOf } from './reliefCells';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildTerrainMarks, ladderPreview, rampPreview } from './mapGameMarks';
import { testMap } from './buildings/mapPlacement.fixture';

// Three tiles wide and four deep: the south two rows at level 0, the north two at level 1.
function step() {
  const map = { ...testMap('test:step', []), width: 3, height: 4 };
  map.relief = { levelCells: levelCellsOf([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], 3, 4), slopes: new Array(12).fill(0), ladders: [] };
  return map;
}

const color = (line: THREE.LineSegments) => (line.material as THREE.LineBasicMaterial).color.getHex();
const points = (line: THREE.LineSegments) => {
  const position = line.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(position, index));
};

describe('the game view’s ramp and ladder previews', () => {
  it('shows a ramp that fits in white, climbing onto the step', () => {
    // The foot of a ramp rising north: row 2 from the north is the second row from the south.
    const ramp = rampPreview(step(), { x: 1, y: 2 }, 'north');
    expect(color(ramp)).toBe(0xffffff);
    const heights = points(ramp).map(({ y }) => y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.5);
  });

  it('shows a ramp that does not fit in red', () => {
    expect(color(rampPreview(step(), { x: 1, y: 0 }, 'north'))).toBe(0xe53e3e);
  });

  it('stands a ladder on the wall north of its foot, one level high', () => {
    const map = step();
    const ladder = ladderPreview(map, { x: 1, y: 2 });
    expect(color(ladder)).toBe(0xffffff);
    const shown = points(ladder);
    // The wall between the level-0 row (north 1 to 2) and the step is at north 2.
    for (const { z } of shown) expect(z).toBeCloseTo(-2 + 0.03);
    expect(Math.min(...shown.map(({ y }) => y))).toBe(0);
    expect(Math.max(...shown.map(({ y }) => y))).toBe(1);
    expect(color(ladderPreview(map, { x: 0, y: 2 }))).toBe(0xe53e3e);
  });

  it('draws placed ladders on their walls', () => {
    const map = step();
    map.layers = [{ id: 'elevation', name: 'Elevation', kind: 'elevation', visible: true } as never];
    map.relief!.ladders.push({ x: 1, y: 1 });
    const [ladders] = buildTerrainMarks(map, 16).children as THREE.LineSegments[];
    expect(points(ladders).every(({ z }) => Math.abs(z + 2 - 0.03) < 1e-6)).toBe(true);
  });
});
