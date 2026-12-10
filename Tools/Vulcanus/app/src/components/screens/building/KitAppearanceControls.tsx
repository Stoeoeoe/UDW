import { useState } from 'react';
import {
  Accordion, AccordionButton, AccordionIcon, AccordionItem, AccordionPanel, Box, Checkbox, Text, VStack,
} from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import {
  appearanceSchema, availableKitPieces, KIT_ROOF_KINDS, pieceCatalogs, type KitAppearance,
} from '../../../lib/buildings/kitAppearance';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { KitAdornmentControls } from './KitAdornmentControls';

type AppearanceGroup = Exclude<keyof KitAppearance, 'adornments'>;
const groups: { key: AppearanceGroup; label: string }[] = [
  { key: 'shadows', label: 'Shadows and contact shading' },
  { key: 'sun', label: 'Game-camera sun' },
  { key: 'ambient', label: 'Game-camera ambient light' },
  { key: 'bounce', label: 'Foreground fill' },
  { key: 'grade', label: 'Color and outline' },
  { key: 'roof', label: 'Roof' },
  { key: 'facade', label: 'Façade and entrance' },
  { key: 'pieces', label: 'Finish assets' },
  { key: 'interior', label: 'Interior walls and furniture shadows' },
  { key: 'orbitSun', label: 'Orbit key light' },
  { key: 'orbitAmbient', label: 'Orbit ambient light' },
];

const fieldNames: Record<string, string> = {
  x: 'Direction X', y: 'Direction Y', z: 'Direction Z',
  beamPixels: 'Beam shadow depth (pixels)', sillPixels: 'Sill shadow depth (pixels)',
  postPixels: 'Corner post width (pixels)',
  sidePixels: 'Side and reveal shadow width (pixels)',
  jambWidthPixels: 'Door surround width (pixels)', jambDepthPixels: 'Door surround projection (pixels)',
  sillDepthPixels: 'Sill projection (pixels)', plinthDepthPixels: 'Plinth projection (pixels)',
  ridgeMaterial: 'Ridge cap material', gableFill: 'Gable material', frame: 'Frame and wall beam material',
  foundation: 'Foundation material', trim: 'Sill and door surround material', rake: 'Rake board piece', eave: 'Eave trim piece',
  ridge: 'Ridge cap piece', roofMaterial: 'Default roof material', wall: 'Exterior wall material',
  rearRake: 'Rear rake boards', kinds: 'Roof kinds', copingPixels: 'Coping height (pixels)',
  shadeVariation: 'Roof shade variation (%)',
  mossAmount: 'Moss amount (0–1)', chipAmount: 'Chipped tile amount (0–1)',
  fineWear: 'Pits and scuffs (0–1)',
  merlonPixels: 'Merlon width (pixels)', merlonGapPixels: 'Merlon gap (pixels)',
  merlonHeightPixels: 'Merlon height (pixels)', friezePixels: 'Frieze height (pixels)',
  frieze: 'Frieze material',
  door: 'Door sprite', smallWindow: 'Small window sprite', window: 'Medium window sprite',
  largeWindow: 'Large window sprite', vent: 'Gable vent sprite',
  boundOutline: 'Outer bound outline colour', boundColor: 'Outer bound band colour', boundPixels: 'Outer bound width (pixels)',
  propShadowColor: 'Furniture shadow colour', propShadowOpacity: 'Furniture shadow opacity',
  propShadowX: 'Furniture shadow offset X (pixels)', propShadowY: 'Furniture shadow offset Y (pixels)',
  propContactOpacity: 'Furniture contact shadow opacity',
  skirtingPixels: 'Inside skirting height (pixels)',
  wallBeamPixels: 'Inside wall beam height (pixels)',
  wallPostPixels: 'Inside post width (pixels)',
  wainscotHeight: 'Inside wainscot height (tiles)',
  railPixels: 'Inside wainscot rail height (pixels)',
  backWallHeight: 'Inside back wall height (tiles)',
  borderColor: 'Wall top border colour',
  borderLineColor: 'Wall top border inner line colour',
  borderOutlineColor: 'Wall top border outline colour',
  wainscot: 'Inside wainscot material',
  stairs: 'Stairs material',
};

// Settings that only apply to gable roofs, or only to flat roofs.
const gableOnly = new Set([
  'overhang', 'frontRidgeSize', 'sideRidgeSize', 'rakePixels', 'rakeDepth',
  'rakeProjection', 'rearRake', 'eavePixels', 'lightFace', 'shadeFace', 'underside',
  'ventTint', 'shadeVariation', 'mossAmount', 'chipAmount', 'fineWear',
  'vent', 'roofMaterial', 'ridgeMaterial', 'gableFill', 'rake', 'eave', 'ridge',
]);
const flatOnly = new Set([
  'parapetHeight', 'copingPixels', 'merlonPixels', 'merlonGapPixels', 'merlonHeightPixels',
]);

function labelFor(key: string) {
  const text = key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return fieldNames[key] ?? text.charAt(0).toUpperCase() + text.slice(1);
}

export function KitAppearanceControls({ kit, appearance, onChange }: {
  kit: ArchitectureKit;
  appearance: KitAppearance;
  onChange: (appearance: KitAppearance) => void;
}) {
  const [error, setError] = useState('');
  const { kinds } = appearance.roof;
  const shown = (key: string) =>
    !(gableOnly.has(key) && kinds.every((kind) => kind === 'flat')) &&
    !(flatOnly.has(key) && !kinds.includes('flat'));
  const apply = (draft: KitAppearance, label: string) => {
    const result = appearanceSchema.safeParse(draft);
    setError(result.success ? '' : `${label}. ${result.error.issues[0].message}`);
    if (result.success) onChange(result.data);
    return result.success;
  };
  const change = (group: AppearanceGroup, key: string, value: string | number | boolean | string[]) =>
    apply({ ...appearance, [group]: { ...appearance[group], [key]: value } }, labelFor(key));
  return (
    <>
      {error && <Text role="alert" color="editorDangerText" fontSize="xs">{error}</Text>}
      <Accordion allowMultiple defaultIndex={[0]}>
        {groups.map(({ key: group, label }) => (
          <AccordionItem key={group}>
            <AccordionButton px={0} fontSize="sm">
              <Box textAlign="left" flex={1}>{label}</Box>
              <AccordionIcon />
            </AccordionButton>
            <AccordionPanel px={0}>
              <VStack align="stretch" spacing={2}>
                {Object.entries(appearance[group]).filter(([key]) => shown(key)).map(([key, value]) => (
                  <Field label={labelFor(key)} key={key}>
                    {group === 'pieces' ? (
                      <CompactSelect
                        aria-label={labelFor(key)}
                        value={value as string}
                        onChange={(event) => change(group, key, event.target.value)}
                      >
                        <option value="">
                          {key === 'ridgeMaterial'
                            ? 'Match roof'
                            : key === 'roofMaterial' || key === 'wall' || key === 'stairs'
                              ? 'Use mesh material'
                              : key === 'largeWindow' ? 'Match medium window' : key === 'trim' ? 'Match foundation' : 'None'}
                        </option>
                        {availableKitPieces(kit, key as keyof typeof pieceCatalogs).map(({ id }) => (
                          <option key={id} value={id}>{id}</option>
                        ))}
                      </CompactSelect>
                    ) : Array.isArray(value) ? (
                      <VStack align="start" spacing={1}>
                        {KIT_ROOF_KINDS.map((kind) => (
                          <Checkbox
                            key={kind}
                            aria-label={kind}
                            size="sm"
                            isChecked={(value as string[]).includes(kind)}
                            onChange={(event) =>
                              change(group, key, event.target.checked
                                ? [...value, kind]
                                : value.filter((entry) => entry !== kind))}
                          >
                            {kind}
                          </Checkbox>
                        ))}
                      </VStack>
                    ) : typeof value === 'boolean' ? (
                      <Checkbox
                        aria-label={labelFor(key)}
                        isChecked={value}
                        onChange={(event) => change(group, key, event.target.checked)}
                      />
                    ) : typeof value === 'number' ? (
                      <CompactInput
                        key={value}
                        aria-label={labelFor(key)}
                        type="number"
                        step={key.endsWith('Pixels') ? 1 : 0.05}
                        defaultValue={value}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        onBlur={(event) => {
                          const number = event.currentTarget.valueAsNumber;
                          if (number !== value && !change(group, key, number))
                            event.currentTarget.value = String(value);
                        }}
                      />
                    ) : (
                      <CompactInput
                        aria-label={labelFor(key)}
                        type="color"
                        value={value}
                        onChange={(event) => change(group, key, event.target.value)}
                      />
                    )}
                  </Field>
                ))}
              </VStack>
            </AccordionPanel>
          </AccordionItem>
        ))}
        <AccordionItem>
          <AccordionButton px={0} fontSize="sm">
            <Box flex={1} textAlign="left">Adornments and weathering</Box>
            <AccordionIcon />
          </AccordionButton>
          <AccordionPanel px={0}>
            <KitAdornmentControls
              kit={kit}
              settings={appearance.adornments}
              onChange={(adornments) => apply({ ...appearance, adornments }, 'Adornments and weathering')}
            />
          </AccordionPanel>
        </AccordionItem>
      </Accordion>
    </>
  );
}
