import { Checkbox, HStack, VStack } from '@chakra-ui/react';
import type { FurnishingRule } from '../../../types/building';
import { CompactInput, Field } from '../../common/Fields';

/** The datalist of object tags that tag fields offer; render it once per screen. */
export const OBJECT_TAGS_LIST = 'room-kind-object-tags';

export function ObjectTagList({ tags }: { tags: string[] }) {
  return (
    <datalist id={OBJECT_TAGS_LIST}>
      {tags.map((tag) => <option key={tag} value={tag} />)}
    </datalist>
  );
}

/** A field that commits its text on blur or Enter; an empty text is refused unless `optional`. */
export function TextField({ label, value, list, optional, onCommit }: {
  label: string;
  value: string;
  list?: string;
  optional?: boolean;
  onCommit: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <CompactInput aria-label={label} key={value} defaultValue={value} list={list}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.value.trim();
          if ((next || optional) && next !== value) onCommit(next);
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

/** A furnishing rule's settings: which objects, how many, and where. Needs an `ObjectTagList` on the screen. */
export function RoomRuleFields({ rule, onChange }: {
  rule: FurnishingRule;
  onChange: (updates: Partial<FurnishingRule>) => void;
}) {
  return (
    <VStack align="stretch" spacing={3}>
      <TextField label="Objects tagged" value={rule.tag} list={OBJECT_TAGS_LIST} onCommit={(tag) => onChange({ tag })} />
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
      <TextField label="Only in rooms tagged" value={rule.onlyIn ?? ''} list={OBJECT_TAGS_LIST} optional
        onCommit={(onlyIn) => onChange({ onlyIn: onlyIn || undefined })} />
      <TextField label="Near objects tagged" value={rule.near ?? ''} list={OBJECT_TAGS_LIST} optional
        onCommit={(near) => onChange({ near: near || undefined })} />
      <Checkbox size="sm" isChecked={rule.spread ?? false}
        onChange={(event) => onChange({ spread: event.target.checked || undefined })}>
        Spread out
      </Checkbox>
    </VStack>
  );
}
