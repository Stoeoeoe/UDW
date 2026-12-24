import * as THREE from 'three';
import type { GameLight } from './gameLight';
import { buildRockGeometry, type RockVegetation } from './rockArt';
import { RockBaker, type RockImage, type RockScene } from './rockDraw';
import type { RockSurface } from './rockMesh';
import { buildRockPieces, type BuiltRockPiece } from './rockPieces';
import type { RockType } from './rockTypes';
import type { RockPiece } from '../types/schema';

/** What rock is baked from; a part left out is as in the request before. */
export interface SceneChange {
  surface?: RockSurface | null;
  ground?: { pixels: Uint8Array; texels: [number, number]; width: number; height: number } | null;
  vegetation?: RockVegetation | null;
  pieces?: { pieces: RockPiece[]; types: RockType[] };
}

/** Gets the baker ready ahead of the first bake, which otherwise waits for the shaders. */
export interface PrepareRequest {
  prepare: true;
}

export interface BakeRequest {
  request: number;
  scene: SceneChange;
  /** The detail sprites not sent before, by path (`RockType.detail`). */
  details: [string, ImageBitmap][];
  /** A mountain by its number, or a rock placed on its own by its place in the pieces. */
  part: { mountain: number } | { piece: number };
  light: GameLight;
}

/** The answer to a request: the bake, or why there is none. */
export interface BakeAnswer {
  request: number;
  image?: RockImage;
  error?: string;
}

const details = new Map<string, THREE.Texture>();
const baker = new RockBaker(async (types) => types.map(({ detail }) => details.get(detail)!));
const scene: RockScene = { rock: null, ground: null, vegetation: null, pieces: [] as BuiltRockPiece[] };

/** A detail sprite's texture, set up as `loadRockDetails` sets it up. */
function detailTexture(bitmap: ImageBitmap) {
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** The painted ground's texture, set up as `MapGroundTexture` sets it up. */
function groundTexture({ pixels, texels }: NonNullable<SceneChange['ground']>) {
  const texture = new THREE.DataTexture(pixels, ...texels, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function take({ surface, ground, vegetation, pieces }: SceneChange) {
  if (surface !== undefined) scene.rock = surface;
  if (vegetation !== undefined) scene.vegetation = vegetation;
  if (ground !== undefined) {
    scene.ground?.texture.dispose();
    scene.ground = ground && { texture: groundTexture(ground), width: ground.width, height: ground.height };
  }
  if (pieces) {
    for (const { geometry } of scene.pieces) geometry.dispose();
    scene.pieces = buildRockPieces(pieces.pieces, pieces.types);
  }
}

/** Requests are drawn one at a time, as a later one may replace what an earlier one is drawn from. */
let last = Promise.resolve();

self.onmessage = ({ data }: MessageEvent<BakeRequest | PrepareRequest>) => {
  if ('prepare' in data) {
    void baker.prepare().then(() => self.postMessage({ ready: true }));
    return;
  }
  last = last.then(async () => {
    const { request, part, light } = data;
    try {
      for (const [path, bitmap] of data.details) {
        details.get(path)?.dispose();
        details.set(path, detailTexture(bitmap));
      }
      take(data.scene);
      const piece = 'piece' in part ? scene.pieces[part.piece] : undefined;
      const geometry = piece ? piece.geometry : buildRockGeometry(scene.rock!, (part as { mountain: number }).mountain);
      const image = await baker.bake({ geometry, mountain: 'mountain' in part ? part.mountain : undefined, piece }, scene, light);
      if (!piece) geometry.dispose();
      const transfer = [image.positions.buffer, image.uvs.buffer, image.pixels.buffer] as ArrayBuffer[];
      self.postMessage({ request, image } satisfies BakeAnswer, { transfer });
    } catch (error) {
      self.postMessage({ request, error: error instanceof Error ? error.message : String(error) } satisfies BakeAnswer);
    }
  });
};
