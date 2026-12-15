import { ChakraProvider } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceExplorer } from './WorkspaceExplorer';
import { buildWorkspaceTree } from '../../lib/workspaceTree';
import { useEditorStore } from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { theme } from '../../theme';
import type { BuildingKit } from '../../types/building';
import type { WorkspaceTreeNode } from '../../types/workspace';

const kit: BuildingKit = {
  formatVersion: 1, id: 'base:test', name: 'Test kit', source: '',
  roomKinds: [{ id: 'hall', name: 'Hall', rules: [{ id: 'beds', tag: 'bed', count: [1, 2] }] }],
};

beforeEach(() => {
  useWorkspaceStore.getState().resetWorkspace();
  useEditorStore.setState({ buildingKits: [kit], buildingKitPast: {}, buildingKitFuture: {}, objects: [] });
});

const ids = (nodes: WorkspaceTreeNode[]): string[] => nodes.flatMap((node) => [node.id, ...ids(node.children ?? [])]);

it("shows a kit's interior parts below it, adds a rule from a room's row and removes it from the rule's row", async () => {
  const nodes = buildWorkspaceTree({ maps: [], tilesets: new Map(), characters: [], entityTypes: [], shops: [], routines: [],
    items: [], dialogues: [], buildingKits: useEditorStore.getState().buildingKits });
  const open = vi.fn();
  const toggle = vi.fn();
  render(
    <ChakraProvider theme={theme}>
      <WorkspaceExplorer nodes={nodes} activeTabId={null} expandedNodeIds={ids(nodes)} onToggleNode={toggle} onOpenNode={open} />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Choose editor' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kits' }));
  for (const label of ['Interior', 'Rooms', 'Hall', 'bed ×1–2']) expect(screen.getByText(label)).toBeInTheDocument();
  // The interior's Settings, beside the project's own Settings row.
  expect(screen.getAllByText('Settings')).toHaveLength(2);
  // Interior only groups its parts: clicking it folds them rather than opening anything.
  fireEvent.click(screen.getByText('Interior'));
  expect(toggle).toHaveBeenCalledWith('kit-part:base:test:interior');
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Hall'));
  expect(open.mock.calls[0][0].document).toMatchObject({ kind: 'kit-part', part: { view: 'room', room: 'hall' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add rule to Hall' }));
  expect(useEditorStore.getState().buildingKits[0].roomKinds![0].rules.map(({ id }) => id)).toEqual(['beds', 'rule']);
  expect(open.mock.calls[1]).toEqual([expect.objectContaining({
    document: expect.objectContaining({ part: { view: 'room-rule', room: 'hall', rule: 'rule' } }) }), { pin: true }]);
  fireEvent.click(screen.getByRole('button', { name: 'Remove bed ×1–2' }));
  expect(useEditorStore.getState().buildingKits[0].roomKinds![0].rules.map(({ id }) => id)).toEqual(['rule']);
});
