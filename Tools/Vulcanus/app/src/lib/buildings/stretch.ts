import type { PieceBox } from './architectureKit';

type Span = [number, number];
/** A span along each axis that stretches, and where it is laid, both in tiles. */
export type Fit = { x?: { span: Span; to: Span }; y?: { span: Span; to: Span } };

/** Where a coordinate lands when `span` is laid on `to`: beyond it, it moves with the nearer end; inside, it scales. */
function place(value: number, [from, to]: Span, [placedFrom, placedTo]: Span) {
  if (value <= from) return value + placedFrom - from;
  if (value >= to) return value + placedTo - to;
  return placedFrom + (value - from) * (placedTo - placedFrom) / (to - from);
}

/** A piece's boxes stretched to fit: each axis's span is laid where `fit` says, the rest moves with it. */
export function stretchBoxes(boxes: PieceBox[], fit: Fit): PieceBox[] {
  const along = (value: number, axis: 0 | 1) => {
    const rule = axis === 0 ? fit.x : fit.y;
    return rule ? place(value, rule.span, rule.to) : value;
  };
  return boxes.map(({ material, min, max }) => ({
    material,
    min: [along(min[0], 0), along(min[1], 1), min[2]],
    max: [along(max[0], 0), along(max[1], 1), max[2]],
  }));
}
