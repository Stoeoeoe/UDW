import { CompactInput, Field } from '../../common/Fields';

/** A number input that commits on blur or Enter; `onChange` returns false to refuse the value, which restores it. */
export function NumberField({ label, value, step = 1, onChange }: {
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
