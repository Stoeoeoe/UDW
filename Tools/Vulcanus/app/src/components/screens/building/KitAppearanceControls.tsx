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
import { KitBayControls } from './KitBayControls';
import { KitMemberControls } from './KitMemberControls';
import { useEditorStore } from '../../../store/useEditorStore';

type AppearanceGroup = Exclude<keyof KitAppearance, 'adornments' | 'members' | 'bays'>;
const groups: { key: AppearanceGroup; label: string }[] = [
  { key: 'shadows', label: 'Shadows and contact shading' },
  { key: 'sun', label: 'Game-camera sun' },
  { key: 'ambient', label: 'Game-camera ambient light' },
  { key: 'bounce', label: 'Foreground fill' },
  { key: 'grade', label: 'Color and outline' },
  { key: 'roof', label: 'Roof' },
  { key: 'facade', label: 'Façade' },
  { key: 'pieces', label: 'Finish assets' },
  { key: 'pieceTags', label: 'Finish assets by building tag' },
  { key: 'interior', label: 'Interior walls and furniture shadows' },
  { key: 'orbitSun', label: 'Orbit key light' },
  { key: 'orbitAmbient', label: 'Orbit ambient light' },
];

const fieldNames: Record<string, string> = {
  x: 'Direction X', y: 'Direction Y', z: 'Direction Z',
  beamPixels: 'Beam shadow depth (pixels)', sillPixels: 'Sill shadow depth (pixels)',
  sidePixels: 'Side and reveal shadow width (pixels)',
  ridgeMaterial: 'Ridge cap material', gableFill: 'Gable material', frame: 'Frame and wall beam material', lintel: 'Window lintel material',
  cornerPost: 'Corner post material',
  foundation: 'Foundation material', trim: 'Sill material', rake: 'Rake board piece', eave: 'Eave trim piece',
  ridge: 'Ridge cap piece', ridgeProfile: 'Ridge cap profile', saddleProfile: 'Thatch saddle profile',
  rollProfile: 'Thatch roll profile', doorSurround: 'Door surround piece', windowSurround: 'Window surround piece', railing: 'Court railing piece', merlon: 'Merlon piece', roofMaterial: 'Default roof material', wall: 'Exterior wall material',
  rearRake: 'Rear rake boards', kinds: 'Roof kinds',
  shadeVariation: 'Roof shade variation (%)',
  mossAmount: 'Moss amount (0–1)', chipAmount: 'Chipped tile amount (0–1)',
  fineWear: 'Fine surface wear (0–1)',
  wearMaterials: 'Materials with roof wear',
  frieze: 'Frieze material',
  door: 'Door sprite or painted door', smallWindow: 'Small window sprite', window: 'Medium window sprite',
  largeWindow: 'Large window sprite', vent: 'Gable vent sprite', beamEnd: 'Beam end sprite', acroterion: 'Gable apex ornament', glazedWindow: 'Glazed window sprite (replaces the window)',
  ornateDoor: 'Ornate door sprite or painted door (replaces the door)',
  boundOutline: 'Outer bound outline colour', boundColor: 'Outer bound band colour', boundPixels: 'Outer bound width (pixels)',
  propShadowColor: 'Furniture shadow colour', propShadowOpacity: 'Furniture shadow opacity',
  propShadowX: 'Furniture shadow offset X (pixels)', propShadowY: 'Furniture shadow offset Y (pixels)',
  propContactOpacity: 'Furniture contact shadow opacity',
  wainscotHeight: 'Inside wainscot height (tiles)',
  backWallHeight: 'Inside back wall height (tiles)',
  borderColor: 'Wall top border colour',
  borderLineColor: 'Wall top border inner line colour',
  borderOutlineColor: 'Wall top border outline colour',
  wainscot: 'Inside wainscot material',
  stairs: 'Stairs material',
};

// Settings that only apply to gable roofs, or only to flat roofs.
const gableOnly = new Set([
  'overhang', 'rearRake', 'lightFace', 'shadeFace', 'underside',
  'ventTint', 'shadeVariation', 'wearMaterials', 'mossAmount', 'chipAmount', 'fineWear',
  'vent', 'roofMaterial', 'ridgeMaterial', 'gableFill', 'rake', 'eave', 'ridge',
  'ridgeProfile', 'saddleProfile', 'rollProfile',
]);
const flatOnly = new Set(['parapetHeight']);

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
  const tagDefinitions = useEditorStore((state) => state.tagDefinitions);
  const { kinds } = appearance.roof;
  const roofMaterials = availableKitPieces(kit, 'roofMaterial').map(({ id }) => id);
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
                    {group === 'pieceTags' ? (
                      <CompactSelect
                        aria-label={`${labelFor(key)} building tag`}
                        value={value as string}
                        onChange={(event) => change(group, key, event.target.value)}
                      >
                        <option value="">Every building</option>
                        {/* A tag since deleted from the project stays selectable until it is changed. */}
                        {[...new Set([...tagDefinitions.map(({ id }) => id), ...(value ? [value as string] : [])])]
                          .map((tag) => <option key={tag} value={tag}>Only buildings tagged {tag}</option>)}
                      </CompactSelect>
                    ) : group === 'pieces' ? (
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
                              : key === 'largeWindow' ? 'Match medium window' : key === 'trim' ? 'Match foundation'
                                : key === 'cornerPost' ? 'Match frame' : 'None'}
                        </option>
                        {availableKitPieces(kit, key as keyof typeof pieceCatalogs).map(({ id }) => (
                          <option key={id} value={id}>{id}</option>
                        ))}
                      </CompactSelect>
                    ) : Array.isArray(value) ? (
                      <VStack align="start" spacing={1}>
                        {(key === 'wearMaterials' ? roofMaterials : KIT_ROOF_KINDS).map((option) => (
                          <Checkbox
                            key={option}
                            aria-label={option}
                            size="sm"
                            isChecked={(value as string[]).includes(option)}
                            onChange={(event) =>
                              change(group, key, event.target.checked
                                ? [...value, option]
                                : value.filter((entry) => entry !== option))}
                          >
                            {option}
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
            <Box flex={1} textAlign="left">Members</Box>
            <AccordionIcon />
          </AccordionButton>
          <AccordionPanel px={0}>
            <KitMemberControls
              kit={kit}
              appearance={appearance}
              onChange={(members, label) => apply({ ...appearance, members }, label)}
            />
          </AccordionPanel>
        </AccordionItem>
        <AccordionItem>
          <AccordionButton px={0} fontSize="sm">
            <Box flex={1} textAlign="left">Bays and windows</Box>
            <AccordionIcon />
          </AccordionButton>
          <AccordionPanel px={0}>
            <KitBayControls settings={appearance.bays}
              onChange={(bays) => apply({ ...appearance, bays }, 'Bays and windows')} />
          </AccordionPanel>
        </AccordionItem>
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
