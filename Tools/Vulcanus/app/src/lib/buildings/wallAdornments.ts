import { noiseField, randomStream } from '../islandGeography';
import { seededRandom } from '../randomUtils';
import type { ArchitectureKit } from './architectureKit';
import { isEntranceMode, type AdornmentRule, type ADORNMENT_SURFACES, type KitAppearance } from './kitAppearance';

type Wall = typeof ADORNMENT_SURFACES[number];
type Box = { left: number; right: number; bottom: number; top: number };
type Sprite = ArchitectureKit['sprites'][number];

interface WallLayout {
  key: string;
  side: Wall;
  bounds: Box;
  openings: Box[];
  /** Each window sill's span along the wall and its underside, where rain running off it streaks the wall. */
  sills?: Omit<Box, 'top'>[];
  entrance?: number;
  adornments: KitAppearance['adornments'];
  sprites: Sprite[];
  reverse: boolean;
}

/**
 * Weathering over one wall run, in art pixels: how many shade steps darker each texel is, from its lower left as seen
 * from outside. `along` gives each column's position along the wall, which picks the wall's texel there.
 */
export interface WallTint {
  left: number;
  bottom: number;
  width: number;
  height: number;
  reverse: boolean;
  shades: Uint8Array;
}

function overlaps(a: Box, b: Box, gap: number) {
  return a.left < b.right + gap && a.right > b.left - gap &&
    a.bottom < b.top + gap && a.top > b.bottom - gap;
}

/** Wall coordinates are compact art pixels, increasing from the plan origin. */
export function layoutWallAdornments({
  key, side, bounds, openings, sills = [], entrance, adornments, sprites, reverse,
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

  const { patchShades, dampShades } = weathering;
  // Patches only where the noise runs highest, a shade darker for each band above that, so they stay occasional.
  const patch = (along: number, up: number) =>
    Math.max(0, Math.min(patchShades, Math.floor((dampness(along + 0.5, up + 0.5) - 0.68) / 0.12) + 1));
  // Damp rising from the plinth, darkest at its foot and lighter in steps, its top rolling gently along the wall.
  const rising = (along: number, up: number) => {
    if (!weathering.dampPixels) return 0;
    const reach = weathering.dampPixels * (0.75 + 0.5 * dampness(along + 0.5, bottom + 0.5));
    return Math.max(0, Math.ceil(dampShades * (1 - (up - bottom) / reach)));
  };
  // Under each sill, a streak as wide as the sill narrows and lightens in steps down the wall.
  const streak = (along: number, up: number) => {
    if (!weathering.streakPixels) return 0;
    let shade = 0;
    for (const sill of sills) {
      const drop = (sill.bottom - up) / weathering.streakPixels;
      if (drop <= 0 || drop > 1) continue;
      const middle = (sill.left + sill.right) / 2;
      // From a pixel inside the sill's ends at the top to a third of that at the foot.
      const reach = ((sill.right - sill.left) / 2 - 1) * (1 - drop * 2 / 3);
      if (Math.abs(along + 0.5 - middle) > reach) continue;
      shade = Math.max(shade, Math.ceil(dampShades * (1 - drop)));
    }
    return shade;
  };
  const shades = new Uint8Array(width * height);
  if (patchShades || dampShades) for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const along = left + (reverse ? width - x - 1 : x);
      const up = bottom + y;
      const texel = { left: along, right: along + 1, bottom: up, top: up + 1 };
      if (openings.some((opening) => overlaps(texel, opening, 0))) continue;
      shades[y * width + x] = Math.max(patch(along, up), rising(along, up), streak(along, up));
    }
  }
  // The darkest weathering under a box, as a share of the darkest the kit allows.
  const darkest = Math.max(patchShades, dampShades, 1);
  const wetness = (box: Box) => {
    let shade = 0;
    for (let y = box.bottom - bottom; y < box.top - bottom; y++) {
      for (let along = box.left; along < box.right; along++) {
        const x = reverse ? right - along - 1 : along - left;
        shade = Math.max(shade, shades[y * width + x]);
      }
    }
    return shade / darkest;
  };

  // Centred over the door, with heights counted up from the top of its reserved doorway. Sprites keep a
  // transparent bottom texel row, which overlaps the frame so that a height of zero rests the detail on it.
  const aboveEntrance = (rule: AdornmentRule, door: Box) => {
    const random = randomStream(0, `${key}/rule/${rule.id}`);
    if (random() >= rule.chance) return;
    const first = Math.floor(random() * rule.sprites.length);
    for (let i = 0; i < rule.sprites.length; i++) {
      const art = sprites.find(({ id }) => id === rule.sprites[(first + i) % rule.sprites.length])!;
      const [w, h] = art.pixels;
      const x = Math.round(entrance! - w / 2);
      for (let y = Math.round(door.top) - 1 + rule.minHeight; y <= Math.round(door.top) - 1 + rule.maxHeight; y++) {
        const box = { left: x, right: x + w, bottom: y, top: y + h };
        if (x < left || x + w > right || y + h > top) break;
        if (occupied.some((area) => area !== door && overlaps(box, area, 1))) continue;
        decorations.push({ art, box });
        occupied.push(box);
        return;
      }
    }
  };

  // Reserve the entrance details first so weathering cannot crowd them out.
  const eligible = rules.filter((rule) => rule.walls.includes(side));
  const ordered = [...eligible.filter(({ mode }) => isEntranceMode(mode)),
    ...eligible.filter(({ mode }) => !isEntranceMode(mode))];
  const door = entrance === undefined
    ? undefined
    : openings.find((area) => area.left <= entrance && entrance <= area.right);
  for (const rule of ordered) {
    if (rule.mode === 'above-entrance') {
      if (door) aboveEntrance(rule, door);
      continue;
    }
    // Entrance details belong only on the wall with the entrance.
    if (rule.mode === 'entrance' && entrance === undefined) continue;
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
        // On the roof the box is the prop's footprint on the deck. It is as deep as the sprite is tall,
        // so in the fixed view a prop never stands in front of the one behind it.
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
              : roll + (rule.mode === 'weathered' ? 3 * wetness(box) : 0);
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

  if (!patchShades && !dampShades) return { decorations, tint: undefined };
  const tint: WallTint = { left, bottom, width, height, reverse, shades };
  return { decorations, tint };
}
