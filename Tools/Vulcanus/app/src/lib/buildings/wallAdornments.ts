import { noiseField, randomStream } from '../islandGeography';
import { seededRandom } from '../randomUtils';
import type { ArchitectureKit } from './architectureKit';
import type { ADORNMENT_WALLS, KitAppearance } from './kitAppearance';

type Wall = typeof ADORNMENT_WALLS[number];
type Box = { left: number; right: number; bottom: number; top: number };
type Sprite = ArchitectureKit['sprites'][number];

interface WallLayout {
  key: string;
  side: Wall;
  bounds: Box;
  openings: Box[];
  entrance?: number;
  adornments: KitAppearance['adornments'];
  sprites: Sprite[];
  reverse: boolean;
}

export interface WallTint {
  width: number;
  height: number;
  alpha: Uint8Array;
}

function overlaps(a: Box, b: Box, gap: number) {
  return a.left < b.right + gap && a.right > b.left - gap &&
    a.bottom < b.top + gap && a.top > b.bottom - gap;
}

/** Wall coordinates are compact art pixels, increasing from the plan origin. */
export function layoutWallAdornments({
  key, side, bounds, openings, entrance, adornments, sprites, reverse,
}: WallLayout) {
  const { rules, weathering } = adornments;
  const decorations: { art: Sprite; box: Box }[] = [];
  const left = Math.ceil(bounds.left);
  const bottom = Math.ceil(bounds.bottom);
  const right = Math.floor(bounds.right);
  const top = Math.floor(bounds.top);
  if (left >= right || bottom >= top) return { decorations, tint: undefined };

  const width = right - left;
  const height = top - bottom;
  const noise = noiseField(width, height, weathering.scalePixels, randomStream(0, `${key}/weather`));
  const dampness = (x: number, y: number) => noise({ x: x - left, y: y - bottom });
  const occupied = [...openings];

  // Reserve the entrance details first so weathering cannot crowd them out.
  const eligible = rules.filter((rule) => rule.walls.includes(side));
  const ordered = [...eligible.filter(({ mode }) => mode === 'entrance'),
    ...eligible.filter(({ mode }) => mode !== 'entrance')];
  for (const rule of ordered) {
    const near = rule.mode === 'entrance' ? entrance : undefined;
    const choices = rule.sprites.map((id) => sprites.find((art) => art.id === id)!);
    const random = randomStream(0, `${key}/rule/${rule.id}`);
    for (let index = 0; index < rule.count; index++) {
      const chance = random();
      const first = Math.floor(random() * choices.length);
      const placementSeed = Math.floor(random() * 65536);
      if (chance >= rule.chance) continue;
      for (let i = 0; i < choices.length; i++) {
        const art = choices[(first + i) % choices.length];
        const [w, h] = art.pixels;
        let best: Box | undefined;
        let bestScore = -Infinity;
        const lastY = Math.min(bottom + rule.maxHeight, top - h);
        for (let y = bottom + rule.minHeight; y <= lastY; y++) {
          for (let x = left; x + w <= right; x++) {
            const box = { left: x, right: x + w, bottom: y, top: y + h };
            if (occupied.some((area) => overlaps(box, area, 1))) continue;
            const roll = seededRandom(x, y, placementSeed);
            const centerX = x + w / 2;
            const score = near !== undefined
              ? -Math.abs(centerX - near) + roll / 4
              : roll + (rule.mode === 'weathered' ? 3 * dampness(centerX, y + h / 2) : 0);
            if (score <= bestScore) continue;
            bestScore = score;
            best = box;
          }
        }
        if (!best) continue;
        decorations.push({ art, box: best });
        occupied.push(best);
        break;
      }
    }
  }

  if (!weathering.strength) return { decorations, tint: undefined };
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const along = left + (reverse ? width - x - 1 : x);
      const up = bottom + y;
      const texel = { left: along, right: along + 1, bottom: up, top: up + 1 };
      if (openings.some((opening) => overlaps(texel, opening, 0))) continue;
      // A few stepped tones keep the larger damp patches readable at native resolution.
      const shade = Math.max(0, Math.floor(8 * (dampness(along + 0.5, up + 0.5) - 0.4)));
      alpha[y * width + x] = shade * 51;
    }
  }
  return { decorations, tint: { left, bottom, width, height, alpha } };
}
