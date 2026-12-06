import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { enableMapSet } from 'immer';
import { useEditorStore } from '../../../store/useEditorStore';

enableMapSet();

// vi.hoisted allows these spies to be referenced inside hoisted vi.mock factories
const mockToast = vi.hoisted(() => vi.fn());
const mockUseDisclosure = vi.hoisted(() =>
  vi.fn(() => ({ isOpen: false, onOpen: vi.fn(), onClose: vi.fn() })),
);
const mockTileSelection = vi.hoisted(() => ({ selectedTileIndex: null as number | null }));
const mockHandleTileSelect = vi.hoisted(() => vi.fn());

vi.mock('@chakra-ui/react', async () => {
  const React = await vi.importActual<typeof import('react')>('react');
  type P = {
    children?: React.ReactNode;
    onClick?: React.MouseEventHandler;
    'aria-label'?: string;
  } & Record<string, unknown>;
  const stubs: Record<string, unknown> = {
    Flex: ({ children, onClick }: P) => React.createElement('div', { onClick }, children),
    Box: ({ children, onClick, role }: P) =>
      React.createElement('div', { onClick, role: role as string | undefined }, children),
    VStack: ({ children }: P) => React.createElement('div', null, children),
    HStack: ({ children }: P) => React.createElement('div', null, children),
    Text: ({ children }: P) => React.createElement('div', null, children),
    Heading: ({ children }: P) => React.createElement('div', null, children),
    Button: ({ children, onClick }: P) => React.createElement('button', { onClick }, children),
    IconButton: ({ 'aria-label': label, onClick }: P) =>
      React.createElement('button', { 'aria-label': label, onClick }),
    Input: ({ value, onChange, placeholder }: P) =>
      React.createElement('input', {
        value: value as string,
        onChange: onChange as React.ChangeEventHandler,
        placeholder: placeholder as string,
      }),
    Tooltip: ({ children }: P) => React.createElement('div', null, children),
    useDisclosure: mockUseDisclosure,
    useToast: () => mockToast,
  };
  // Chakra components the test does not stub render their children, so the editors' layout can grow without
  // breaking the test.
  const passThrough = (props: { children?: unknown }) =>
    React.createElement('div', null, props.children as never);
  return new Proxy(stubs, {
    get: (target, key) =>
      key in target ? target[key as string] : typeof key === 'string' && /^[A-Z]/.test(key) ? passThrough : undefined,
    has: (target, key) => key in target || (typeof key === 'string' && /^[A-Z]/.test(key)),
  });
});

vi.mock('@chakra-ui/icons', () => ({
  EditIcon: () => null,
  DeleteIcon: () => null,
  AddIcon: () => null,
}));

vi.mock('react-resizable-panels', () => ({
  Panel: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  PanelGroup: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  PanelResizeHandle: () => null,
}));

vi.mock('../../tileset/TilesetCanvas', () => ({
  TilesetCanvas: () => React.createElement('div', { 'data-testid': 'tileset-canvas' }),
}));

vi.mock('../../tileset/TilesetInspector', () => ({
  TilesetInspector: () => React.createElement('div', { 'data-testid': 'tileset-inspector' }),
}));

vi.mock('../../tileset/TilesetTerrainPanel', () => ({
  TilesetTerrainPanel: () => React.createElement('div', { 'data-testid': 'tileset-terrain-panel' }),
}));

vi.mock('../../tileset/TilesetMetadataDialog', () => ({
  default: () => null,
}));

vi.mock('./CreateTilesetDialog', () => ({
  CreateTilesetDialog: () => null,
}));

vi.mock('../../../hooks/useProject', () => ({
  useProject: () => ({ tileSize: 16 }),
}));

vi.mock('../../../hooks/useTileSelection', () => ({
  useTileSelection: () => ({
    selectedTileIndex: mockTileSelection.selectedTileIndex,
    handleTileSelect: mockHandleTileSelect,
  }),
}));

import { TilesetEditor } from './TilesetEditor';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const baseTileset = {
  version: 1,
  id: 'village',
  name: 'Village Tileset',
  spriteSheet: 'assets/village.png',
  columns: 10,
  tileCount: 100,
  tiles: {},
  objects: [],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setupStore(overrides: Record<string, unknown> = {}) {
  useEditorStore.getState().closeProject();
  useEditorStore.setState((state) => {
    state.tilesets = new Map();
    state.loadedSprites = new Map();
    state.activeTilesetId = null;
    state.tilesetToolMode = 'select';
  });
  if (Object.keys(overrides).length > 0) {
    useEditorStore.setState(overrides);
  }
}

function setupNormalEditor() {
  useEditorStore.getState().closeProject();
  useEditorStore.setState((state) => {
    state.tilesets = new Map([['village', baseTileset as never]]);
    state.activeTilesetId = 'village';
    state.loadedSprites = new Map([['assets/village.png', {} as never]]);
    state.tilesetToolMode = 'select';
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TilesetEditor', () => {
  beforeEach(() => {
    mockTileSelection.selectedTileIndex = null;
    mockHandleTileSelect.mockReset();
    mockToast.mockReset();
    mockUseDisclosure.mockReset();
    mockUseDisclosure.mockImplementation(() => ({
      isOpen: false,
      onOpen: vi.fn(),
      onClose: vi.fn(),
    }));
  });

  // -------------------------------------------------------------------------
  // Branch 1 – no active tileset
  // -------------------------------------------------------------------------

  it('renders empty screen when no tilesets exist', () => {
    setupStore();
    render(<TilesetEditor />);

    expect(screen.getByText('No Tileset Active')).toBeTruthy();
  });

  it('shows Create Tileset button on empty screen', () => {
    setupStore();
    render(<TilesetEditor />);

    expect(screen.getByRole('button', { name: /create tileset/i })).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Branch 2 – active tileset but sprite not loaded
  // -------------------------------------------------------------------------

  it('shows missing-image UI when tileset sprite is not loaded', () => {
    useEditorStore.getState().closeProject();
    useEditorStore.setState((state) => {
      state.tilesets = new Map([['village', baseTileset as never]]);
      state.activeTilesetId = 'village';
      state.loadedSprites = new Map(); // sprite absent
    });

    render(<TilesetEditor />);

    expect(screen.getByText('Tileset image missing')).toBeTruthy();
    expect(screen.getByRole('button', { name: /choose image/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /import new tileset/i })).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Branch 3 – active tileset with sprite loaded
  // -------------------------------------------------------------------------

  it('renders tileset canvas when active tileset and sprite are loaded', () => {
    setupNormalEditor();
    render(<TilesetEditor />);

    expect(screen.getByTestId('tileset-canvas')).toBeTruthy();
  });

  it('moves the selected tile with the arrow keys', () => {
    mockTileSelection.selectedTileIndex = 11;
    setupNormalEditor();

    render(<TilesetEditor />);
    fireEvent.keyDown(window, { key: 'ArrowDown' });

    expect(mockHandleTileSelect).toHaveBeenCalledWith(21);
  });

  it('adds a full collision to the selected tile when C is pressed', () => {
    const updateTileDefinition = vi.fn();
    mockTileSelection.selectedTileIndex = 4;
    setupNormalEditor();
    useEditorStore.setState({ updateTileDefinition });

    render(<TilesetEditor />);
    fireEvent.keyDown(window, { key: 'c' });

    expect(updateTileDefinition).toHaveBeenCalledWith(
      'village',
      4,
      expect.objectContaining({ collision: { type: 'full' } }),
    );
  });

  it('sets the selected tile sort pivot when a number key is pressed', () => {
    const updateTileDefinition = vi.fn();
    mockTileSelection.selectedTileIndex = 4;
    setupNormalEditor();
    useEditorStore.setState({ updateTileDefinition });

    render(<TilesetEditor />);
    fireEvent.keyDown(window, { key: '3' });

    expect(updateTileDefinition).toHaveBeenCalledWith(
      'village',
      4,
      expect.objectContaining({ pivotY: 3 }),
    );
  });

  it('removes collision from the selected tile when N is pressed', () => {
    const updateTileDefinition = vi.fn();
    mockTileSelection.selectedTileIndex = 4;
    setupNormalEditor();
    useEditorStore.setState((state) => {
      state.tilesets = new Map([
        [
          'village',
          {
            ...baseTileset,
            tiles: { 4: { collision: { type: 'full' } } },
          } as never,
        ],
      ]);
      state.updateTileDefinition = updateTileDefinition;
    });

    render(<TilesetEditor />);
    fireEvent.keyDown(window, { key: 'n' });

    expect(updateTileDefinition).toHaveBeenCalledWith(
      'village',
      4,
      expect.objectContaining({ collision: { type: 'none' } }),
    );
  });

  it('adds a polygon collision to the selected tile when P is pressed', () => {
    const updateTileDefinition = vi.fn();
    mockTileSelection.selectedTileIndex = 4;
    setupNormalEditor();
    useEditorStore.setState({ updateTileDefinition });

    render(<TilesetEditor />);
    fireEvent.keyDown(window, { key: 'p' });

    expect(updateTileDefinition).toHaveBeenCalledWith(
      'village',
      4,
      expect.objectContaining({
        collision: expect.objectContaining({
          type: 'complex',
          shapes: [expect.objectContaining({ type: 'polygon' })],
        }),
      }),
    );
  });

  it('renders TilesetInspector when tilesetToolMode is select', () => {
    setupNormalEditor();
    useEditorStore.setState({ tilesetToolMode: 'select' });

    render(<TilesetEditor />);

    expect(screen.getByTestId('tileset-inspector')).toBeTruthy();
    expect(screen.queryByTestId('tileset-terrain-panel')).toBeNull();
  });

  it('renders TilesetTerrainPanel when tilesetToolMode is terrain', () => {
    setupNormalEditor();
    useEditorStore.setState({ tilesetToolMode: 'terrain' });

    render(<TilesetEditor />);

    expect(screen.getByTestId('tileset-terrain-panel')).toBeTruthy();
    expect(screen.queryByTestId('tileset-inspector')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Edit action – selects tileset first if not already active
  // -------------------------------------------------------------------------

});
