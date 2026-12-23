import { describe, expect, it } from 'vitest';
import { buildRockPieceGeometry, geometryBounds, rasterizePiecesIntoHeights } from './rockPieces';
import type { RockPiece } from '../types/schema';

function makePiece(overrides: Partial<RockPiece> = {}): RockPiece {
  return {
    id: 'piece-test',
    x: 4,
    y: 5,
    baseY: -0.5,
    shape: 'stack',
    rockTypeId: 'base:limestone',
    radius: 1.15,
    height: 4.2,
    rotation: 0.3,
    seed: 7,
    ...overrides,
  };
}

describe('rockPieces', () => {
  it('builds deterministic valid geometries for stack, spire, and boulder shapes', () => {
    for (const shape of ['stack', 'spire', 'boulder'] as const) {
      const piece = makePiece({ shape });
      const geoA = buildRockPieceGeometry(piece);
      const geoB = buildRockPieceGeometry(piece);
      const posA = geoA.getAttribute('position');
      const posB = geoB.getAttribute('position');
      expect(posA.count).toBeGreaterThan(0);
      expect(posA.count % 3).toBe(0);
      expect(Array.from(posA.array)).toEqual(Array.from(posB.array));
      const bounds = geometryBounds([geoA]);
      expect(bounds.minX).toBeLessThan(piece.x);
      expect(bounds.maxX).toBeGreaterThan(piece.x);
      expect(bounds.maxUp).toBeGreaterThan(piece.baseY + piece.y);
      geoA.dispose();
      geoB.dispose();
    }
  });

  it('rasterizes piece triangles into a height grid above zero', () => {
    const piece = makePiece({ x: 4, y: 4, baseY: -0.5, radius: 1.0, height: 4.0 });
    const geo = buildRockPieceGeometry(piece);
    const width = 64;
    const height = 64;
    const top = new Float32Array(width * height);
    rasterizePiecesIntoHeights(top, { x: 2, z: -6 }, width, height, 16, [geo]);
    const maxH = Math.max(...top);
    expect(maxH).toBeGreaterThan(3.0);
    expect(top[0]).toBe(0);
    geo.dispose();
  });
});
