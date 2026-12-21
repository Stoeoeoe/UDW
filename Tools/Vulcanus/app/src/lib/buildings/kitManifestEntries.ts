import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9_]+$/, 'Use lowercase letters, digits and underscores.');
const point = z.tuple([z.number(), z.number()]) as unknown as z.ZodType<[number, number]>;
const asset = z.object({
  id,
  category: z.string().trim().min(1),
  file: z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_.-]+$/),
});

export const detailSpriteSchema = asset.extend({
  pixels: point,
  anchorPixels: point,
  sizeTiles: point,
  placement: z.enum(['wall', 'billboard']),
  filter: z.literal('nearest'),
});

export const roofProfileSchema = z.object({ id: z.string().min(1), points: z.array(point).min(2) });
export const authoredRoofProfileSchema = roofProfileSchema.refine(({ points }) =>
  points.some(([across]) => across !== points[0][0]), 'The profile must have width across.')
  .refine(({ points }) => points.every(([x, y], index) =>
    index === 0 || x !== points[index - 1][0] || y !== points[index - 1][1]), 'Adjacent profile points must differ.');
export type DetailSprite = z.infer<typeof detailSpriteSchema>;
export type RoofProfile = z.infer<typeof roofProfileSchema>;
