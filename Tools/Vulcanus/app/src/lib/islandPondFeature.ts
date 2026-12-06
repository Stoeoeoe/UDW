import { condition } from './islandConstraints';
import { registerIslandFeature } from './islandFeatureModule';
import { tileIndex } from './islandGeography';
import type { Tile } from './islandPlanningModel';

/** Tiles of ground kept level and clear around a pond, for its bank and to walk around it. */
export const PondMargin = 2;
/** Points along a pond's shoreline. */
const OutlinePoints = 32;
/** How far a pond's shore wanders in and out, as a share of its radius. */
const ShoreWander = 0.18;

type Point = { x: number; y: number };

export const pondFeature = registerIslandFeature({
  kind: 'pond',
  stage: 'connection',
  plan({ id, placement }, { width, height, inside, free, random }) {
    const shape = random(`pond/${id}`);
    const { min, max } = placement.size;
    const across = min + Math.floor(shape() * (max - min + 1));
    const shore = pondShore(across, shape);
    const reach = Math.ceil(across / 2) + PondMargin + 1;
    for (const anchor of pondSites(width, height, reach, shape)) {
      const outline = shore.map(({ x, y }) => ({ x: anchor.x + 0.5 + x, y: anchor.y + 0.5 + y }));
      const footprint = tilesUnder(outline);
      const area = grow(footprint, PondMargin);
      if (!area.every((tile) => inside(tile) && free(tile))) continue;
      const water = new Set(footprint.map(key));
      return {
        // The pond lies on land the island keeps for it, levelled with its margin.
        requirements: { land: area, water: [], dirt: [] },
        reserve: area,
        level: area,
        instance: {
          anchor,
          geometry: 'area',
          footprint,
          clearance: area.filter((tile) => !water.has(key(tile))),
          corridor: [],
          outline,
          blocksWalking: true,
        },
      };
    }
    return undefined;
  },
  assess({ id }, { width, elevation, slopes, instancesFor }) {
    return instancesFor(id).map(({ footprint, clearance }) => {
      const area = [...footprint, ...clearance];
      const levels = area.map((tile) => elevation?.[tileIndex(tile, width)]);
      const level =
        !elevation ||
        (levels.every((value) => value === levels[0] && value !== undefined && value >= 0) &&
          area.every((tile) => !slopes?.[tileIndex(tile, width)]));
      return condition(
        id,
        'pond-level',
        level,
        level ? 'Pond lies on level ground.' : 'Pond ground is not level.',
      );
    });
  },
});

/**
 * A pond's shoreline around its middle: a circle the size across, stretched a little one way and wandering in and
 * out by smooth noise, so each pond is an irregular, rounded blob.
 */
export function pondShore(across: number, random: () => number): Point[] {
  const radius = across / 2;
  const stretch = 0.85 + random() * 0.3;
  const waves = [2, 3, 5].map((frequency) => ({ frequency, phase: random() * Math.PI * 2, weight: random() }));
  const total = waves.reduce((sum, { weight }) => sum + weight, 0) || 1;
  return Array.from({ length: OutlinePoints }, (_, i) => {
    const angle = (i / OutlinePoints) * Math.PI * 2;
    const wander = waves.reduce(
      (sum, { frequency, phase, weight }) => sum + Math.sin(angle * frequency + phase) * weight,
      0,
    );
    const r = radius * (1 + (ShoreWander * wander) / total);
    return { x: Math.cos(angle) * r * stretch, y: (Math.sin(angle) * r) / stretch };
  });
}

/** Whether a point lies inside a closed outline. */
export function insideOutline({ x, y }: Point, outline: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i];
    const b = outline[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Tiles any part of the outline's water covers, sampled four by four per tile. */
function tilesUnder(outline: Point[]): Tile[] {
  const xs = outline.map(({ x }) => x);
  const ys = outline.map(({ y }) => y);
  const tiles: Tile[] = [];
  for (let y = Math.floor(Math.min(...ys)); y <= Math.floor(Math.max(...ys)); y++)
    for (let x = Math.floor(Math.min(...xs)); x <= Math.floor(Math.max(...xs)); x++) {
      let covered = false;
      for (let sy = 0; sy < 4 && !covered; sy++)
        for (let sx = 0; sx < 4 && !covered; sx++)
          covered = insideOutline({ x: x + (sx + 0.5) / 4, y: y + (sy + 0.5) / 4 }, outline);
      if (covered) tiles.push({ x, y });
    }
  return tiles;
}

/** The tiles and every tile within the distance of them, in steps that include diagonals. */
function grow(tiles: Tile[], distance: number): Tile[] {
  const result = new Map<string, Tile>();
  for (const { x, y } of tiles)
    for (let dy = -distance; dy <= distance; dy++)
      for (let dx = -distance; dx <= distance; dx++) result.set(key({ x: x + dx, y: y + dy }), { x: x + dx, y: y + dy });
  return [...result.values()];
}

/** Candidate middles for a pond, in random order, kept well inside the map so the island forms around it. */
function* pondSites(width: number, height: number, reach: number, random: () => number) {
  const tiles: Tile[] = [];
  const marginX = Math.max(reach, Math.floor(width * 0.2));
  const marginY = Math.max(reach, Math.floor(height * 0.2));
  for (let y = marginY; y < height - marginY; y++)
    for (let x = marginX; x < width - marginX; x++) tiles.push({ x, y });
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  yield* tiles;
}

const key = ({ x, y }: Tile) => `${x},${y}`;
