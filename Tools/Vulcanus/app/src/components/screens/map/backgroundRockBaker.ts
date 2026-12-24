import type * as THREE from 'three';
import type { GameLight } from '../../../lib/gameLight';
import { loadRockDetails, rockDetailContent, type RockGround, type RockVegetation } from '../../../lib/rockArt';
import type { BakeAnswer, BakeRequest, PrepareRequest, SceneChange } from '../../../lib/rockBake.worker';
import RockBakeWorker from '../../../lib/rockBake.worker?worker';
import type { BuiltRockPiece } from '../../../lib/rockPieces';
import type { RockSurface } from '../../../lib/rockMesh';
import type { RockType } from '../../../lib/rockTypes';
import { bakedRock, type BakedRock } from './bakeRock';

export interface BakeSource {
  surface: RockSurface | null;
  ground: RockGround | null;
  vegetation: RockVegetation | null;
  pieces: readonly BuiltRockPiece[];
  types: readonly RockType[];
}

/** `RockBaker` in a worker, so a bake holds up neither drawing nor input. */
export class BackgroundRockBaker {
  private worker: Worker | null = null;
  /** What the worker holds, so only what changed is sent. */
  private sent: Partial<BakeSource> = {};
  private readonly sentDetails = new Map<string, string>();
  private readonly waiting = new Map<number, (answer: BakeAnswer) => void>();
  private requests = 0;
  private ready: Promise<void> | null = null;
  private markReady: (() => void) | null = null;

  /** Gets ready to bake ahead of the first bake. */
  prepare(): Promise<void> {
    return this.ready ??= new Promise((resolve) => {
      this.markReady = resolve;
      this.start().postMessage({ prepare: true } satisfies PrepareRequest);
    });
  }

  /** The bake of a mountain by its number, or of a placed rock by its place in `source.pieces`. */
  async bake(part: BakeRequest['part'], source: BakeSource, light: GameLight): Promise<BakedRock> {
    const textures = await loadRockDetails(source.types);
    const worker = this.start();
    const details = await this.newDetails(source.types, textures);
    const request = ++this.requests;
    const answer = await new Promise<BakeAnswer>((resolve) => {
      this.waiting.set(request, resolve);
      worker.postMessage({ request, part, light, details, scene: this.changes(source) } satisfies BakeRequest);
    });
    if (!answer.image) throw new Error(answer.error);
    return bakedRock(answer.image);
  }

  /** Frees the worker and its graphics context; unfinished bakes are dropped. */
  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.sent = {};
    this.sentDetails.clear();
    this.waiting.clear();
  }

  private start() {
    if (this.worker) return this.worker;
    this.worker = new RockBakeWorker();
    this.worker.onmessage = ({ data }: MessageEvent<BakeAnswer | { ready: true }>) => {
      if ('ready' in data) return this.markReady?.();
      this.waiting.get(data.request)?.(data);
      this.waiting.delete(data.request);
    };
    this.worker.onerror = ({ message }) => {
      for (const [request, resolve] of this.waiting) resolve({ request, error: `The rock baker failed: ${message}` });
      this.dispose();
    };
    return this.worker;
  }

  private async newDetails(types: readonly RockType[], textures: THREE.Texture[]) {
    const details: BakeRequest['details'] = [];
    for (const [index, { detail }] of types.entries()) {
      const content = rockDetailContent(textures[index]);
      if (this.sentDetails.get(detail) === content) continue;
      this.sentDetails.set(detail, content);
      details.push([detail, textures[index].image as ImageBitmap]);
    }
    return details;
  }

  private changes({ surface, ground, vegetation, pieces, types }: BakeSource): SceneChange {
    const change: SceneChange = {};
    if (surface !== this.sent.surface) change.surface = surface;
    if (vegetation !== this.sent.vegetation) change.vegetation = vegetation;
    // A new value whenever the ground was painted again, in the same texture.
    if (ground !== this.sent.ground) {
      const image = ground?.texture.image as { data: Uint8Array; width: number; height: number } | undefined;
      change.ground = ground && { pixels: image!.data.slice(), texels: [image!.width, image!.height], width: ground.width, height: ground.height };
    }
    if (pieces !== this.sent.pieces) change.pieces = { pieces: pieces.map(({ piece }) => piece), types: [...types] };
    this.sent = { surface, ground, vegetation, pieces };
    return change;
  }
}
