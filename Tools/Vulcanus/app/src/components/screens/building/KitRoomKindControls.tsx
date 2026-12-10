import { Box, Button, Checkbox, HStack, VStack } from '@chakra-ui/react';
import type { FurnishingRule, RoomKind } from '../../../types/building';
import { CompactInput, Field } from '../../common/Fields';

/** The first of `base`, `base-2`, `base-3`… not in `taken`. */
const freeId = (base: string, taken: string[]) => {
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
};

/** A field that commits its text on blur or Enter. */
function TextField({ label, value, list, onCommit }: {
  label: string;
  value: string;
  list?: string;
  onCommit: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <CompactInput aria-label={label} key={value} defaultValue={value} list={list}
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

/** The kit's room kinds and the rules that furnish each, choosing objects by tag. */
export function KitRoomKindControls({ kinds, tags, onChange }: {
  kinds: RoomKind[];
  /** Tags on the project's objects, offered as rules' tags. */
  tags: string[];
  onChange: (kinds: RoomKind[]) => void;
}) {
  const changeKind = (id: string, updates: Partial<RoomKind>) =>
    onChange(kinds.map((kind) => kind.id === id ? { ...kind, ...updates } : kind));
  const addKind = () => onChange([...kinds, { id: freeId('room', kinds.map(({ id }) => id)), name: 'Room', rules: [] }]);

  return (
    <VStack align="stretch" spacing={3}>
      <datalist id="room-kind-object-tags">
        {tags.map((tag) => <option key={tag} value={tag} />)}
      </datalist>
      {kinds.map((kind) => {
        const changeRule = (id: string, updates: Partial<FurnishingRule>) =>
          changeKind(kind.id, { rules: kind.rules.map((rule) => rule.id === id ? { ...rule, ...updates } : rule) });
        const addRule = () => changeKind(kind.id, { rules: [...kind.rules, {
          id: freeId('rule', kind.rules.map(({ id }) => id)), tag: tags[0] ?? 'furniture', count: [1, 1],
        }] });
        return (
          <Box as="fieldset" aria-label={kind.name} key={kind.id} minW={0} borderTopWidth="1px" pt={2}>
            <VStack align="stretch" spacing={2}>
              <TextField label="Room kind" value={kind.name} onCommit={(name) => changeKind(kind.id, { name })} />
              {kind.rules.map((rule) => (
                <Box as="fieldset" aria-label={`${kind.name} ${rule.id}`} key={rule.id} pl={3} borderLeftWidth="2px">
                  <VStack align="stretch" spacing={2}>
                    <TextField label="Objects tagged" value={rule.tag} list="room-kind-object-tags"
                      onCommit={(tag) => changeRule(rule.id, { tag })} />
                    <HStack align="flex-start">
                      <CountField label="Fewest" value={rule.count[0]} min={0}
                        onCommit={(fewest) => changeRule(rule.id, { count: [fewest, Math.max(fewest, rule.count[1])] })} />
                      <CountField label="Most" value={rule.count[1]} min={Math.max(1, rule.count[0])}
                        onCommit={(most) => changeRule(rule.id, { count: [rule.count[0], most] })} />
                      <CountField label="Per tiles" value={rule.perTiles ?? 0} min={0}
                        onCommit={(perTiles) => changeRule(rule.id, { perTiles: perTiles || undefined })} />
                      <CountField label="Per wall tiles" value={rule.perWall ?? 0} min={0}
                        onCommit={(perWall) => changeRule(rule.id, { perWall: perWall || undefined })} />
                    </HStack>
                    <TextField label="Only in rooms tagged" value={rule.onlyIn ?? ''} list="room-kind-object-tags"
                      onCommit={(onlyIn) => changeRule(rule.id, { onlyIn: onlyIn.trim() || undefined })} />
                    <TextField label="Near objects tagged" value={rule.near ?? ''} list="room-kind-object-tags"
                      onCommit={(near) => changeRule(rule.id, { near: near.trim() || undefined })} />
                    <Checkbox size="sm" isChecked={rule.spread ?? false}
                      onChange={(event) => changeRule(rule.id, { spread: event.target.checked || undefined })}>
                      Spread out
                    </Checkbox>
                    <Button size="xs" variant="ghost" alignSelf="start"
                      onClick={() => changeKind(kind.id, { rules: kind.rules.filter(({ id }) => id !== rule.id) })}>
                      Remove rule
                    </Button>
                  </VStack>
                </Box>
              ))}
              <HStack>
                <Button size="xs" onClick={addRule}>Add rule</Button>
                <Button size="xs" variant="ghost" onClick={() => onChange(kinds.filter(({ id }) => id !== kind.id))}>
                  Remove room kind
                </Button>
              </HStack>
            </VStack>
          </Box>
        );
      })}
      <Button size="xs" alignSelf="start" onClick={addKind}>Add room kind</Button>
    </VStack>
  );
}
