import type { Building } from '../../types/building';
import { seededRandom } from '../randomUtils';
import type { ArchitectureKit } from './architectureKit';
import { validateBuildingPlan } from './validate';

/** Varies the widths of the archetype's blocks within their width ranges, keeping its rooms and entry. */
export function generateBuildingVariant(
  archetype: Building,
  kit: ArchitectureKit,
  seed: number,
  identity: Pick<Building, 'id' | 'name' | 'folderPath'>,
): Building {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Enter a seed between 0 and 4294967295.');
  const issues = validateBuildingPlan(archetype, kit);
  if (issues.length) throw new Error(issues.join(' '));

  const massing = archetype.massing!;
  if (!massing.blocks.some(({ widthRange }) => widthRange && widthRange[1] > widthRange[0]))
    throw new Error('Set a width range on a block to generate a different shape.');
  // An authored interior map has a single return entrance. A new house needs its own link.
  const template = { ...archetype };
  delete template.interiorMapId;
  for (let attempt = 0; attempt < 16; attempt++) {
    const blocks = massing.blocks.map((block, index) => {
      if (!block.widthRange) return block;
      const [min, max] = block.widthRange;
      return { ...block, width: min + Math.floor(seededRandom(index, attempt, seed) * (max - min + 1)) };
    });
    if (blocks.every(({ width }, index) => width === massing.blocks[index].width)) continue;
    const candidate = { ...template, massing: { ...massing, blocks }, ...identity };
    if (!validateBuildingPlan(candidate, kit).length) return structuredClone(candidate);
  }
  throw new Error('No different exterior within the width ranges kept the plan and its openings valid.');
}
