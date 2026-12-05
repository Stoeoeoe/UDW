import { readFileSync } from 'node:fs';
import { ChakraProvider } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { islandSpecificationSchema, type ElementRequest } from '../../../lib/islandPlanningModel';
import { IslandRequestForm } from './IslandSchemaForm';

it('edits and removes scenery in the Wilderness Island forage inspector', () => {
  const file = '../../../Assets/Vulcan/0204project/island-specifications/wilderness-island.island-specification.json';
  const specification = islandSpecificationSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const forage = specification.intent.requests.find(({ id }) => id === 'forage')!;
  const onEdit = (request: ElementRequest) => {
    const placement = request.placement;
    if (placement.kind !== 'population' || placement.distribution.kind !== 'site')
      throw new Error('Expected the authored forage sites.');
    return placement.distribution.scenery!;
  };
  let scenery = onEdit(forage);
  function Editor() {
    const [request, setRequest] = useState(forage);
    return (
      <IslandRequestForm
        value={request}
        onChange={(next) => {
          setRequest(next);
          scenery = onEdit(next);
        }}
        context={{
          resourceIdLocked: true,
          tags: [],
          definitionKind: () => 'population',
          options: (source) => source === 'scenery-object' ? [
            { value: 'base:wildflower', label: 'Wildflower' },
            { value: 'base:loose-rock', label: 'Loose Rock' },
          ] : [],
        }}
      />
    );
  }
  render(<ChakraProvider><Editor /></ChakraProvider>);
  const offset = screen.getAllByRole('spinbutton', { name: 'East offset (tiles)' })[0];
  expect(offset).toHaveValue(1.75);
  fireEvent.change(offset, { target: { value: '1.5' } });
  expect(scenery[0]).toEqual({ object: 'base:wildflower', east: 1.5, north: 2.25 });
  fireEvent.click(screen.getByRole('button', { name: 'Remove scenery object 1' }));
  expect(scenery).toHaveLength(4);
  fireEvent.click(screen.getByRole('button', { name: 'Add scenery object' }));
  const objects = screen.getAllByRole('combobox', { name: 'Map object' });
  fireEvent.change(objects.at(-1)!, { target: { value: 'base:loose-rock' } });
  expect(scenery.at(-1)).toEqual({ object: 'base:loose-rock', east: 0, north: 0 });
});
