import { describe, expect, it } from 'vitest';
import { TEST_ROCK_TYPE } from './rockType.fixture';
import { drawWaterline } from './rockWaterline';

const [width, height, sea] = [32, 40, 30];

/** A light grey face standing in the sea from row 30 down; gives the brightness of each texel once its waterline is drawn. */
function drawn({ waterline = 6, saltLine = 0.6, up = 0.3 }) {
  const color = new Uint8ClampedArray(width * height * 4).fill(150);
  const normal = new Float32Array(width * height * 3);
  for (let index = 0; index < width * height; index++) normal.set([0, up, 0.9], 3 * index);
  const type = { ...TEST_ROCK_TYPE, waterline, saltLine, waterlineColor: '#101810' };
  const sunken = (index: number) => index >= sea * width;
  drawWaterline({ color, normal, width, height, corner: { x: 0, y: 0 } }, sunken, (index) => sunken(index) ? null : type);
  return (x: number, y: number) => color[4 * (y * width + x)];
}
const columns = Array.from({ length: width }, (_, x) => x);

describe('drawWaterline', () => {
  it('darkens the face over the water, with a pale line above, and leaves the rest', () => {
    const at = drawn({});
    for (const x of columns) {
      expect(at(x, sea - 1)).toBeLessThan(90);
      expect(at(x, sea - 15)).toBe(150);
      expect(at(x, sea)).toBe(150);
    }
    expect(columns.some((x) => Array.from({ length: 12 }, (_, up) => at(x, sea - 1 - up)).some((light) => light > 150))).toBe(true);
  });

  it('leaves caps dry, and rock types without a waterline', () => {
    for (const x of columns) {
      expect(drawn({ up: 0.95 })(x, sea - 1)).toBe(150);
      expect(drawn({ waterline: 0 })(x, sea - 1)).toBe(150);
    }
  });
});
