import { describe, expect, it } from 'vitest';
import { DRAWN_ART, geometryEdges, INLINE_EDGE, OUTLINE_EDGE } from './buildingArt';

/** An opaque image one row tall: each pixel's depth, the way it faces, and its piece. */
function row(pixels: { depth: number; facing?: [number, number, number]; piece?: number }[]) {
  const data = Uint8ClampedArray.from(pixels.flatMap(() => [200, 200, 200, 255]));
  return [{ data, width: pixels.length, height: 1 } as ImageData, {
    depth: Float32Array.from(pixels.map(({ depth }) => depth)),
    facing: Float32Array.from(pixels.flatMap(({ facing = [0, 0, 1] }) => facing)),
    piece: Uint32Array.from(pixels.map(({ piece = 1 }) => piece)),
    pixel: 1 / 16,
  }] as const;
}
const flat = (...depths: number[]) => depths.map((depth) => ({ depth }));

describe('geometryEdges', () => {
  it('outlines the wall beside a column that stands in front of it, not the column', () => {
    expect([...geometryEdges(...row(flat(10, 10, 10, 9.5, 9.5, 10, 10)))])
      .toEqual([0, 0, OUTLINE_EDGE, 0, 0, OUTLINE_EDGE, 0]);
  });

  it('leaves a surface that recedes steeply but evenly alone', () => {
    expect([...geometryEdges(...row(flat(10, 10.5, 11, 11.5, 12)))]).toEqual([0, 0, 0, 0, 0]);
  });

  it('draws one inline under each step of a stair, at the foot of its riser, however steeply the riser recedes', () => {
    // Seen from above and in front: a tread, the riser of the step above it, that step's tread. Up faces the sky,
    // front faces the camera; the riser recedes steeply up the image.
    const camera = 40 * Math.PI / 180;
    const up: [number, number, number] = [0, Math.cos(camera), Math.sin(camera)];
    const front: [number, number, number] = [0, -Math.sin(camera), Math.cos(camera)];
    const column = [{ depth: 10.32, facing: up }, { depth: 10.3, facing: up }, { depth: 10.22, facing: front },
      { depth: 10.14, facing: front }, { depth: 10.12, facing: up }, { depth: 10.1, facing: up }];
    const [image, passes] = row(column);
    // Lay the row out as a column, top to bottom, as the stair is seen.
    const tall = { ...image, width: 1, height: column.length } as ImageData;
    expect([...geometryEdges(tall, passes)]).toEqual([0, 0, 0, INLINE_EDGE, 0, 0]);
  });

  it('leaves small steps within one piece alone, as on stepped or faceted carving', () => {
    expect([...geometryEdges(...row(flat(10, 10, 9.94, 9.94, 10)))]).toEqual([0, 0, 0, 0, 0]);
  });

  it('draws one inline along a sharp crease that folds inward, but none along one that folds outward or a gentle curve', () => {
    const turn = (degrees: number): [number, number, number] =>
      [Math.sin(degrees * Math.PI / 180), 0, Math.cos(degrees * Math.PI / 180)];
    // A face turned back toward the one beside it meets it in a corner; one turned away meets it at an edge.
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 10, facing: turn(-90) }, { depth: 10, facing: turn(-90) }]))])
      .toEqual([0, INLINE_EDGE, 0, 0]);
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 10, facing: turn(90) }, { depth: 10, facing: turn(90) }]))])
      .toEqual([0, 0, 0, 0]);
    expect([...geometryEdges(...row([0, 20, 40, 60].map((degrees) => ({ depth: 10, facing: turn(degrees) }))))])
      .toEqual([0, 0, 0, 0]);
  });

  it('draws no line on or round drawn sprite art, which brings its own outline', () => {
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 9.5, piece: DRAWN_ART }, { depth: 9.5, piece: DRAWN_ART }, { depth: 10 }]))])
      .toEqual([0, 0, 0, 0, 0]);
  });

  it('draws an inline where a piece stands a little off another, but none round a decal on a wall', () => {
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 9.95, piece: 2 }, { depth: 9.95, piece: 2 }]))])
      .toEqual([0, INLINE_EDGE, 0, 0]);
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 9.997, piece: 2 }, { depth: 9.997, piece: 2 }]))])
      .toEqual([0, 0, 0, 0]);
    // A tint on the wall faces its own way, but lies on another piece.
    expect([...geometryEdges(...row([{ depth: 10 }, { depth: 10 }, { depth: 9.999, piece: 2, facing: [1, 0, 0] }]))])
      .toEqual([0, 0, 0]);
  });
});
