import {
  Button, HStack, Slider, SliderFilledTrack, SliderThumb, SliderTrack, Text, VStack, Wrap,
} from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import { OpenResourceButton } from '../../workspace/OpenResourceButton';

/** A titled group of related settings on a kit tab. */
export function KitSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <VStack align="stretch" spacing={3} pb={4} borderBottomWidth="1px" borderColor="editorBorderSubtle">
      <SectionLabel>{title}</SectionLabel>
      {children}
    </VStack>
  );
}

/** Settings of a section side by side. */
export function KitRow({ children }: { children: ReactNode }) {
  return <Wrap spacing={3} align="end">{children}</Wrap>;
}

/**
 * A number with a slider and a box to type in. `onChange` returns false to refuse the value, which puts the old one
 * back. The slider commits when released, so dragging it is one edit.
 */
export function SliderField({ label, value, min, max, step, onChange }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (value: number) => boolean;
}) {
  return (
    <Field label={label}>
      <HStack spacing={3}>
        <Slider aria-label={`${label} slider`} key={value} defaultValue={value} min={min} max={max} step={step} flex={1}
          focusThumbOnChange={false} onChangeEnd={(next) => next !== value && onChange(next)}>
          <SliderTrack><SliderFilledTrack /></SliderTrack>
          <SliderThumb />
        </Slider>
        <CompactInput key={value} aria-label={label} type="number" step={step} defaultValue={value} w="20"
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const next = event.currentTarget.valueAsNumber;
            if (next !== value && !onChange(next)) event.currentTarget.value = String(value);
          }} />
      </HStack>
    </Field>
  );
}

/** A colour shown as a swatch with its hex code. */
export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => boolean }) {
  return (
    <Field label={label}>
      <HStack spacing={2}>
        <CompactInput aria-label={label} type="color" value={value} w="12" p={0}
          onChange={(event) => onChange(event.target.value)} />
        <Text fontSize="xs" fontFamily="mono" color="editorMutedText">{value}</Text>
      </HStack>
    </Field>
  );
}

/** Choose any of a few options by toggling buttons. */
export function ToggleGroup<Option extends string>({ label, options, value, onChange, names = {} }: {
  label: string; options: readonly Option[]; value: readonly Option[]; onChange: (value: Option[]) => boolean;
  names?: Partial<Record<Option, string>>;
}) {
  return (
    <Field label={label}>
      <Wrap spacing={2} role="group" aria-label={label}>
        {options.map((option) => {
          const on = value.includes(option);
          return (
            <Button key={option} size="xs" variant={on ? 'solid' : 'outline'} aria-pressed={on} aria-label={option}
              onClick={() => onChange(on ? value.filter((entry) => entry !== option) : [...value, option])}>
              {names[option] ?? option}
            </Button>
          );
        })}
      </Wrap>
    </Field>
  );
}

/** Choose one of a kit's assets by ID, or none. */
export function PieceSelect({ label, value, options, empty, onChange }: {
  label: string; value: string; options: readonly { id: string }[]; empty: string; onChange: (value: string) => boolean;
}) {
  return (
    <Field label={label}>
      <HStack spacing={1}>
        <CompactSelect aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">{empty}</option>
          {options.map(({ id }) => <option key={id} value={id}>{id}</option>)}
        </CompactSelect>
        <OpenResourceButton resource={{ type: 'material', id: value }} label={`Open ${label.toLowerCase()}`} />
      </HStack>
    </Field>
  );
}
