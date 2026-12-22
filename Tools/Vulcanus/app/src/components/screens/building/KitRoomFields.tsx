import { Checkbox, HStack, VStack } from '@chakra-ui/react';
import type { FurnishingRule } from '../../../types/building';
import { CompactInput, Field } from '../../common/Fields';
import { KitValuePicker } from './KitValuePicker';
import { useFurnishingTagChoices } from './useKitTagChoices';

/** A field that commits nonempty text on blur or Enter. */
export function TextField({ label, value, onCommit }: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <CompactInput aria-label={label} key={value} defaultValue={value}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.value.trim();
          if (next && next !== value) onCommit(next);
          else currentTarget.value = value;
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }} />
    </Field>
  );
}

function CountField({ label, value, min, onCommit }: {
  label: string;
  value: number;
  min: number;
  onCommit: (value: number) => void;
}) {
  return (
    <Field label={label}>
      <CompactInput aria-label={label} key={value} type="number" min={min} defaultValue={value}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.valueAsNumber;
          if (Number.isInteger(next) && next >= min && next !== value) onCommit(next);
          else currentTarget.value = String(value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }} />
    </Field>
  );
}

function LimitField({ label, value, onCommit }: {
  label: string;
  value?: number;
  onCommit: (value: number | undefined) => void;
}) {
  return (
    <Field label={label}>
      <CompactInput aria-label={label} key={value ?? 'unlimited'} type="number" min={0} step={1}
        placeholder="Unlimited" defaultValue={value ?? ''}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.value === '' ? undefined : currentTarget.valueAsNumber;
          if (next === undefined || (Number.isSafeInteger(next) && next >= 0)) {
            if (next !== value) onCommit(next);
          } else {
            currentTarget.value = String(value ?? '');
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }} />
    </Field>
  );
}

/** A furnishing rule's settings: which objects, how many, and where. */
export function RoomRuleFields({ kitId, rule, onChange }: {
  kitId: string;
  rule: FurnishingRule;
  onChange: (updates: Partial<FurnishingRule>) => void;
}) {
  const { objectTags, contextTags } = useFurnishingTagChoices(kitId);
  return (
    <VStack align="stretch" spacing={3}>
      <Field label="Objects tagged">
        <KitValuePicker label="Objects tagged" value={rule.tag} choices={objectTags} custom
          onChange={(tag) => onChange({ tag })} />
      </Field>
      <HStack align="flex-start">
        <CountField label="Fewest" value={rule.count[0]} min={0}
          onCommit={(fewest) => onChange({ count: [fewest, Math.max(fewest, rule.count[1])] })} />
        <CountField label="Most" value={rule.count[1]} min={Math.max(1, rule.count[0])}
          onCommit={(most) => onChange({ count: [rule.count[0], most] })} />
        <CountField label="Per tiles" value={rule.perTiles ?? 0} min={0}
          onCommit={(perTiles) => onChange({ perTiles: perTiles || undefined })} />
        <CountField label="Per wall tiles" value={rule.perWall ?? 0} min={0}
          onCommit={(perWall) => onChange({ perWall: perWall || undefined })} />
      </HStack>
      <HStack align="flex-start">
        <LimitField label="Max per floor" value={rule.maxPerFloor}
          onCommit={(maxPerFloor) => onChange({ maxPerFloor })} />
        <LimitField label="Max per building" value={rule.maxPerBuilding}
          onCommit={(maxPerBuilding) => onChange({ maxPerBuilding })} />
      </HStack>
      <Field label="Only in rooms or areas tagged">
        <KitValuePicker label="Only in rooms or areas tagged" value={rule.onlyIn ?? ''} choices={contextTags}
          empty="Any room or area" custom onChange={(onlyIn) => onChange({ onlyIn: onlyIn || undefined })} />
      </Field>
      <Field label="Near objects tagged">
        <KitValuePicker label="Near objects tagged" value={rule.near ?? ''} choices={objectTags}
          empty="No proximity preference" custom onChange={(near) => onChange({ near: near || undefined })} />
      </Field>
      <Checkbox size="sm" isChecked={rule.spread ?? false}
        onChange={(event) => onChange({ spread: event.target.checked || undefined })}>
        Spread out
      </Checkbox>
    </VStack>
  );
}
