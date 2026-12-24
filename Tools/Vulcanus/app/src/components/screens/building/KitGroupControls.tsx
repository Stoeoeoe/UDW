import { Accordion, AccordionButton, AccordionIcon, AccordionItem, AccordionPanel, Box, Checkbox, HStack, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { availableKitPieces, KIT_ROOF_KINDS, pieceCatalogs, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { OpenResourceButton } from '../../workspace/OpenResourceButton';
import { KitValuePicker } from './KitValuePicker';
import { useBuildingTagChoices } from './useKitTagChoices';
import { appliesToRoofs, groupLabels, labelFor, type useAppearanceEditing } from './kitAppearanceEditing';

export type AppearanceGroup = Exclude<keyof KitAppearance, 'adornments' | 'members' | 'bays' | 'modules'>;
/** Settings of some appearance groups as plain fields, each group in a section that folds away. */
export function KitGroupControls({ kit, appearance, change, groups, skip = new Set() }: {
  kit: ArchitectureKit;
  appearance: KitAppearance;
  change: ReturnType<typeof useAppearanceEditing>['change'];
  groups: AppearanceGroup[];
  /** Settings shown elsewhere. */
  skip?: ReadonlySet<string>;
}) {
  const buildingTags = useBuildingTagChoices();
  const { kinds } = appearance.roof;
  const roofMaterials = availableKitPieces(kit, 'roofMaterial').map(({ id }) => id);
  return (
    <Accordion allowMultiple defaultIndex={groups.map((_, index) => index)}>
      {groups.map((group) => (
        <AccordionItem key={group}>
          <AccordionButton px={0} fontSize="sm">
            <Box textAlign="left" flex={1}>{groupLabels[group]}</Box>
            <AccordionIcon />
          </AccordionButton>
          <AccordionPanel px={0}>
            <VStack align="stretch" spacing={2}>
            {Object.entries(appearance[group]).filter(([key]) => !skip.has(key) && appliesToRoofs(key, kinds)).map(([key, value]) => (
              <Field label={labelFor(key)} key={key}>
                {group === 'pieceTags' ? (
                  <KitValuePicker
                    label={`${labelFor(key)} building tag`}
                    value={value as string}
                    choices={buildingTags}
                    empty="Every building"
                    onChange={(tag) => change(group, key, tag)}
                  />
                ) : group === 'pieces' ? (
                  <HStack spacing={1}>
                    <CompactSelect
                      aria-label={labelFor(key)}
                      value={value as string}
                      onChange={(event) => change(group, key, event.target.value)}
                    >
                      <option value="">
                        {key === 'ridgeMaterial'
                          ? 'Match roof'
                          : key === 'roofMaterial' || key === 'wall' || key === 'stairs'
                            ? 'Use mesh material'
                            : key === 'largeWindow' ? 'Match medium window' : key === 'trim' ? 'Match foundation'
                              : key === 'cornerPost' ? 'Match frame' : key === 'deck' ? 'Match wall' : 'None'}
                      </option>
                      {availableKitPieces(kit, key as keyof typeof pieceCatalogs).map(({ id }) => (
                        <option key={id} value={id}>{id}</option>
                      ))}
                    </CompactSelect>
                    {pieceCatalogs[key as keyof typeof pieceCatalogs] === 'materials' && (
                      <OpenResourceButton
                        resource={{ type: 'material', id: value as string }}
                        label={`Open ${labelFor(key).toLowerCase()}`}
                      />
                    )}
                  </HStack>
                ) : Array.isArray(value) ? (
                  <VStack align="start" spacing={1}>
                    {(key === 'wearMaterials' ? roofMaterials : KIT_ROOF_KINDS).map((option) => (
                      <Checkbox
                        key={option}
                        aria-label={option}
                        size="sm"
                        isChecked={(value as string[]).includes(option)}
                        onChange={(event) =>
                          change(group, key, event.target.checked
                            ? [...value, option]
                            : value.filter((entry) => entry !== option))}
                      >
                        {option}
                      </Checkbox>
                    ))}
                  </VStack>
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
  );
}
