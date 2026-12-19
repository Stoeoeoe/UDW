import { Checkbox, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { availableKitPieces, KIT_ROOF_KINDS, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { Field } from '../../common/Fields';
import { labelFor, type useAppearanceEditing } from './kitAppearanceEditing';
import { ColorField, KitRow, KitSection, PieceSelect, SliderField, ToggleGroup } from './KitFields';

const kindNames = { gable: 'Gable', hip: 'Hip', shed: 'Shed', flat: 'Flat' };

/** Everything about roofs: which kinds the kit builds, their surface, and the pieces along their edges. */
export function KitRoofTab({ kit, appearance, change }: {
  kit: ArchitectureKit;
  appearance: KitAppearance;
  change: ReturnType<typeof useAppearanceEditing>['change'];
}) {
  const { roof, pieces } = appearance;
  const pitched = roof.kinds.some((kind) => kind !== 'flat');
  const flat = roof.kinds.includes('flat');
  const roofMaterials = availableKitPieces(kit, 'roofMaterial');
  const slider = (key: keyof KitAppearance['roof'] & string, min: number, max: number, step: number) => (
    <SliderField label={labelFor(key)} value={roof[key] as number} min={min} max={max} step={step}
      onChange={(value) => change('roof', key, value)} />
  );
  const color = (key: 'lightFace' | 'shadeFace' | 'underside') => (
    <ColorField label={labelFor(key)} value={roof[key]} onChange={(value) => change('roof', key, value)} />
  );
  const piece = (key: keyof KitAppearance['pieces'] & string, empty = 'None') => (
    <PieceSelect label={labelFor(key)} value={pieces[key]} empty={empty}
      options={availableKitPieces(kit, key as Parameters<typeof availableKitPieces>[1])}
      onChange={(value) => change('pieces', key, value)} />
  );
  return (
    <VStack align="stretch" spacing={4}>
      <KitSection title="Shape">
        <ToggleGroup label={labelFor('kinds')} options={KIT_ROOF_KINDS} value={roof.kinds} names={kindNames}
          onChange={(kinds) => change('roof', 'kinds', kinds)} />
        {pitched && slider('overhang', 0, 2, 0.05)}
        {pitched && (
          <Field label={labelFor('rearRake')}>
            <Checkbox aria-label={labelFor('rearRake')} isChecked={roof.rearRake}
              onChange={(event) => change('roof', 'rearRake', event.target.checked)} />
          </Field>
        )}
        {flat && slider('parapetHeight', 0, 2, 0.05)}
      </KitSection>
      {pitched && (
        <KitSection title="Surface">
          <KitRow>
            {piece('roofMaterial', 'Use mesh material')}
            {piece('ridgeMaterial', 'Match roof')}
          </KitRow>
          <KitRow>{color('lightFace')}{color('shadeFace')}{color('underside')}</KitRow>
          {slider('shadeVariation', 0, 20, 1)}
          {slider('mossAmount', 0, 1, 0.05)}
          {slider('chipAmount', 0, 1, 0.05)}
          {slider('fineWear', 0, 1, 0.05)}
          <ToggleGroup label={labelFor('wearMaterials')} options={roofMaterials.map(({ id }) => id)} value={roof.wearMaterials}
            onChange={(wearMaterials) => change('roof', 'wearMaterials', wearMaterials)} />
        </KitSection>
      )}
      {pitched && (
        <KitSection title="Edges and ridge">
          <KitRow>{piece('rake')}{piece('eave')}{piece('ridge')}</KitRow>
          <KitRow>{piece('ridgeProfile')}{piece('saddleProfile')}{piece('rollProfile')}</KitRow>
        </KitSection>
      )}
      {flat && (
        <KitSection title="Parapet">
          <KitRow>{piece('merlon', 'Plain merlons')}{piece('railing', 'Solid parapet')}</KitRow>
        </KitSection>
      )}
    </VStack>
  );
}
