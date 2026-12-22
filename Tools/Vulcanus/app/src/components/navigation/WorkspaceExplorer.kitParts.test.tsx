import { ChakraProvider } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceExplorer } from './WorkspaceExplorer';
import { buildWorkspaceTree } from '../../lib/workspaceTree';
import { useEditorStore } from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { theme } from '../../theme';
import type { BuildingKit } from '../../types/building';
import type { WorkspaceTreeNode } from '../../types/workspace';
import { fileSystem } from '../../lib/fileSystem';
import { WorkspaceTabs } from './WorkspaceTabs';
import { kitPartDocument } from '../../lib/buildings/kitParts';
import { createEditorResourceDocument } from '../../lib/editorResourceTypes';
import { useSaveStore } from '../../lib/saveManager';

const kit: BuildingKit = {
  formatVersion: 1, id: 'base:test', name: 'Test kit', source: '',
  roomKinds: [{ id: 'hall', name: 'Hall', rules: [{ id: 'beds', tag: 'bed', count: [1, 2] }] }],
};

beforeEach(() => {
  useWorkspaceStore.getState().resetWorkspace();
  useEditorStore.setState({ buildingKits: [kit], buildingKitPast: {}, buildingKitFuture: {}, objects: [], buildings: [] });
});

it('confirms kit deletion from the explorer and removes its project file', async () => {
  const remove = vi.spyOn(fileSystem, 'deleteJson').mockResolvedValue(undefined);
  try {
    const Explorer = () => {
      const buildingKits = useEditorStore((state) => state.buildingKits);
      const nodes = buildWorkspaceTree({ maps: [], tilesets: new Map(), characters: [], entityTypes: [], shops: [], routines: [],
        items: [], dialogues: [], buildingKits });
      return <WorkspaceExplorer nodes={nodes} activeTabId={null} expandedNodeIds={ids(nodes)}
        onToggleNode={vi.fn()} onOpenNode={vi.fn()} />;
    };
    render(<ChakraProvider theme={theme}><Explorer /></ChakraProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Choose editor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kits' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Test kit' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('This removes the resource from the project.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(useEditorStore.getState().buildingKits).toEqual([]));
    expect(remove).toHaveBeenCalledWith('kits', expect.any(String));
  } finally { remove.mockRestore(); }
});

it('explains why a kit used by a building cannot be deleted from the context menu', async () => {
  useEditorStore.setState({ buildings: [{ id: 'base:house', name: 'House', kit: kit.id } as never] });
  const nodes = buildWorkspaceTree({ maps: [], tilesets: new Map(), characters: [], entityTypes: [], shops: [], routines: [],
    items: [], dialogues: [], buildingKits: [kit] });
  render(<ChakraProvider theme={theme}><WorkspaceExplorer nodes={nodes} activeTabId={null}
    expandedNodeIds={ids(nodes)} onToggleNode={vi.fn()} onOpenNode={vi.fn()} /></ChakraProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Choose editor' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kits' }));
  fireEvent.contextMenu(screen.getByText('Test kit'));
  fireEvent.click(screen.getByText('Delete'));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText(/used by House/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled();
  expect(useEditorStore.getState().buildingKits).toEqual([kit]);
});

const ids = (nodes: WorkspaceTreeNode[]): string[] => nodes.flatMap((node) => [node.id, ...ids(node.children ?? [])]);

it('marks the changed furnishing rule and its Explorer parents without marking unrelated tabs', async () => {
  const saved = { ...kit, roomKinds: [...kit.roomKinds!, { id: 'kitchen', name: 'Kitchen', rules: [] }] };
  useEditorStore.setState({ buildingKits: [saved], savedBuildingKits: { [kit.id]: saved } });
  const kitDocument = createEditorResourceDocument({ type: 'building-kit', id: kit.id, name: kit.name });
  const settings = kitPartDocument(saved, { view: 'interior-settings' });
  const kitchen = kitPartDocument(saved, { view: 'room', room: 'kitchen' });
  const Workbench = () => {
    const buildingKits = useEditorStore((state) => state.buildingKits);
    const nodes = buildWorkspaceTree({
      maps: [], tilesets: new Map(), characters: [], entityTypes: [], shops: [], routines: [],
      items: [], dialogues: [], buildingKits,
    });
    const current = buildingKits[0];
    const rule = kitPartDocument(current, { view: 'room-rule', room: 'hall', rule: 'rule' });
    const tabs = [kitDocument, settings, kitchen, rule].map((document, index) => ({
      id: String(index), document,
    }));
    return <>
      <WorkspaceExplorer nodes={nodes} activeTabId={null} expandedNodeIds={ids(nodes)}
        onToggleNode={vi.fn()} onOpenNode={vi.fn()} />
      <WorkspaceTabs tabs={tabs} activeTabId={null} onActivate={vi.fn()} onPin={vi.fn()}
        onReorder={vi.fn()} onClose={vi.fn()} />
    </>;
  };
  try {
    render(<ChakraProvider theme={theme}><Workbench /></ChakraProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Choose editor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kits' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add rule to Hall' }));

    for (const label of ['Test kit', 'Rooms', 'Hall', 'furniture ×1']) {
      expect(screen.getByRole('img', { name: `Unsaved changes: ${label}` })).toBeInTheDocument();
    }
    for (const label of ['Settings', 'Kitchen', 'bed ×1–2']) {
      expect(screen.queryByRole('img', { name: `Unsaved changes: ${label}` })).not.toBeInTheDocument();
    }
    const dirtyTabs = screen.getAllByRole('tab').filter((tab) =>
      within(tab).queryByRole('img', { name: 'Unsaved changes' }),
    );
    expect(dirtyTabs).toHaveLength(1);
    expect(dirtyTabs[0]).toHaveTextContent('Hall › furniture ×1');
    expect(useSaveStore.getState().saveUnits[kitDocument.saveUnitId]?.dirty).toBe(true);
  } finally {
    useEditorStore.getState().discardBuildingKit(kit.id);
  }
});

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
