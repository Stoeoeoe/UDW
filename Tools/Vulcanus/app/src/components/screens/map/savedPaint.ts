import * as THREE from 'three';
import type { GroundPalette } from '../../../lib/groundPaint';
import type { MapGroundTexture, SavedGround } from '../../../lib/mapGroundTexture';
import { digest, paintKey, readPaint, writePaint, type Content } from '../../../lib/paintCache';
import { loadRockDetails, rockDetailContent } from '../../../lib/rockArt';
import type { RockType } from '../../../lib/rockTypes';
import type { Map as GameMap } from '../../../types/schema';
import { bakedTexture, type BakedRock } from './bakeRock';

const paletteContents = new WeakMap<GroundPalette, Promise<string>>();

/** The palette with its art, as one short text. */
function paletteContent(palette: GroundPalette): Promise<string> {
  let content = paletteContents.get(palette);
  if (!content) {
    const art: Uint8Array[] = [];
    const settings = JSON.stringify(palette, (_, value) => value instanceof Uint8Array ? art.push(value) : value);
    paletteContents.set(palette, content = digest([settings, ...art]));
  }
  return content;
}

const groundKey = async (content: Content, palette: GroundPalette) => paintKey(['ground', await paletteContent(palette), ...content]);

/** Takes over the ground saved for a map painted like this one, if there is one; `update` then paints what differs. */
export async function takeSavedGround(ground: MapGroundTexture, map: GameMap, palette: GroundPalette, tileSize: number, wanted: () => boolean) {
  const look = ground.look(map, palette, tileSize);
  const saved = await readPaint<SavedGround>(await groundKey(look.content, palette));
  if (saved && wanted()) ground.restore(look, saved);
}

/** The key each map's ground was last saved under since the editor started. */
const savedGrounds = new Map<string, string>();

/**
 * Saves the ground as it was last painted, unless it is saved already or a stroke is being sketched on it. It takes the
 * place of what was saved for the map before in this session, so editing one map does not push the others out.
 */
export async function saveGround(ground: MapGroundTexture, mapId: string) {
  const taken = ground.toSave();
  if (!taken) return;
  const { content, palette, saved } = taken;
  const arrays = [saved.pixels, ...Object.values(saved.shore ?? {}), ...Object.values(saved.coast ?? {})];
  const key = await groundKey(content, palette);
  await writePaint(key, saved, arrays.reduce((sum, { byteLength }) => sum + byteLength, 0), savedGrounds.get(mapId));
  savedGrounds.set(mapId, key);
}

interface SavedRock {
  positions: Float32Array;
  uvs: Float32Array;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
}

/** The disk key of a rock's bake, from its key in the game view and its types' detail sprites. */
async function rockKey(key: string, types: readonly RockType[]) {
  return paintKey(['rock', key, ...(await loadRockDetails(types)).map(rockDetailContent)]);
}

export async function readSavedRock(key: string, types: readonly RockType[]): Promise<BakedRock | null> {
  const saved = await readPaint<SavedRock>(await rockKey(key, types));
  if (!saved) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(saved.positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(saved.uvs, 2));
  return { geometry, texture: bakedTexture(saved.pixels, saved.width, saved.height) };
}

export async function saveRock(key: string, types: readonly RockType[], { geometry, texture }: BakedRock) {
  const { data, width, height } = texture.image as { data: Uint8ClampedArray; width: number; height: number };
  const saved: SavedRock = {
    positions: geometry.getAttribute('position').array as Float32Array,
    uvs: geometry.getAttribute('uv').array as Float32Array,
    pixels: data, width, height,
  };
  await writePaint(await rockKey(key, types), saved, saved.positions.byteLength + saved.uvs.byteLength + data.byteLength);
}
