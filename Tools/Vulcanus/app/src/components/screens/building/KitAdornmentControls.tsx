import { Box, Button, Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import {
  ADORNMENT_MODES, ADORNMENT_WALLS, wallAdornmentSprites, type AdornmentRule, type KitAppearance,
} from '../../../lib/buildings/kitAppearance';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';

const modeNames = { scatter: 'Scatter', weathered: 'Cluster in damp areas', entrance: 'Beside entrance' };
const wallNames = { south: 'Front', north: 'Rear', west: 'West', east: 'East' };

function NumberField({ label, value, step = 1, onChange }: {
  label: string;
  value: number;
  step?: number;
  onChange: (value: number) => boolean;
}) {
  return (
    <Field label={label}>
      <CompactInput
        key={value}
        aria-label={label}
        type="number"
        step={step}
        defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={(event) => {
          const next = event.currentTarget.valueAsNumber;
          if (next !== value && !onChange(next)) event.currentTarget.value = String(value);
        }}
      />
    </Field>
  );
}

export function KitAdornmentControls({ kit, settings, onChange }: {
  kit: ArchitectureKit;
  settings: KitAppearance['adornments'];
  onChange: (settings: KitAppearance['adornments']) => boolean;
}) {
  const sprites = wallAdornmentSprites(kit.sprites);
  const { rules, weathering } = settings;
  const changeRule = (id: string, updates: Partial<AdornmentRule>) => onChange({
    ...settings,
    rules: rules.map((rule) => rule.id === id ? { ...rule, ...updates } : rule),
  });
  const add = () => onChange({
    ...settings,
    rules: [...rules, {
      id: crypto.randomUUID(), name: 'Wall detail', sprites: [sprites[0].id], walls: ['south'],
      mode: 'scatter', minHeight: 0, maxHeight: 16, chance: 1, count: 1,
    }],
  });

  return (
    <VStack align="stretch" spacing={3}>
      <NumberField label="Weathering strength" value={weathering.strength} step={0.05}
        onChange={(strength) => onChange({ ...settings, weathering: { ...weathering, strength } })} />
      <NumberField label="Weather patch size (pixels)" value={weathering.scalePixels}
        onChange={(scalePixels) => onChange({ ...settings, weathering: { ...weathering, scalePixels } })} />
      <Field label="Weathering tint">
        <CompactInput aria-label="Weathering tint" type="color" value={weathering.color}
          onChange={({ target }) => onChange({ ...settings, weathering: { ...weathering, color: target.value } })} />
      </Field>
      <Button size="xs" alignSelf="start" onClick={add} isDisabled={!sprites.length}>Add wall detail</Button>
      {rules.map((rule) => {
        const change = (updates: Partial<AdornmentRule>) => changeRule(rule.id, updates);
        return (
          <Box as="fieldset" aria-label={rule.name} minW={0} key={rule.id} borderTopWidth="1px" pt={2}>
            <VStack align="stretch" spacing={2}>
              <Field label="Rule name">
                <CompactInput aria-label="Rule name" key={rule.name} defaultValue={rule.name}
                  onBlur={({ currentTarget }) => {
                    if (!change({ name: currentTarget.value })) currentTarget.value = rule.name;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }} />
              </Field>
              <Field label="Placement">
                <CompactSelect aria-label="Placement" value={rule.mode} onChange={({ target }) => {
                  const mode = target.value as AdornmentRule['mode'];
                  change(mode === 'entrance' ? { mode, count: 1, walls: ['south'] } : { mode });
                }}>
                  {ADORNMENT_MODES.map((mode) => <option key={mode} value={mode}>{modeNames[mode]}</option>)}
                </CompactSelect>
              </Field>
              {rule.mode !== 'entrance' && (
                <Field label="Walls">
                  <HStack wrap="wrap">
                    {ADORNMENT_WALLS.map((wall) => (
                      <Checkbox key={wall} size="sm" isChecked={rule.walls.includes(wall)}
                        isDisabled={rule.walls.length === 1 && rule.walls[0] === wall}
                        onChange={({ target }) => change({
                          walls: target.checked ? [...rule.walls, wall] : rule.walls.filter((entry) => entry !== wall),
                        })}>{wallNames[wall]}</Checkbox>
                    ))}
                  </HStack>
                </Field>
              )}
              <Field label="Sprite pool">
                <VStack align="stretch" spacing={1}>
                  {rule.sprites.map((id) => (
                    <HStack key={id} justify="space-between">
                      <Text fontSize="xs">{id}</Text>
                      <Button size="xs" aria-label={`Remove ${id}`} isDisabled={rule.sprites.length === 1}
                        onClick={() => change({ sprites: rule.sprites.filter((entry) => entry !== id) })}>Remove</Button>
                    </HStack>
                  ))}
                  <CompactSelect aria-label="Add sprite to pool" value="" onChange={({ target }) =>
                    change({ sprites: [...rule.sprites, target.value] })}>
                    <option value="" disabled>Add a sprite…</option>
                    {sprites.filter(({ id }) => !rule.sprites.includes(id)).map(({ id }) => (
                      <option key={id} value={id}>{id}</option>
                    ))}
                  </CompactSelect>
                </VStack>
              </Field>
              <NumberField label="Minimum height (pixels)" value={rule.minHeight}
                onChange={(minHeight) => change({ minHeight })} />
              <NumberField label="Maximum height (pixels)" value={rule.maxHeight}
                onChange={(maxHeight) => change({ maxHeight })} />
              <NumberField label="Chance per attempt" value={rule.chance} step={0.05}
                onChange={(chance) => change({ chance })} />
              {rule.mode !== 'entrance' && (
                <NumberField label="Maximum per wall" value={rule.count}
                  onChange={(count) => change({ count })} />
              )}
              <Button size="xs" alignSelf="start" onClick={() =>
                onChange({ ...settings, rules: rules.filter(({ id }) => id !== rule.id) })}>Remove rule</Button>
            </VStack>
          </Box>
        );
      })}
    </VStack>
  );
}
