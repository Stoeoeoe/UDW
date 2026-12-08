import React from 'react';
import { Button, HStack, VStack } from '@chakra-ui/react';
import { AddIcon } from '@chakra-ui/icons';
import { useEditorStore } from '../../../store/useEditorStore';
import { namedFloors } from '../../../lib/mapFloors';
import { CompactInput, CompactSelect, DestructiveIconButton, Field } from '../../common/Fields';
import type { MapFloor } from '../../../types/schema';
import { FormLabel } from '../../common/FormLabel';
import { CaptionText, SectionLabel } from '../../common/Typography';

/** The floors of an indoor map: add, rename and remove them. A floor still holding content can't be removed. */
export const MapFloorsSection: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap)!;
  const updateCurrentMap = useEditorStore((state) => state.updateCurrentMap);
  const floors = currentMap.floors ?? [];
  const used = new Set(namedFloors(currentMap));

  const setFloors = (next: typeof floors) => updateCurrentMap({ floors: next.length ? next : undefined });
  const addFloor = () => {
    let number = floors.length + 1;
    while (floors.some(({ id }) => id === `floor_${number}`)) number++;
    setFloors([...floors, { id: `floor_${number}`, name: `Floor ${number}` }]);
  };

  return (
    <VStack spacing={2} align="stretch">
      <FormLabel mb={0}>Floors</FormLabel>
      <CaptionText>
        Each floor shows its own layers, anchors and triggers; things without a floor show on every floor.
      </CaptionText>
      {floors.map((floor, index) => (
        <HStack key={floor.id} spacing={2}>
          <CompactInput
            aria-label={`Floor ${index + 1} name`}
            value={floor.name}
            onChange={(event) =>
              setFloors(floors.map((entry) => (entry === floor ? { ...entry, name: event.target.value } : entry)))
            }
          />
          <DestructiveIconButton
            label={used.has(floor.id) ? 'Remove or move what is on this floor first' : `Remove ${floor.name}`}
            isDisabled={used.has(floor.id)}
            onClick={() => setFloors(floors.filter((entry) => entry !== floor))}
          />
        </HStack>
      ))}
      <Button size="xs" leftIcon={<AddIcon fontSize="8px" />} alignSelf="flex-start" onClick={addFloor}>
        Add floor
      </Button>
    </VStack>
  );
};

/** Picks the floor the map editor shows, on a map with floors. */
export const FloorSwitcher: React.FC = () => {
  const floors = useEditorStore((state) => state.currentMap?.floors);
  const shownFloor = useEditorStore((state) => state.shownFloor);
  const setShownFloor = useEditorStore((state) => state.setShownFloor);
  if (!floors?.length) return null;

  return (
    <HStack px="3" py="2" spacing={2} borderBottom="1px" borderColor="editorShellBorder" bg="editorSectionBg">
      <SectionLabel>Floor</SectionLabel>
      <CompactSelect
        aria-label="Shown floor"
        value={shownFloor ?? ''}
        onChange={(event) => setShownFloor(event.target.value)}
        width="180px"
      >
        {floors.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </CompactSelect>
    </HStack>
  );
};

/** Select options for a floor choice: every floor (empty value), then each floor. */
export const FloorOptions: React.FC<{ floors: MapFloor[] }> = ({ floors }) => (
  <>
    <option value="">Every floor</option>
    {floors.map(({ id, name }) => (
      <option key={id} value={id}>
        {name}
      </option>
    ))}
  </>
);

/** The floor field of a map item's inspector, on a map with floors. */
export const FloorField: React.FC<{ floor?: string; onChange: (floor: string | undefined) => void }> = ({
  floor,
  onChange,
}) => {
  const floors = useEditorStore((state) => state.currentMap?.floors);
  if (!floors?.length) return null;
  return (
    <Field label="Floor">
      <CompactSelect value={floor ?? ''} onChange={(event) => onChange(event.target.value || undefined)}>
        <FloorOptions floors={floors} />
      </CompactSelect>
    </Field>
  );
};
