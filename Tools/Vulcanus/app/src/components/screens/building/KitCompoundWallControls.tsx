import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { availableKitPieces, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { PieceSelect, SliderField } from './KitFields';

type Settings = KitAppearance['compoundWall'];

/** The look of the free-standing walls buildings draw round their yards. */
export function KitCompoundWallControls({ kit, settings, onChange }: {
  kit: ArchitectureKit;
  settings: Settings;
  onChange: (settings: Settings, label: string) => boolean;
}) {
  const walls = availableKitPieces(kit, 'wall');
  const set = <Key extends keyof Settings>(key: Key, label: string) => (value: Settings[Key]) =>
    onChange({ ...settings, [key]: value }, label);
  return (
    <>
      <PieceSelect label="Wall material" value={settings.material} options={walls} empty="The exterior wall material"
        onChange={set('material', 'Wall material')} />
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
