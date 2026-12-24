import { isTerrainProjectAsset } from './terrainPalette';

/**
 * A kind of rock (`<name>.rocktype.json`, listed in the terrain palette): the shape its surface breaks into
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
  /** The share of its bigger rocks that plants grow on, trailing over their edges. */
  plants: number;
  /** How large the plants are and how far they trail, each 1 as usual. */
  plantSize: number;
  plantTrail: number;
  /** How far plants gather in some parts of the mountain and leave others bare: 0 spread evenly, 1 only in those parts. */
  plantGathering: number;
  /** How much of its plants and bushes grows on small rocks, as a share of what grows on mountains. */
  smallRockPlants: number;
  /** How thickly low bushes stand along the top of its mountains, 0 none and 1 closed scrub, and their size, 1 as usual. */
  scrub: number;
  scrubSize: number;
  /** The plants' and the bushes' four shades, darkest first, which is also their outline. */
  plantRamp: string[];
  scrubRamp: string[];
  /** The share of its bigger rocks that birds have left droppings on, their size, 1 as usual, how
   * much they cover the rock, 1 fully, and their colour. */
  droppings: number;
  droppingSize: number;
  droppingOpacity: number;
  droppingColor: string;
  /** The share of its rocks that minerals have run down in soft streaks, and the streaks' colour. */
  stains: number;
  stainColor: string;
  /** The share of its rocks that flat crusts of lichen grow on, and the lichen's colour. */
  lichen: number;
  lichenColor: string;
  /** How far up its faces the sea wets them, in texels, the colour it darkens them to, and how clear the salt line over it is. */
  waterline: number;
  waterlineColor: string;
  saltLine: number;
  /** How far the ground grows up its foot at most, in texels. */
  groundGrowth: number;
  /** A square tiling sprite over the shades: clear keeps a shade, black and dark grey darken it a little, light lightens it a little. */
  detail: string;
}

export const ROCK_TYPE_REFERENCE = /^(?:[^\\/:.][^\\/:]*\/)*[a-z0-9_-]+\.rocktype\.json$/;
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
    || !inRange(type.plants, 0, 1) || !inRange(type.plantSize, 0.25, 3) || !inRange(type.plantTrail, 0, 4)
    || !inRange(type.smallRockPlants, 0, 1) || !inRange(type.scrub, 0, 1) || !inRange(type.scrubSize, 0.5, 3)
    || !inRange(type.plantGathering, 0, 1) || !inRange(type.droppings, 0, 1) || !inRange(type.droppingSize, 0.25, 3) || !inRange(type.droppingOpacity, 0, 1) || !COLOUR.test(type.droppingColor)
    || !inRange(type.stains, 0, 1) || !COLOUR.test(type.stainColor)
    || !inRange(type.lichen, 0, 1) || !COLOUR.test(type.lichenColor)
    || !inRange(type.waterline, 0, 16) || !COLOUR.test(type.waterlineColor) || !inRange(type.saltLine, 0, 1)
    || !Number.isInteger(type.groundGrowth) || !inRange(type.groundGrowth, 0, 12)
    || !Array.isArray(type.plantRamp) || type.plantRamp.length !== 4 || !type.plantRamp.every((shade) => COLOUR.test(shade))
    || !Array.isArray(type.scrubRamp) || type.scrubRamp.length !== 4 || !type.scrubRamp.every((shade) => COLOUR.test(shade))
    || !COLOUR.test(type.outline) || typeof type.detail !== 'string' || !isTerrainProjectAsset(type.detail))
    throw new Error(`Rock type '${reference}' needs an id, a name, its shape (layer height 0.25–4 levels, ledge 0–0.9, `
      + 'layer wander, warp and crags 0–1, block width and height 0.25–4 tiles), five ramp shades, four plant shades, four scrub shades, a stain colour, a lichen colour, a waterline colour, a dropping colour and an outline as #rrggbb, '
      + 'its plants (share, gathering and share on small rocks 0–1, size 0.25–3, trail 0–4), scrub (0–1, size 0.5–3), droppings, their opacity, stains, lichen and salt line 0–1, waterline 0–16 texels, dropping size 0.25–3, ground growth of 0–12 whole texels, and a detail sprite under assets/.');
  return type;
}
