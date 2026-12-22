import { useMemo } from 'react';
import { useEditorStore } from '../../../store/useEditorStore';
import type { KitChoice } from './KitValuePicker';

function countTags(sources: Iterable<readonly string[] | undefined>) {
  const counts = new Map<string, number>();
  for (const tags of sources) {
    for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function useBuildingTagChoices(): KitChoice[] {
  const buildings = useEditorStore((state) => state.buildings);
  const definitions = useEditorStore((state) => state.tagDefinitions);
  return useMemo(() => {
    const counts = countTags(buildings.map(({ tags }) => tags));
    const descriptions = new Map(definitions.map(({ id, description }) => [id, description]));
    return [...new Set([...counts.keys(), ...descriptions.keys()])].sort().map((value) => ({
      value, detail: [countLabel(counts.get(value) ?? 0, 'building'), descriptions.get(value)].filter(Boolean).join(' · '),
    }));
  }, [buildings, definitions]);
}

export function useFurnishingTagChoices(kitId: string) {
  const objects = useEditorStore((state) => state.objects);
  const buildings = useEditorStore((state) => state.buildings);
  const definitions = useEditorStore((state) => state.tagDefinitions);
  return useMemo(() => {
    const kitBuildings = buildings.filter(({ kit }) => kit === kitId);
    const floors = kitBuildings.flatMap(({ floors }) => floors);
    const buildingCounts = countTags(kitBuildings.map(({ tags }) => tags));
    const roomCounts = countTags(floors.flatMap(({ rooms }) => rooms.map(({ tags }) => tags)));
    const areaCounts = countTags(floors.flatMap(({ areas }) => areas?.map(({ tags }) => tags) ?? []));
    const descriptions = new Map(definitions.map(({ id, description }) => [id, description]));
    const contextTags: KitChoice[] = [...new Set([
      ...buildingCounts.keys(), ...roomCounts.keys(), ...areaCounts.keys(), ...descriptions.keys(),
    ])].sort().map((value) => {
      const uses = [[buildingCounts, 'building'], [roomCounts, 'room'], [areaCounts, 'area']] as const;
      const detail = uses.flatMap(([counts, noun]) => counts.has(value) ? [countLabel(counts.get(value)!, noun)] : []);
      if (!detail.length) detail.push('defined in project');
      const description = descriptions.get(value);
      if (description) detail.push(description);
      return { value, detail: detail.join(' · ') };
    });
    const objectTags: KitChoice[] = [...countTags(objects.map(({ tags }) => tags)).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, count]) => ({ value, detail: countLabel(count, 'object') }));
    return { contextTags, objectTags };
  }, [objects, buildings, definitions, kitId]);
}
