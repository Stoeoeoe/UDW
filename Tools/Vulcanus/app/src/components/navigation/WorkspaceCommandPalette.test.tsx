import React from 'react';
import { ChakraProvider } from '@chakra-ui/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceCommandPalette } from './WorkspaceCommandPalette';
import { createEditorResourceDocument } from '../../lib/editorResourceTypes';
import type { CommandPaletteMatch } from '../../lib/workspaceCommandPalette';

afterEach(cleanup);

it.each([
  [{}, false],
  [{ ctrlKey: true }, true],
  [{ metaKey: true }, true],
] as const)('opens a palette result during the click event with %j', (modifiers, pin) => {
  const result: CommandPaletteMatch = {
    resource: {
      key: 'item:base:seeds',
      type: 'item',
      typeLabel: 'Item',
      label: 'Seeds',
      document: createEditorResourceDocument({ type: 'item', id: 'base:seeds', name: 'Seeds' }),
    },
    matchedField: 'label',
    labelMatchIndices: [],
    secondaryMatchIndices: [],
    score: 1,
  };
  const open = vi.fn();
  render(
    <ChakraProvider>
      <WorkspaceCommandPalette
        isOpen query="seeds" filter="all" results={[result]} selectedIndex={0}
        onClose={vi.fn()} onQueryChange={vi.fn()} onFilterChange={vi.fn()}
        onSelectedIndexChange={vi.fn()} onOpenResult={open}
      />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByText('Seeds'), modifiers);
  expect(open).toHaveBeenCalledExactlyOnceWith(result, { pin });
});
