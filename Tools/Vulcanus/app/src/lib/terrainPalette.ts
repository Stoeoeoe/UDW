import type { RockType } from './rockTypes';
export const terrainPaletteFilename = 'terrain.terrainpalette';
export type Variation = { id: string; tiles: string; tileWeights?: number[]; rule: string; patchSize: number; coverage: number };
export type Footsteps = { walk: string; run: string; minPitch: number; maxPitch: number; volume: number };
export type Scatter = {
  stamps: string;
  perTile: number;
  beachOnly?: boolean;
  edgeClearance: number;
  clumpSize: number;
  clumpAmount: number;
  rarity?: { decoration: string; weight: number }[];
};
export type Surface = {
  id: string;
  material: string;
  mapTerrainIds: string[];
  tiles: string;
  tileWeights?: number[];
  edgePriority: number;
  footsteps?: Footsteps;
  variations: Variation[];
  scatter: Scatter[];
};
export type Transition = { from: string; into: string; width: number; roughness: number };
export type Palette = {
  id: string;
  surfaces: Surface[];
  edgeWidth: number;
  edgeRoughness: number;
  surfLoop?: string;
  transitions: Transition[];
  /** The kinds of rock, from the files the palette lists; the first is the map's rock until rock can be painted by kind. */
  rockTypes?: RockType[];
  /** The id of the listed rock type cliffs are drawn as. */
  cliffRockType?: string;
};
/** A ground the map can be painted with. */
export type GroundMaterial = {
  /** The map terrain id painting writes: the surface's first. */
  id: string;
  /** Every map terrain id that shows as this ground. */
  ids: readonly string[];
  name: string;
  tiles: string;
};

/** The palette's surfaces that have a map terrain id, in the palette's order. */
export function paintableGround(palette: Palette | null): GroundMaterial[] {
  return (palette?.surfaces ?? []).filter(({ mapTerrainIds }) => mapTerrainIds.length > 0).map(({ material, mapTerrainIds, tiles }) =>
    ({ id: mapTerrainIds[0], ids: mapTerrainIds, name: material.replace(/([a-z])([A-Z])/g, '$1 $2'), tiles }));
}

const validWeights = (weights?: number[]) => !weights?.length
  || (weights.every((weight) => Number.isInteger(weight) && weight >= 0 && weight <= 100) && weights.some((weight) => weight > 0));

export const isTerrainProjectAsset = (path: string) => path.startsWith('assets/') && !/[\\:]/.test(path)
  && !path.split('/').some((part) => !part || part === '.' || part === '..');

export function prepareTerrainPalette(palette: Palette): Palette {
  if (!(palette.edgeWidth >= 0 && palette.edgeWidth <= 4 && palette.edgeRoughness >= 0 && palette.edgeRoughness <= 1))
    throw new Error('Edge width must be 0–4 and roughness must be 0–1.');
  const priorities = new Map(palette.surfaces.map((entry) => [entry.id, entry.edgePriority]));
  const aliases = new Set<string>();
  const distinct = new Set(priorities.values());
  if (distinct.size !== palette.surfaces.length || [...distinct].some((value) => !Number.isInteger(value) || value < 0))
    throw new Error('Give each surface a different nonnegative overlap priority.');
  const pairs = new Set<string>();
  for (const transition of palette.transitions) {
    const pair = `${transition.from}/${transition.into}`;
    if (pairs.has(pair) || !((priorities.get(transition.from) ?? -1) > (priorities.get(transition.into) ?? Infinity))
      || !(transition.width >= 0 && transition.width <= 4 && transition.roughness >= 0 && transition.roughness <= 1))
      throw new Error(`Check the edge from ${transition.from} into ${transition.into}.`);
    pairs.add(pair);
  }
  for (const entry of palette.surfaces) {
    for (const alias of entry.mapTerrainIds.map((value) => value.trim()).filter(Boolean)) {
      if (aliases.has(alias)) throw new Error(`Map terrain ID ${alias} is assigned to more than one entry.`);
      aliases.add(alias);
    }
    if (!isTerrainProjectAsset(entry.tiles) || !validWeights(entry.tileWeights)) throw new Error(`Check the tile art and weights for ${entry.id}.`);
    const cue = entry.footsteps;
    if (cue && (!isTerrainProjectAsset(cue.walk) || !isTerrainProjectAsset(cue.run)
      || !(cue.volume >= 0 && cue.volume <= 1 && cue.minPitch > 0 && cue.minPitch <= cue.maxPitch && cue.maxPitch <= 3)))
      throw new Error(`Check the footstep clips, pitch, and volume for ${entry.id}.`);
    for (const scatter of entry.scatter) {
      if (!isTerrainProjectAsset(scatter.stamps) || !(scatter.perTile >= 0) || !(scatter.clumpSize >= 0)
        || !(scatter.clumpAmount >= 0 && scatter.clumpAmount <= 1) || !Number.isInteger(scatter.edgeClearance)
        || scatter.edgeClearance < 0 || (scatter.rarity?.length && (
          scatter.rarity.some((entry) => !entry.decoration.trim() || !Number.isInteger(entry.weight) || entry.weight < 0 || entry.weight > 100)
          || !scatter.rarity.some((entry) => entry.weight > 0)
        ))) throw new Error(`Check the decoration settings on ${entry.id}.`);
    }
    const ids = new Set<string>();
    for (const variation of entry.variations) {
      const moistureLimit = /^moisture\s*[<>]\s*(.*)$/.exec(variation.rule);
      if (!/^[a-z0-9_-]+:[a-z0-9_-]+$/.test(variation.id) || ids.has(variation.id)
        || !isTerrainProjectAsset(variation.tiles) || !validWeights(variation.tileWeights)
        || !/^(random|(height|shore|moisture)\s*[<>]\s*\d+(\.\d+)?)$/.test(variation.rule)
        || (moistureLimit && Number(moistureLimit[1]) > 1)
        || !(variation.coverage >= 0 && variation.coverage <= 1) || !(variation.patchSize >= 0.5)) {
        throw new Error(`Check variation ${variation.id || '(unnamed)'} on ${entry.id}.`);
      }
      ids.add(variation.id);
    }
  }
  return {
    ...palette,
    surfaces: palette.surfaces.map((entry) => ({ ...entry, mapTerrainIds: entry.mapTerrainIds.map((value) => value.trim()).filter(Boolean) })),
  };
}
