import type { PieceBox } from './architectureKit';

type Span = [number, number];
/**
 * A span along each axis that stretches, and where it is laid, both in tiles. A span across (`x`) can `repeat`: the
 * boxes inside it are copied as many times as fit, each copy a little stretched to fill it exactly, while the boxes
 * crossing it still get longer.
 */
export type Fit = { x?: { span: Span; to: Span; repeat?: boolean }; y?: { span: Span; to: Span } };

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
  const repeat = fit.x?.repeat ? fit.x : undefined;
  const [from, to] = repeat?.span ?? [0, 0];
  const copies = repeat ? Math.max(1, Math.round((repeat.to[1] - repeat.to[0]) / (to - from))) : 1;
  return boxes.flatMap(({ material, min, max }) => {
    if (!repeat || min[0] < from || max[0] > to)
      return [{ material, min: [along(min[0], 0), along(min[1], 1), min[2]], max: [along(max[0], 0), along(max[1], 1), max[2]] } satisfies PieceBox];
    // A box inside the repeated span: one copy per module, the modules laid end to end across where the span is laid.
    const step = (repeat.to[1] - repeat.to[0]) / copies;
    const scale = step / (to - from);
    return Array.from({ length: copies }, (_, i): PieceBox => ({
      material,
      min: [repeat.to[0] + i * step + (min[0] - from) * scale, along(min[1], 1), min[2]],
      max: [repeat.to[0] + i * step + (max[0] - from) * scale, along(max[1], 1), max[2]],
    }));
  });
}
