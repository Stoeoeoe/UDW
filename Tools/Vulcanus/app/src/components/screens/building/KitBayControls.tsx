import { useEffect, useRef } from 'react';
import { Box, Button, Checkbox, HStack, VStack } from '@chakra-ui/react';
import { create } from 'zustand';
import { FACADE_BAYS, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { NumberField } from './NumberField';

type Settings = KitAppearance['bays'];
type WindowRule = Settings['windows'][number];

const wallNames = { front: 'Front (entrance wall)', side: 'Sides', back: 'Back', courtyard: 'Courtyard walls' };
const bayNames = { edge: 'End bays', middle: 'Middle bays', entrance: 'Entrance bay' };
const sizeNames = { small: 'Small', medium: 'Medium', large: 'Large' };

export const useWindowRuleFocus = create<{ target?: { kitId: string; ruleId: string } }>(() => ({}));

/** Splits walls into bays and places windows in them by wall role, storey and bay kind; the last matching rule wins. */
export function KitBayControls({ kitId, settings, onChange }: {
  kitId: string; settings: Settings; onChange: (settings: Settings) => boolean;
}) {
  const { windows } = settings;
  const target = useWindowRuleFocus((state) => state.target);
  const focused = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (target?.kitId !== kitId) return;
    focused.current?.focus();
    useWindowRuleFocus.setState({ target: undefined });
  }, [kitId, target]);
  const change = (id: string, updates: Partial<WindowRule>) =>
    onChange({ ...settings, windows: windows.map((rule) => rule.id === id ? { ...rule, ...updates } : rule) });
  const toggle = <Key extends 'walls' | 'bays'>(rule: WindowRule, key: Key, item: WindowRule[Key][number], checked: boolean) => {
    const items = rule[key] as WindowRule[Key][number][];
    return change(rule.id, { [key]: checked ? [...items, item] : items.filter((entry) => entry !== item) });
  };
  const add = () => onChange({ ...settings, windows: [...windows, {
    id: crypto.randomUUID(), walls: ['front'], storeys: [], bays: ['middle'], size: 'medium' }] });
  return (
    <VStack align="stretch" spacing={3}>
      <NumberField label="Bay width (tiles)" value={settings.width} step={0.5}
        onChange={(width) => onChange({ ...settings, width })} />
      <Button size="xs" alignSelf="start" onClick={add}>Add window rule</Button>
      {windows.map((rule, index) => (
        <Box as="fieldset" aria-label={`Window rule ${index + 1}`} minW={0} key={rule.id} borderTopWidth="1px" pt={2}
          tabIndex={-1} ref={target?.kitId === kitId && target.ruleId === rule.id ? focused : undefined}
          _focus={{ outline: '1px solid', outlineColor: 'teal.300', outlineOffset: '2px' }}>
          <VStack align="stretch" spacing={2}>
            <Field label="Walls">
              <HStack wrap="wrap">
                {(Object.keys(wallNames) as (keyof typeof wallNames)[]).map((wall) => (
                  <Checkbox key={wall} size="sm" isChecked={rule.walls.includes(wall)}
                    isDisabled={rule.walls.length === 1 && rule.walls[0] === wall}
                    onChange={({ target }) => toggle(rule, 'walls', wall, target.checked)}>{wallNames[wall]}</Checkbox>
                ))}
              </HStack>
            </Field>
            <Field label="Bays">
              <HStack wrap="wrap">
                {FACADE_BAYS.map((bay) => (
                  <Checkbox key={bay} size="sm" isChecked={rule.bays.includes(bay)}
                    isDisabled={rule.bays.length === 1 && rule.bays[0] === bay}
                    onChange={({ target }) => toggle(rule, 'bays', bay, target.checked)}>{bayNames[bay]}</Checkbox>
                ))}
              </HStack>
            </Field>
            <Field label="Storeys">
              <CompactInput aria-label="Storeys" key={rule.storeys.join()} defaultValue={rule.storeys.join(', ')}
                onBlur={({ currentTarget }) => {
                  const storeys = currentTarget.value.split(',').map((text) => text.trim()).filter(Boolean).map(Number);
                  if (!change(rule.id, { storeys })) currentTarget.value = rule.storeys.join(', ');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }} />
            </Field>
            <Field label="Window size">
              <CompactSelect aria-label="Window size" value={rule.size}
                onChange={({ target }) => change(rule.id, { size: target.value as WindowRule['size'] })}>
                {(Object.keys(sizeNames) as (keyof typeof sizeNames)[]).map((size) => (
                  <option key={size} value={size}>{sizeNames[size]}</option>
                ))}
              </CompactSelect>
            </Field>
            <Button size="xs" alignSelf="start"
              onClick={() => onChange({ ...settings, windows: windows.filter(({ id }) => id !== rule.id) })}>Remove rule</Button>
          </VStack>
        </Box>
      ))}
    </VStack>
  );
}
