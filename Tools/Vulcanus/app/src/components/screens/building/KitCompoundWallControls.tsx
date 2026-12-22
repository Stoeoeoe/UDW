import { Button, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { availableKitPieces, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { freeId } from '../../../lib/buildings/kitParts';
import { useEditorStore } from '../../../store/useEditorStore';
import { CompactInput, Field } from '../../common/Fields';
import { PieceSelect, SliderField } from './KitFields';

type Settings = KitAppearance['compoundWall'];

/** The look of the free-standing walls buildings draw round their yards. */
export function KitCompoundWallControls({ kit, settings, onChange, fence = false }: {
  kit: ArchitectureKit;
  settings: Settings;
  onChange: (settings: Settings, label: string) => boolean;
  fence?: boolean;
}) {
  const walls = availableKitPieces(kit, 'wall');
  const set = <Key extends keyof Settings>(key: Key, label: string) => (value: Settings[Key]) =>
    onChange({ ...settings, [key]: value }, label);
  return (
    <>
      <PieceSelect label={fence ? 'Rail and post material' : 'Wall material'} value={settings.material} options={walls}
        empty="The exterior wall material" onChange={set('material', fence ? 'Rail and post material' : 'Wall material')} />
      <PieceSelect label="Coping material" value={settings.coping} options={walls} empty="None"
        onChange={set('coping', 'Coping material')} />
      <SliderField label="Height (tiles)" value={settings.height} min={0.25} max={6} step={0.25}
        onChange={set('height', 'Height')} />
      <SliderField label="Thickness (pixels)" value={settings.thickness} min={1} max={16} step={1}
        onChange={set('thickness', 'Thickness')} />
      <SliderField label="Pillar every (tiles, 0 for none between)" value={settings.pillarEvery} min={0} max={16} step={1}
        onChange={set('pillarEvery', 'Pillar spacing')} />
    </>
  );
}

type Fence = KitAppearance['fences'][number];

export function KitFenceControls({ kitId, kit, fences, onChange }: {
  kitId: string; kit: ArchitectureKit; fences: Fence[];
  onChange: (fences: Fence[], label: string) => boolean;
}) {
  const buildings = useEditorStore((state) => state.buildings);
  const savedBuildings = useEditorStore((state) => state.savedBuildings);
  const users = [...buildings, ...Object.values(savedBuildings)].filter((building) => building.kit === kitId);
  const add = () => {
    const id = freeId('fence', fences.map((fence) => fence.id));
    onChange([...fences, { id, name: 'New fence', material: '', coping: '', height: 1, thickness: 3,
      pillarEvery: 2, railCount: 2 }], 'Add fence style');
  };
  return <>
    {fences.map((fence) => {
      const names = [...new Set(users.filter((building) => building.massing?.walls?.some(({ fence: id }) => id === fence.id))
        .map(({ name }) => name))];
      const change = (updates: Partial<Fence>, label: string) => onChange(
        fences.map((current) => current.id === fence.id ? { ...current, ...updates } : current), label,
      );
      return <VStack key={fence.id} role="group" aria-label={fence.name} align="stretch" spacing={2}
        borderWidth="1px" borderColor="editorShellBorder" borderRadius="sm" p={3}>
        <Field label="Fence name">
          <CompactInput aria-label="Fence name" key={fence.name} defaultValue={fence.name}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={({ currentTarget }) => {
              const name = currentTarget.value.trim();
              if (name !== fence.name && !change({ name }, 'Fence name')) currentTarget.value = fence.name;
            }} />
        </Field>
        <SliderField label="Rails" value={fence.railCount} min={1} max={4} step={1}
          onChange={(railCount) => change({ railCount }, 'Fence rails')} />
        <KitCompoundWallControls kit={kit} settings={fence} fence onChange={change} />
        <Button size="xs" variant="ghost" alignSelf="start" isDisabled={names.length > 0}
          title={names.length ? `Used by ${names.join(', ')}` : undefined}
          onClick={() => onChange(fences.filter(({ id }) => id !== fence.id), 'Remove fence style')}>Remove fence style</Button>
      </VStack>;
    })}
    <Button size="xs" alignSelf="start" onClick={add}>Add fence style</Button>
  </>;
}
