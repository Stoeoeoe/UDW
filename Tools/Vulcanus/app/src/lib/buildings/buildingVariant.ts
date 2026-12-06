import type { Building } from '../../types/building';
import { seededRandom } from '../randomUtils';
import { architecturePlanProblems, type ArchitectureKit } from './architectureKit';
import { addOpening, openingRefusal } from './edit';
import { floorPlan, withFloor, type FloorPlan } from './plan';
import { validateBuildingPlan } from './validate';

/** Adds a seeded front window while keeping the archetype's rooms, entry and lot. */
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

  const plan = floorPlan(archetype, 0);
  const front = plan.depth - 1;
  const candidates: FloorPlan[] = [];
  for (let column = 1; column < plan.width - 1; column++) {
    if (openingRefusal(plan, 'window', column, front, true)) continue;
    for (const size of ['small', 'medium', 'large'] as const) {
      const candidate = addOpening(plan, 'window', column, front, size);
      if (!architecturePlanProblems(withFloor(archetype, 0, candidate), kit).length)
        candidates.push(candidate);
    }
  }
  if (!candidates.length) throw new Error('This archetype has no room for another front window.');

  const selected = candidates[Math.floor(seededRandom(0, 0, seed) * candidates.length)];
  // An authored interior map has a single return entrance. A new house needs its own link.
  const { interiorMapId: _interior, ...template } = withFloor(archetype, 0, selected);
  return { ...structuredClone(template), ...identity };
}
