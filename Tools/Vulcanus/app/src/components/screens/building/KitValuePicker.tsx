import { useState } from 'react';
import { Button, HStack, Text } from '@chakra-ui/react';
import { CompactInput, CompactSelect } from '../../common/Fields';

export type KitChoice = { value: string; detail?: string };

export function KitValuePicker({ label, value, choices, empty, custom, onChange }: {
  label: string;
  value: string;
  choices: KitChoice[];
  empty?: string;
  custom?: boolean;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft?.trim()) onChange(draft.trim());
    setDraft(null);
  };
  const currentKnown = choices.some((choice) => choice.value === value);
  return (
    <>
      <CompactSelect aria-label={label} value={value} onChange={({ target }) => onChange(target.value)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {empty === undefined && !value && <option value="" disabled>Choose…</option>}
        {value && !currentKnown && <option value={value}>{value} (current)</option>}
        {choices.map(({ value: id, detail }) => (
          <option key={id} value={id}>{detail ? `${id} — ${detail}` : id}</option>
        ))}
      </CompactSelect>
      {custom && (draft === null ? (
        <Button size="xs" variant="link" onClick={() => setDraft('')}>Enter custom value</Button>
      ) : (
        <HStack>
          <CompactInput autoFocus aria-label={`Custom ${label.toLowerCase()}`} value={draft}
            onChange={({ target }) => setDraft(target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraft(null);
              if (event.key === 'Enter') { event.preventDefault(); commit(); }
            }} />
          <Button size="xs" isDisabled={!draft.trim()} onClick={commit}>Use</Button>
          <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
        </HStack>
      ))}
      {value && !currentKnown && <Text fontSize="xs" color="editorMutedText">This value is not in the current list.</Text>}
    </>
  );
}
