import { useState, type ReactNode } from 'react';
import { Box, Button, Checkbox, SimpleGrid } from '@chakra-ui/react';
import { z } from 'zod';
import {
  CompactInput,
  CompactSelect,
  Field,
  FieldStack,
  InspectorSection,
} from '../../common/Fields';
import { TagsField } from '../../common/TagsField';
import {
  islandElementSchema,
  islandLandformSchema,
  islandRequestSchema,
  islandSpecificationSchema,
  type ElementRequest,
  type IslandElementDefinition,
  type IslandLandform,
} from '../../../lib/islandPlanningModel';

type Draft = Record<string, unknown>;
type Option = { value: string; label: string };
type OptionSource =
  | 'definition'
  | 'request'
  | 'endpoint'
  | 'asset'
  | 'scenery-object'
  | 'building'
  | 'rock-type';

interface FormSchema {
  title?: string;
  type?: 'object' | 'array' | 'string' | 'boolean' | 'integer' | 'number';
  const?: string;
  enum?: string[];
  properties?: Record<string, FormSchema>;
  required?: string[];
  items?: FormSchema;
  oneOf?: FormSchema[];
  anyOf?: FormSchema[];
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  'x-options'?: OptionSource;
  'x-initial'?: unknown;
  'x-widget'?: 'tags';
  'x-item'?: string;
  'x-item-label'?: string;
  'x-editor'?: 'graph';
  'x-hidden-when'?: string;
  'x-kind-from'?: string;
  'x-variant-label'?: string;
}

const islandFormSchemas: Record<'island-specification' | 'island-element', FormSchema> = {
  'island-specification': z.toJSONSchema(islandSpecificationSchema) as FormSchema,
  'island-element': z.toJSONSchema(islandElementSchema) as FormSchema,
};
const requestFormSchema = z.toJSONSchema(islandRequestSchema) as FormSchema;
const landformFormSchema = z.toJSONSchema(islandLandformSchema) as FormSchema;

export interface IslandFormContext {
  resourceIdLocked: boolean;
  options: (source: OptionSource, owner: Draft) => Option[];
  definitionKind: (id: string) => string | undefined;
  tags: string[];
}

function fields(schema: FormSchema) {
  return Object.entries(schema.properties ?? {}).filter(
    ([key, field]) => key !== '$schema' && !field['x-editor'],
  );
}

const alternatives = (schema: FormSchema) => schema.oneOf ?? schema.anyOf;

function matches(schema: FormSchema, value: Draft) {
  return fields(schema).every(([key, field]) =>
    field.const !== undefined
      ? value[key] === field.const
      : !schema.required?.includes(key) || key in value,
  );
}

function initialValue(schema: FormSchema): unknown {
  if (schema['x-initial'] !== undefined) return structuredClone(schema['x-initial']);
  if (schema.const !== undefined) return schema.const;
  const variants = alternatives(schema);
  if (variants) return initialValue(variants[0]);
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        fields(schema)
          .filter(([key]) => schema.required?.includes(key))
          .map(([key, field]) => [key, initialValue(field)]),
      );
    case 'array':
      return [];
    case 'boolean':
      return false;
    case 'integer':
    case 'number':
      return (
        schema.minimum ?? (schema.exclusiveMinimum === undefined ? 0 : schema.exclusiveMinimum + 1)
      );
    case 'string':
      return schema.enum?.[0] ?? '';
    default:
      throw new Error('Unsupported island form schema.');
  }
}

const words = (name: string) =>
  name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (character) => character.toUpperCase());
const text = (value: unknown) => (typeof value === 'string' ? value : '');

function selectVariant(schema: FormSchema, value: Draft, variant: FormSchema): Draft {
  const initial = initialValue(variant) as Draft;
  const previous = alternatives(schema)?.find((candidate) => matches(candidate, value));
  return {
    ...initial,
    ...Object.fromEntries(
      fields(variant)
        .filter(
          ([key, field]) =>
            field.const === undefined &&
            previous?.properties?.[key]?.type === field.type &&
            Object.hasOwn(value, key),
        )
        .map(([key]) => [key, value[key]]),
    ),
  };
}

export function IslandSchemaForm({
  kind,
  value,
  onChange,
  context,
  graphInspector,
}: {
  kind: keyof typeof islandFormSchemas;
  value: Draft;
  onChange: (next: Draft) => void;
  context: IslandFormContext;
  graphInspector?: 'attributes' | 'trails';
}) {
  const schema = islandFormSchemas[kind];
  if (graphInspector) {
    const { pathStyles, ...attributes } = schema.properties!.intent.properties!;
    delete attributes.requests;
    if (graphInspector === 'trails')
      return (
        <ObjectFields
          schema={{ properties: { pathStyles } }}
          value={value.intent as Draft}
          onChange={(intent) => onChange({ ...value, intent })}
          context={context}
        />
      );
    return (
      <ObjectFields
        schema={{
          ...schema,
          properties: {
            ...schema.properties,
            intent: { ...schema.properties!.intent, properties: attributes },
          },
        }}
        value={value}
        onChange={onChange}
        context={context}
        root
      />
    );
  }
  return (
    <ObjectFields
      schema={islandFormSchemas[kind]}
      value={value}
      onChange={onChange}
      context={context}
      root
    />
  );
}

export function IslandRequestForm({
  value,
  onChange,
  context,
}: {
  value: ElementRequest;
  onChange: (next: ElementRequest) => void;
  context: IslandFormContext;
}) {
  return (
    <ObjectFields
      schema={requestFormSchema}
      value={value}
      onChange={(next) => onChange(next as ElementRequest)}
      context={context}
      root
    />
  );
}

export function IslandLandformForm({
  value,
  onChange,
  context,
}: {
  value: IslandLandform;
  onChange: (next: IslandLandform) => void;
  context: IslandFormContext;
}) {
  const variant =
    alternatives(landformFormSchema)?.find(
      (option) => option.properties?.kind?.const === value.kind,
    ) ?? landformFormSchema;
  return (
    <ObjectFields
      schema={variant}
      value={value}
      onChange={(next) => onChange(next as IslandLandform)}
      context={context}
    />
  );
}

export function createIslandRequest(
  definition: IslandElementDefinition,
  id: string,
): ElementRequest {
  const variant = alternatives(requestFormSchema.properties!.placement)!.find(
    (option) => option.properties?.kind.const === definition.placement.kind,
  )!;
  return {
    ...(initialValue(requestFormSchema) as ElementRequest),
    id,
    definition: definition.id,
    placement: initialValue(variant) as ElementRequest['placement'],
  };
}

function ObjectFields({
  schema,
  value,
  onChange,
  context,
  root = false,
}: {
  schema: FormSchema;
  value: Draft;
  onChange: (next: Draft) => void;
  context: IslandFormContext;
  root?: boolean;
}) {
  const entries = fields(schema).filter(
    ([, field]) =>
      field.const === undefined && (!field['x-hidden-when'] || !value[field['x-hidden-when']]),
  );
  function change(key: string, next: unknown) {
    const draft = { ...value };
    if (next === undefined) delete draft[key];
    else draft[key] = next;
    for (const [dependent, field] of entries) {
      if (field['x-kind-from'] !== key) continue;
      const kind = context.definitionKind(text(next));
      const variant = alternatives(field)?.find(
        (candidate) => candidate.properties?.kind?.const === kind,
      );
      const existing = draft[dependent] as Draft;
      if (variant && !matches(variant, existing)) draft[dependent] = initialValue(variant);
    }
    if (
      value.kind !== draft.kind &&
      entries.some(([field, child]) => field === 'id' && child['x-options'] === 'asset')
    )
      draft.id = '';
    onChange(draft);
  }
  const render = ([key, field]: [string, FormSchema]) => {
    const label = field.title ?? (key === 'id' ? 'ID' : words(key));
    const optional = !schema.required?.includes(key) && field.type !== 'array';
    const locked = root && key === 'id' && context.resourceIdLocked;
    const node = (
      <SchemaField
        schema={field}
        label={label}
        value={value[key]}
        owner={value}
        onChange={(next) =>
          change(
            key,
            field.minItems && !schema.required?.includes(key) && Array.isArray(next) && !next.length
              ? undefined
              : next,
          )
        }
        context={context}
        locked={locked}
      />
    );
    if (!optional) return <Box key={key}>{node}</Box>;
    return (
      <FieldStack key={key} spacing={2}>
        <Checkbox
          isChecked={value[key] !== undefined}
          onChange={(event) => change(key, event.target.checked ? initialValue(field) : undefined)}
        >
          Set {label.toLowerCase()}
        </Checkbox>
        {value[key] !== undefined && node}
      </FieldStack>
    );
  };
  const leaf = ([, field]: [string, FormSchema]) =>
    field.type !== 'object' && field.type !== 'array' && !alternatives(field);
  const basics = entries.filter(leaf);
  const sections = entries.filter((entry) => !leaf(entry));
  return (
    <FieldStack>
      {basics.length > 0 && (
        <SimpleGrid columns={{ base: 1, md: 2 }} spacing={3}>
          {basics.map(render)}
        </SimpleGrid>
      )}
      {sections.map(render)}
    </FieldStack>
  );
}

function FormListItem({
  label,
  initialOpen,
  children,
}: {
  label: string;
  initialOpen: boolean;
  children: ReactNode;
}) {
  const [open] = useState(initialOpen);
  return (
    <Box
      as="details"
      open={open || undefined}
      borderWidth="1px"
      borderColor="editorShellBorder"
      borderRadius="md"
      p={3}
    >
      <Box as="summary" fontWeight="semibold">
        {label}
      </Box>
      <Box mt={3}>{children}</Box>
    </Box>
  );
}

function SchemaField({
  schema,
  label,
  value,
  owner,
  onChange,
  context,
  locked,
}: {
  schema: FormSchema;
  label: string;
  value: unknown;
  owner: Draft;
  onChange: (next: unknown) => void;
  context: IslandFormContext;
  locked?: boolean;
}) {
  const variants = alternatives(schema);
  if (variants) {
    const current = value as Draft;
    const variant = variants.find((entry) => matches(entry, current)) ?? variants[0];
    const linked = schema['x-kind-from'];
    if (linked && !owner[linked]) return null;
    const linkedKind = linked ? context.definitionKind(text(owner[linked])) : undefined;
    const expected = linkedKind
      ? variants.find((entry) => entry.properties?.kind?.const === linkedKind)
      : undefined;
    return (
      <InspectorSection title={label}>
        {linked ? (
          <Field label={schema['x-variant-label'] ?? label}>
            <CompactInput value={variant.title ?? ''} isReadOnly />
          </Field>
        ) : (
          <Field label={schema['x-variant-label'] ?? label}>
            <CompactSelect
              value={variants.indexOf(variant)}
              onChange={(event) => {
                onChange(selectVariant(schema, current, variants[Number(event.target.value)]));
              }}
            >
              {variants.map((entry, i) => (
                <option key={entry.title} value={i}>
                  {entry.title}
                </option>
              ))}
            </CompactSelect>
          </Field>
        )}
        {expected && expected !== variant && (
          <Button
            type="button"
            size="sm"
            alignSelf="start"
            onClick={() => onChange(initialValue(expected))}
          >
            Use {expected.title} placement
          </Button>
        )}
        <ObjectFields schema={variant} value={current} onChange={onChange} context={context} />
      </InspectorSection>
    );
  }

  if (schema['x-widget'] === 'tags' || (schema.type === 'array' && schema.items?.type === 'string')) {
    return (
      <Field label={label}>
        <TagsField
          label={label}
          value={(value as string[] | undefined) ?? []}
          suggestions={schema['x-widget'] === 'tags' ? context.tags : []}
          onChange={onChange}
        />
      </Field>
    );
  }

  if (schema.type === 'array' && schema.items && schema['x-item']) {
    const items = (value as Draft[] | undefined) ?? [];
    const item = schema.items;
    const singular = schema['x-item'];
    const patchItem = (index: number, next: unknown) =>
      onChange(items.map((entry, i) => (i === index ? next : entry)));
    return (
      <InspectorSection title={label}>
        {items.map((entry, index) => {
          const definition = text(entry.definition);
          const display = context
            .options('definition', entry)
            .find(({ value }) => value === definition)?.label;
          const itemLabel = schema['x-item-label'];
          const labelOptions = itemLabel && item.properties?.[itemLabel]?.['x-options'];
          const itemValue = itemLabel ? text(entry[itemLabel]) : '';
          const heading = itemLabel
            ? (labelOptions && context.options(labelOptions, entry).find(({ value }) => value === itemValue)?.label)
              || (labelOptions ? itemValue : words(itemValue))
            : display && entry.id
              ? `${display} · ${entry.id}`
              : display || text(entry.id);
          return (
            <FormListItem key={index} label={heading || `New ${singular}`} initialOpen={!entry.id}>
              <FieldStack>
                {alternatives(item) ? (
                  <SchemaField
                    schema={item}
                    label={words(singular)}
                    value={entry}
                    owner={entry}
                    context={context}
                    onChange={(next) => patchItem(index, next)}
                  />
                ) : (
                  <ObjectFields
                    schema={item}
                    value={entry}
                    context={context}
                    onChange={(next) => patchItem(index, next)}
                  />
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  alignSelf="start"
                  aria-label={`Remove ${singular} ${text(entry.id) || index + 1}`}
                  onClick={() => onChange(items.filter((_, i) => i !== index))}
                >
                  Remove {singular}
                </Button>
              </FieldStack>
            </FormListItem>
          );
        })}
        <Button
          type="button"
          size="sm"
          variant="outline"
          alignSelf="start"
          isDisabled={schema.maxItems !== undefined && items.length >= schema.maxItems}
          onClick={() => onChange([...items, initialValue(item)])}
        >
          Add {singular}
        </Button>
      </InspectorSection>
    );
  }

  if (schema.type === 'object') {
    return (
      <InspectorSection title={label}>
        <ObjectFields
          schema={schema}
          value={value as Draft}
          onChange={onChange}
          context={context}
        />
      </InspectorSection>
    );
  }
  if (schema.type === 'boolean') {
    return (
      <Checkbox isChecked={value === true} onChange={(event) => onChange(event.target.checked)}>
        {label}
      </Checkbox>
    );
  }
  const options = schema['x-options']
    ? context.options(schema['x-options'], owner)
    : schema.enum?.map((value) => ({ value, label: words(value) }));
  if (options) {
    const selected = text(value);
    return (
      <Field label={label}>
        <CompactSelect value={selected} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choose {label.toLowerCase()}</option>
          {selected && !options.some(({ value }) => value === selected) && (
            <option value={selected}>Missing: {selected}</option>
          )}
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </CompactSelect>
      </Field>
    );
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    const min =
      schema.minimum ??
      (schema.exclusiveMinimum === undefined ? undefined : schema.exclusiveMinimum + 1);
    return (
      <Field label={label}>
        <CompactInput
          type="number"
          min={min}
          max={schema.maximum}
          step={schema.type === 'integer' ? 1 : 'any'}
          value={typeof value === 'number' && Number.isFinite(value) ? value : ''}
          onChange={(event) => onChange(event.target.valueAsNumber)}
        />
      </Field>
    );
  }
  if (schema.type !== 'string') throw new Error(`Unsupported field in island form: ${label}.`);
  return (
    <Field label={label}>
      <CompactInput
        value={text(value)}
        isReadOnly={locked}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
