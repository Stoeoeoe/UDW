import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countColors, measureInk, measureSprite } from './building-audit-metrics.mjs';

test('a missing stretch on one post is localized even inside a mostly outlined facade', () => {
  const width = 12, height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    mask[i] = x >= 4 && x <= 7;
    const outlined = x === 7 || (x === 4 && (y < 20 || y >= 30));
    const tone = outlined ? 40 : 100;
    data.set([tone, tone, tone, 255], 4 * i);
  }
  const { edges, misses } = measureSprite({ data, width, height }, mask);
  assert.deepEqual(edges.left, { sampled: 62, dark: 52, longestGap: 10 });
  assert.deepEqual(edges.right, { sampled: 62, dark: 62, longestGap: 0 });
  assert.deepEqual(misses, Array.from({ length: 10 }, (_, n) => (20 + n) * width + 4));
});

test('silhouette ink is measured against the house pixels it borders', () => {
  const width = 6, height = 3;
  const data = new Uint8ClampedArray(width * height * 4);
  const ink = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
    const i = y * width + x;
    ink[i] = x === 2;
    const tone = x < 2 ? 0 : x === 2 ? 30 : 130;
    data.set([tone, tone, tone, x < 2 ? 0 : 255], 4 * i);
  }
  const { pixels, meanDrop } = measureInk({ data, width, height }, ink);
  assert.equal(pixels, 1);
  assert.ok(Math.abs(meanDrop - 100) < 1);
});

test('counts the distinct colours of opaque pixels only', () => {
  const data = new Uint8ClampedArray([10, 20, 30, 255, 10, 20, 30, 255, 40, 50, 60, 255, 99, 99, 99, 0]);
  assert.equal(countColors({ data }), 2);
});
