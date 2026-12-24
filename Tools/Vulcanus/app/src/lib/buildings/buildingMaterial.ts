import { z } from 'zod';
import { RESOURCE_ID_PATTERN } from '../resourceIds';

const texturePath = z.string().regex(/\.(png|aseprite|ase)$/i);

export const MATERIAL_CATEGORIES = ['wall', 'roof', 'floor', 'structure', 'ornament'] as const;

const pixelSize = z.tuple([z.number().int().positive(), z.number().int().positive()]) as unknown as z.ZodType<
  [number, number]
>;

/**
 * A material of the shared library: a seamless pixel-art texture and how buildings lay it. Kits and buildings refer to
 * it by ID.
 */
export const buildingMaterialSchema = z.strictObject({
  $schema: z.string().optional(),
  formatVersion: z.literal(1),
  id: z.string().regex(RESOURCE_ID_PATTERN),
  name: z.string().trim().min(1),
  category: z.enum(MATERIAL_CATEGORIES),
  /** Project-relative path of the texture, a PNG or an Aseprite file; empty while a new material has none. */
  texture: z.string().regex(/^$|\.(png|aseprite|ase)$/i),
  /**
   * The texture the material shows in a season, in place of `texture`: the same size, laid the same way. Seasons
   * without one show `texture`.
   */
  seasons: z.strictObject({
    spring: texturePath.optional(),
    summer: texturePath.optional(),
    autumn: texturePath.optional(),
    winter: texturePath.optional(),
  }).optional(),
  /** Size of the repeating tile in art pixels, without the border ring. */
  tilePixels: pixelSize,
  /** A ring of drawn border texels round the repeating tile, laid on trim edges as a 9-slice. */
  borderPixels: z.number().int().positive().optional(),
  /** The border ring is painted with the trim's own lines, so the render draws none on or round its trim. */
  inkedBorder: z.boolean().optional(),
  /** For a roof material, the bordered material its ridge caps are built from. */
  ridgeCap: z.string().regex(RESOURCE_ID_PATTERN).optional(),
  roofWear: z.enum(['tile', 'mineral', 'fiber']).optional(),
  /** The continuous seams run vertically in the source image. */
  verticalCourses: z.boolean().optional(),
  /** How a roof's level ridge is closed: a round cap, or thatched over as a broad saddle. Hips keep the cap. */
  ridge: z.enum(['cap', 'saddle']).optional(),
  /** How a roof's verges and eaves are finished: timber boards, or a round roll of the edge material, as on thatch. */
  edges: z.enum(['boards', 'rolled']).optional(),
  /** The courses run down the fall line of every slope, a hip's side slopes too, as straw and reed are laid. */
  fallLine: z.boolean().optional(),
  folderPath: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export type BuildingMaterial = z.infer<typeof buildingMaterialSchema>;

/** What stops a material from being saved; `library` holds the other materials it can name. */
export function materialProblems(material: BuildingMaterial, library: BuildingMaterial[]): string[] {
  const problems: string[] = [];
  if (!material.name.trim()) problems.push('The material needs a name.');
  if (!material.texture) problems.push('The material needs a texture.');
  if (material.ridgeCap) {
    const cap = library.find(({ id }) => id === material.ridgeCap);
    if (!cap) problems.push(`Ridge cap ${material.ridgeCap} is not in the library.`);
    else if (!cap.borderPixels) problems.push(`Ridge cap ${cap.name} needs a border.`);
  }
  return problems;
}

/** Why a texture of `size` pixels does not fit the material, or nothing when it does. */
export function textureSizeProblem({ tilePixels, borderPixels = 0 }: BuildingMaterial, [width, height]: [number, number]) {
  const expected = [tilePixels[0] + 2 * borderPixels, tilePixels[1] + 2 * borderPixels];
  return width === expected[0] && height === expected[1]
    ? undefined
    : `The texture is ${width} × ${height} pixels; its tile and border need ${expected.join(' × ')}.`;
}
