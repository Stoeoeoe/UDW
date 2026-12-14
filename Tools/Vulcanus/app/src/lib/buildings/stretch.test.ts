import { expect, it } from 'vitest';
import type { PieceBox } from './architectureKit';
import { stretchBoxes } from './stretch';

// A doorway one tile wide and two high, with a step below its threshold, a jamb and a head across both jambs.
const boxes: PieceBox[] = [
  { material: 'step', min: [-0.6, 0, 0], max: [0.6, 0.2, 0.4] },
  { material: 'frame', min: [-0.6, 0, 0], max: [-0.5, 2.2, 0.1] },
  { material: 'frame', min: [-0.6, 2.2, 0], max: [0.6, 2.4, 0.1] },
];

it('stretches a doorway wider and shorter, keeping its frame and step the same size', () => {
  const [placedStep, placedJamb, placedHead] = stretchBoxes(boxes, {
    x: { span: [-0.5, 0.5], to: [-1, 1] }, y: { span: [0.2, 2], to: [0.2, 1.5] } });
  // Beyond the spans, boxes move with the nearer end; across them, they grow or shrink.
  expect(placedStep.min).toEqual([-1.1, 0, 0]);
  expect(placedStep.max).toEqual([1.1, 0.2, 0.4]);
  expect(placedJamb.min).toEqual([-1.1, 0, 0]);
  expect(placedJamb.max[0]).toBeCloseTo(-1);
  expect(placedJamb.max[1]).toBeCloseTo(1.7);
  expect(placedHead.min.map((value) => +value.toFixed(6))).toEqual([-1.1, 1.7, 0]);
  expect(placedHead.max.map((value) => +value.toFixed(6))).toEqual([1.1, 1.9, 0.1]);
});
