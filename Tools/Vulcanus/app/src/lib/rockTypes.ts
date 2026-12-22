import { isTerrainProjectAsset } from './terrainPalette';

/**
 * A kind of rock (`terrain/<name>.rocktype.json`, listed in the terrain palette): the shape its surface breaks into
 * and its art. Shape values are in tiles (levels) or shares of a layer.
 */
export interface RockType {
  id: string;
  name: string;
  /** Each layer's height. */
  layerHeight: number;
  /** The share of a layer that is ledge; the rest is the riser up to the next. */
  ledge: number;
  /** How far the layers' edges wander, as a share of a layer. */
  layerWander: number;
  /** How far the painted shape is pushed about sideways, so outlines and layers wander. */
  warp: number;
  /** How deep crags cut. */
  crags: number;
  /** The rocks its faces are drawn as, in tiles: how wide they are, and how far one's top stands above the next's. */
  blockWidth: number;
  blockHeight: number;
  /** Five shades, darkest first, as `#rrggbb`. */
  ramp: string[];
  /** The silhouette's colour. */
  outline: string;
  /** A square tiling sprite over the shades: clear keeps a shade, black and dark grey darken it a little, light lightens it a little. */
  detail: string;
}

export const ROCK_TYPE_REFERENCE = /^terrain\/[a-z0-9_-]+\.rocktype\.json$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;

/** The rock type read from `reference`, checked. */
export function checkRockType(value: unknown, reference: string): RockType {
  const type = value as RockType | null;
  const inRange = (number: unknown, min: number, max: number) => typeof number === 'number' && number >= min && number <= max;
  if (!type || typeof type.id !== 'string' || !type.id.includes(':') || typeof type.name !== 'string' || !type.name.trim()
    || !inRange(type.layerHeight, 0.25, 4) || !inRange(type.ledge, 0, 0.9) || !inRange(type.layerWander, 0, 1)
    || !inRange(type.warp, 0, 1) || !inRange(type.crags, 0, 1)
    || !inRange(type.blockWidth, 0.25, 4) || !inRange(type.blockHeight, 0.25, 4)
    || !Array.isArray(type.ramp) || type.ramp.length !== 5 || !type.ramp.every((shade) => COLOUR.test(shade))
    || !COLOUR.test(type.outline) || typeof type.detail !== 'string' || !isTerrainProjectAsset(type.detail))
    throw new Error(`Rock type '${reference}' needs an id, a name, its shape (layer height 0.25–4 levels, ledge 0–0.9, `
      + 'layer wander, warp and crags 0–1, block width and height 0.25–4 tiles), five ramp shades and an outline as #rrggbb, and a detail sprite under assets/.');
  return type;
}
