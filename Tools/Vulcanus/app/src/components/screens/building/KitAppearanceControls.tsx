import { useState } from 'react';
import {
  Accordion, AccordionButton, AccordionIcon, AccordionItem, AccordionPanel, Box, Checkbox, Text, VStack,
} from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import {
  appearanceSchema, availableKitPieces, pieceCatalogs, type KitAppearance,
} from '../../../lib/buildings/kitAppearance';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';

const groups: { key: keyof KitAppearance; label: string }[] = [
  { key: 'shadows', label: 'Shadows and contact shading' },
  { key: 'sun', label: 'Game-camera sun' },
  { key: 'ambient', label: 'Game-camera ambient light' },
  { key: 'bounce', label: 'Foreground fill' },
  { key: 'grade', label: 'Color and outline' },
  { key: 'roof', label: 'Roof and rake boards' },
  { key: 'facade', label: 'Façade and entrance' },
  { key: 'pieces', label: 'Finish assets' },
  { key: 'orbitSun', label: 'Orbit key light' },
  { key: 'orbitAmbient', label: 'Orbit ambient light' },
];

const fieldNames: Record<string, string> = {
  x: 'Direction X', y: 'Direction Y', z: 'Direction Z', gablePixels: 'Gable shadow depth (pixels)',
  beamPixels: 'Beam shadow depth (pixels)', sillPixels: 'Sill shadow depth (pixels)',
  sidePixels: 'Side and reveal shadow width (pixels)',
  jambWidthPixels: 'Door surround width (pixels)', jambDepthPixels: 'Door surround projection (pixels)',
  sillDepthPixels: 'Sill projection (pixels)', plinthDepthPixels: 'Plinth projection (pixels)',
  ridgePixels: 'Ridge contact shadow width (pixels)', ridgeColor: 'Ridge contact shadow tint',
  ridgeOpacity: 'Ridge contact shadow opacity', ridgeMaterial: 'Ridge cap material',
  gableColor: 'Gable shadow tint', gableFill: 'Gable material', frame: 'Timber frame material',
  foundation: 'Foundation material', trim: 'Sill and door surround material', rake: 'Rake board piece', eave: 'Eave trim piece',
  ridge: 'Ridge cap piece', roofMaterial: 'Default roof material', wall: 'Exterior wall material',
  roofEdgeMaterial: 'Roof edge material',
  rearRake: 'Rear rake boards',
  door: 'Door sprite', smallWindow: 'Small window sprite', window: 'Medium window sprite',
  largeWindow: 'Large window sprite', vent: 'Gable vent sprite',
};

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
  const change = (group: keyof KitAppearance, key: string, value: string | number | boolean) => {
    const result = appearanceSchema.safeParse({
      ...appearance,
      [group]: { ...appearance[group], [key]: value },
    });
    setError(result.success ? '' : `${labelFor(key)}. ${result.error.issues[0].message}`);
    if (result.success) onChange(result.data);
    return result.success;
  };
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
                {Object.entries(appearance[group]).map(([key, value]) => (
                  <Field label={labelFor(key)} key={key}>
                    {group === 'pieces' ? (
                      <CompactSelect
                        aria-label={labelFor(key)}
                        value={value}
                        onChange={(event) => change(group, key, event.target.value)}
                      >
                        <option value="">
                          {key === 'ridgeMaterial' || key === 'roofEdgeMaterial'
                            ? 'Match roof'
                            : key === 'roofMaterial' || key === 'wall'
                              ? 'Use mesh material'
                              : key === 'largeWindow' ? 'Match medium window' : key === 'trim' ? 'Match foundation' : 'None'}
                        </option>
                        {availableKitPieces(kit, key as keyof typeof pieceCatalogs).map(({ id }) => (
                          <option key={id} value={id}>{id}</option>
                        ))}
                      </CompactSelect>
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
      </Accordion>
    </>
  );
}
