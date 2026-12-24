import { ChakraProvider } from '@chakra-ui/react';
import { ResourceCatalogProvider } from '../../../hooks/ResourceCatalog';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import mediterranean from '../../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import { theme } from '../../../theme';
import { runEditorHistoryCommand, useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { watchBuildingKits } from '../../../store/watchBuildingKits';
import { parseArchitectureKit } from '../../../lib/buildings/architectureKit';
import { appearanceSchema } from '../../../lib/buildings/kitAppearance';
import { chooseKitManifest, loadKit } from '../../../lib/buildings/kitAssets';
import { BuildingKitEditor } from './BuildingKitEditor';
import { KitGlobalEditor } from './KitGlobalEditor';
import { KitPartEditor } from './KitPartEditor';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { fileSystem } from '../../../lib/fileSystem';
import type { BuildingKit } from '../../../types/building';
import { libraryMaterials } from '../../../lib/buildings/materialLibrary.fixture';
import { kitPartDocument } from '../../../lib/buildings/kitParts';
import { EditorHistoryActions } from '../../layout/EditorHistoryActions';

vi.mock('../../../lib/buildings/kitAssets', () => ({
  chooseKitManifest: vi.fn(async () => 'assets/kits/mediterranean/manifest.json'),
  loadKit: vi.fn(),
}));

vi.mock('./ArchitecturePreview', () => ({
  ArchitecturePreview: ({ pieceId, module }: {
    pieceId?: string;
    module?: { width: number; roof: { kind: string }; windows: unknown[] };
  }) => module
    ? <div>Preview: {module.width} tiles, {module.roof.kind}, {module.windows.length} windows</div>
    : <div>Preview: {pieceId}</div>,
}));

vi.mock('./kitThumbnails', () => ({
  renderKitPieceThumbnail: vi.fn(async () => 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='),
  renderModuleThumbnail: vi.fn(async () => 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='),
}));

const document: BuildingKit = {
  formatVersion: 1,
  id: 'base:mediterranean',
  name: 'Mediterranean',
  source: 'assets/kits/mediterranean/manifest.json',
};
const kit = parseArchitectureKit(document.source, manifest, libraryMaterials);

beforeEach(() => {
  useWorkspaceStore.getState().resetWorkspace();
  useEditorStore.setState({
    projectPath: 'C:/project',
    buildings: [],
    buildingKits: [document],
    materials: libraryMaterials,
    savedBuildingKits: { [document.id]: document },
    buildingKitPast: {},
    buildingKitFuture: {},
  });
  useResolvedKitsStore.setState({
    kits: { [document.id]: { status: 'ready', kit } },
    sources: { [document.id]: document.source },
    exports: {},
  });
});

afterEach(() => {
  cleanup();
  vi.mocked(loadKit).mockReset();
});

const show = () =>
  render(
    <ChakraProvider theme={theme}><ResourceCatalogProvider>
      <BuildingKitEditor kitId={document.id} />
    </ResourceCatalogProvider></ChakraProvider>,
  );

describe('3D kit editor', () => {
  it('opens a module from the searchable overview gallery', async () => {
    const appearance = appearanceSchema.parse(mediterranean.appearance);
    useEditorStore.setState({ buildingKits: [{ ...document, appearance }] });
    render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'modules' }} />
    </ResourceCatalogProvider></ChakraProvider>);

    expect(screen.getByRole('button', { name: /Belfry.*Enclosed/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Open \d/ }));
    expect(screen.queryByRole('button', { name: /Belfry.*Enclosed/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search modules' }), { target: { value: 'ionic' } });
    const card = screen.getByRole('button', { name: /Ionic portico.*Open/ });
    await waitFor(() => expect(card.querySelector('img')).toBeInTheDocument());
    fireEvent.click(card);
    expect(useWorkspaceStore.getState().activeTabId).toBe('kit-part:base:mediterranean:module:ionic-portico');
  });

  it('browses rendered pieces by category and repeats the last choice', async () => {
    const appearance = appearanceSchema.parse(mediterranean.appearance);
    useEditorStore.setState({ buildingKits: [{ ...document, appearance }] });
    render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'module', module: 'portico' }} />
    </ResourceCatalogProvider></ChakraProvider>);
    const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add piece' }));
    add();
    expect(screen.getByRole('button', { name: 'Move pediment (piece)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Browse pieces' }));
    const library = within(await screen.findByRole('dialog', { name: 'Kit piece library' }));
    expect(library.getByText('Preview: pediment')).toBeInTheDocument();
    fireEvent.click(library.getByRole('button', { name: 'structure', exact: true }));
    expect(library.queryByRole('button', { name: /^exterior_wall\b/ })).not.toBeInTheDocument();
    fireEvent.change(library.getByRole('textbox', { name: 'Search assets' }), { target: { value: 'doric_column' } });
    const card = library.getByRole('button', { name: /doric_column/ });
    await waitFor(() => expect(card.querySelector('img')).toBeInTheDocument());
    fireEvent.click(card);
    expect(library.getByText('Preview: doric_column')).toBeInTheDocument();
    fireEvent.click(library.getByRole('button', { name: 'Choose asset' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kit piece library' })).not.toBeInTheDocument());
    add();
    expect(screen.getByRole('button', { name: 'Move doric_column (piece-2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move doric_column (piece-3)' })).toBeInTheDocument();
  });

  it('links placed kit pieces to the piece subresource and removes them with an icon button', async () => {
    const appearance = appearanceSchema.parse(mediterranean.appearance);
    useEditorStore.setState({ buildingKits: [{ ...document, appearance }] });
    const moduleView = render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'module', module: 'portico' }} />
    </ResourceCatalogProvider></ChakraProvider>);

    fireEvent.click(screen.getAllByRole('button', { name: 'Open piece doric_column in kit' })[0]);
    expect(useWorkspaceStore.getState().activeTabId).toBe(`kit-part:${document.id}:piece:doric_column`);

    fireEvent.click(moduleView.getByRole('button', { name: 'Remove piece left' }));
    expect(moduleView.queryByRole('button', { name: 'Browse kit pieces for left' })).toBeNull();
    moduleView.unmount();

    const pieceView = render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'piece', piece: 'doric_column' }} />
    </ResourceCatalogProvider></ChakraProvider>);
    expect(pieceView.getByText('Preview: doric_column')).toBeInTheDocument();
    fireEvent.click(pieceView.getByRole('button', { name: 'Portico' }));
    expect(useWorkspaceStore.getState().activeTabId).toBe(`kit-part:${document.id}:module:portico`);
    pieceView.unmount();

    const piecesView = render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'pieces' }} />
    </ResourceCatalogProvider></ChakraProvider>);
    fireEvent.change(piecesView.getByRole('textbox', { name: 'Search pieces' }), { target: { value: 'door_surround_stone' } });
    const card = piecesView.getByRole('button', { name: /door_surround_stone/ });
    await waitFor(() => expect(card.querySelector('img')).toBeInTheDocument());
    fireEvent.click(card);
    expect(useWorkspaceStore.getState().activeTabId).toBe(`kit-part:${document.id}:piece:door_surround_stone`);
    piecesView.unmount();

    const boxedView = render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <KitPartEditor kitId={document.id} part={{ view: 'piece', piece: 'door_surround_stone' }} />
    </ResourceCatalogProvider></ChakraProvider>);
    expect(boxedView.getByText('Stretch spans')).toBeInTheDocument();
    expect(boxedView.getByLabelText('Stretch across from (pixels)')).toHaveValue(-8);
  });

  it('undoes and redoes a portico piece drag as one step before applying the module', () => {
    const appearance = appearanceSchema.parse(mediterranean.appearance);
    useEditorStore.setState({ buildingKits: [{ ...document, appearance }] });
    const part = { view: 'module', module: 'portico' } as const;
    useWorkspaceStore.getState().openDocument(kitPartDocument({ ...document, appearance }, part));
    render(<ChakraProvider theme={theme}><ResourceCatalogProvider>
      <EditorHistoryActions />
      <KitPartEditor kitId={document.id} part={part} />
    </ResourceCatalogProvider></ChakraProvider>);

    const plan = screen.getByRole('group', { name: 'Module piece plan' });
    Object.defineProperties(plan, { clientWidth: { value: 800 }, clientHeight: { value: 400 } });
    const column = screen.getByRole('button', { name: 'Move doric_column (left)' });
    const dragFrom = { button: 0, pointerId: 1, clientX: 150, clientY: 200 };
    const dragTo = { ...dragFrom, clientX: 221, clientY: 228 };
    const pieceX = () => screen.getAllByRole('spinbutton', { name: 'Piece X' })[0];
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    fireEvent.pointerDown(column, dragFrom);
    fireEvent.pointerMove(plan, { ...dragFrom, clientX: 180 });
    fireEvent.pointerMove(plan, dragTo);
    expect(pieceX()).toHaveValue(1.25);
    expect(undo).toBeDisabled();
    fireEvent.pointerUp(plan, dragTo);
    act(() => { expect(runEditorHistoryCommand('undo', column)).toBe(true); });
    expect(pieceX()).toHaveValue(0.5);
    expect(undo).toBeDisabled();
    fireEvent.click(redo);
    expect(pieceX()).toHaveValue(1.25);
    fireEvent.keyDown(column, { key: 'ArrowRight' });
    expect(pieceX()).toHaveValue(1.5);
    fireEvent.click(undo);
    expect(pieceX()).toHaveValue(1.25);
    fireEvent.pointerDown(column, dragFrom);
    fireEvent.pointerMove(plan, dragTo);
    fireEvent.pointerCancel(plan, dragTo);
    expect(pieceX()).toHaveValue(1.25);
    expect(redo).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 90°' }));
    expect(redo).toBeDisabled();

    expect(screen.getAllByRole('spinbutton', { name: 'Piece X' })[0]).toHaveValue(1.25);
    expect(screen.getAllByRole('spinbutton', { name: 'Piece Y' })[0]).toHaveValue(1.25);
    expect(screen.getAllByRole('spinbutton', { name: 'Quarter turns' })[0]).toHaveValue(1);
    const portico = () => useEditorStore.getState().buildingKits[0].appearance!.modules.find(({ id }) => id === 'portico')!;
    expect(portico().pieces[0]).toMatchObject({ x: 0.5, y: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Apply module' }));
    expect(portico().pieces[0]).toMatchObject({ x: 1.25, y: 1.25, turn: 1 });
    fireEvent.click(undo);
    expect(portico().pieces[0]).toMatchObject({ x: 0.5, y: 1 });
    fireEvent.click(redo);
    expect(portico().pieces[0]).toMatchObject({ x: 1.25, y: 1.25, turn: 1 });
  });

  it('previews module edits before applying them to the kit history', async () => {
    const openPart = (part: import('../../../lib/buildings/kitParts').KitPart) =>
      render(<ChakraProvider theme={theme}><ResourceCatalogProvider><KitPartEditor kitId={document.id} part={part} /></ResourceCatalogProvider></ChakraProvider>);
    const list = openPart({ view: 'modules' });
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    expect(useWorkspaceStore.getState().activeTabId).toBe('kit-part:base:mediterranean:module:module');
    list.unmount();
    openPart({ view: 'module', module: 'module' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Module name' }), { target: { value: 'Gatehouse' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Width (tiles)' }), { target: { value: '3' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Module roof' }), { target: { value: 'gable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add window' }));
    const read = () => useEditorStore.getState().buildingKits[0].appearance?.modules;
    expect(await screen.findByText('Preview: 3 tiles, gable, 1 windows')).toBeInTheDocument();
    expect(read()?.[0]).toMatchObject({ width: 1, roof: { kind: 'flat' }, windows: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Apply module' }));
    expect(read()).toEqual([expect.objectContaining({
      id: 'module', name: 'Gatehouse', width: 3, roof: { kind: 'gable', ridge: 'y', rise: 1 },
      windows: [expect.objectContaining({ side: 'south' })],
    })]);
    act(() => useEditorStore.getState().undoBuildingKit(document.id));
    expect(read()?.[0]?.name).not.toBe('Gatehouse');
  });

  it('uses an authored roof profile in place of its Blender profile', () => {
    const exported = { id: 'ridge_test', points: [[-1, 0], [0, 1], [1, 0]] };
    const authored = { id: exported.id, points: [[-1, 0], [0, 2], [1, 0]] };
    const resolved = parseArchitectureKit(document.source, {
      ...manifest, profiles: [exported], profileOverrides: [authored],
    }, libraryMaterials);
    expect(resolved.profiles).toEqual([authored]);
    expect(resolved.exportedProfileIds).toEqual([exported.id]);
  });

  it('edits roof shade variation through kit history', () => {
    const { container } = show();
    fireEvent.click(screen.getByText('Roof', { exact: true }));
    const shadeInput = () => container.querySelector<HTMLInputElement>('input[aria-label="Roof shade variation (%)"]')!;
    const field = shadeInput();
    fireEvent.change(field, { target: { value: '6' } });
    fireEvent.blur(field);
    expect(useEditorStore.getState().buildingKits[0].appearance?.roof.shadeVariation).toBe(6);
    act(() => useEditorStore.getState().undoBuildingKit(document.id));
    expect(shadeInput()).toHaveValue(0);
  });

  it("edits a member's cross-section through kit history and refuses one out of range", () => {
    const { container } = show();
    fireEvent.click(screen.getByText('Members', { exact: true }));
    expect(container.querySelector('canvas[aria-label="Member cross-sections"]')).toBeTruthy();
    const thickness = () => container.querySelector<HTMLInputElement>('input[aria-label="Wall beam thickness (pixels)"]')!;
    const before = thickness().valueAsNumber;
    fireEvent.change(thickness(), { target: { value: '5' } });
    fireEvent.blur(thickness());
    expect(useEditorStore.getState().buildingKits[0].appearance?.members.wallBeam.thickness).toBe(5);
    fireEvent.change(thickness(), { target: { value: '40' } });
    fireEvent.blur(thickness());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Wall beam thickness (pixels)');
    expect(useEditorStore.getState().buildingKits[0].appearance?.members.wallBeam.thickness).toBe(5);
    act(() => useEditorStore.getState().undoBuildingKit(document.id));
    expect(thickness()).toHaveValue(before);
  });

  it('adds, edits and removes a window rule through kit history', () => {
    // Edits within 800 ms merge into one history step; each edit here is its own.
    let clock = 0;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));
    const { container } = show();
    const rules = () => useEditorStore.getState().buildingKits[0].appearance?.bays.windows ?? [];
    fireEvent.click(screen.getByText('Add window rule'));
    expect(rules()).toHaveLength(1);
    expect(rules()[0]).toMatchObject({ walls: ['front'], bays: ['middle'], storeys: [], size: 'medium' });
    fireEvent.change(container.querySelector('select[aria-label="Window size"]')!, { target: { value: 'small' } });
    fireEvent.click(screen.getByLabelText('Sides'));
    const storeys = container.querySelector<HTMLInputElement>('input[aria-label="Storeys"]')!;
    fireEvent.change(storeys, { target: { value: '0, 1' } });
    fireEvent.blur(storeys);
    expect(rules()[0]).toMatchObject({ walls: ['front', 'side'], storeys: [0, 1], size: 'small' });
    fireEvent.click(screen.getByText('Remove rule'));
    expect(rules()).toEqual([]);
    act(() => useEditorStore.getState().undoBuildingKit(document.id));
    expect(rules()).toHaveLength(1);
    now.mockRestore();
  }, 30000);

  it('previews the selected mesh and lets authors pick a manifest', async () => {
    show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Architecture piece' }), {
      target: { value: 'arched_doorway' },
    });
    expect(screen.getByText('Preview: arched_doorway')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Pieces' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }));
    await waitFor(() => expect(chooseKitManifest).toHaveBeenCalledWith('C:/project'));
  });

  it('reloads the manifest only when the kit source changes', async () => {
    vi.mocked(loadKit).mockResolvedValue(kit);
    const stop = watchBuildingKits();
    try {
      act(() => useEditorStore.getState().updateBuildingKit(document.id, { name: 'Renamed' }));
      expect(loadKit).not.toHaveBeenCalled();
      act(() =>
        useEditorStore
          .getState()
          .updateBuildingKit(document.id, { source: 'assets/kits/other/manifest.json' }),
      );
      await waitFor(() =>
        expect(useResolvedKitsStore.getState().kits[document.id]?.status).toBe('ready'),
      );
      expect(loadKit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ source: 'assets/kits/other/manifest.json' }),
        libraryMaterials,
      );
    } finally {
      stop();
    }
  });

  it('reloads every kit when the material library changes', async () => {
    vi.mocked(loadKit).mockResolvedValue(kit);
    const stop = watchBuildingKits();
    try {
      const materials = libraryMaterials.slice(1);
      act(() => useEditorStore.setState({ materials }));
      await waitFor(() => expect(loadKit).toHaveBeenCalledExactlyOnceWith(document, materials));
    } finally {
      stop();
    }
  });

  it('exports the pieces once per manifest when its Blender file is saved, and again for a save during it', async () => {
    const listeners = new Map<string, (event: unknown, payload: { relativePath: string }) => void>();
    Object.assign(window, { ipcRenderer: {
      on: (channel: string, listener: (event: unknown, payload: { relativePath: string }) => void) =>
        listeners.set(channel, listener),
      off: (channel: string) => listeners.delete(channel),
    } });
    const finishes: ((count: number) => void)[] = [];
    const exportKitPieces = vi.spyOn(fileSystem, 'exportKitPieces')
      .mockImplementation(() => new Promise((resolve) => finishes.push(resolve)));
    // Two kits on one manifest export it once.
    const twin = { ...document, id: 'base:twin', name: 'Twin' };
    useEditorStore.setState({ buildingKits: [document, twin] });
    useResolvedKitsStore.setState({
      kits: { [document.id]: { status: 'ready', kit }, [twin.id]: { status: 'ready', kit } },
      sources: { [document.id]: document.source, [twin.id]: twin.source },
      exports: {},
    });
    const stop = watchBuildingKits();
    try {
      expect(kit.blend).toBe('assets/kits/mediterranean/blender~/pieces.blend');
      const save = () => listeners.get('app:asset-changed')!(undefined, { relativePath: kit.blend! });
      act(save);
      act(save);
      expect(exportKitPieces).toHaveBeenCalledExactlyOnceWith(document.source);
      await act(async () => finishes[0](41));
      await waitFor(() => expect(exportKitPieces).toHaveBeenCalledTimes(2));
      await act(async () => finishes[1](42));
      expect(useResolvedKitsStore.getState().exports[document.source]).toEqual({ busy: false, count: 42 });
      expect(exportKitPieces).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      exportKitPieces.mockRestore();
      delete (window as { ipcRenderer?: unknown }).ipcRenderer;
    }
  });

  it('reloads a kit when the texture of one of its painted pieces is saved', async () => {
    const listeners = new Map<string, (event: unknown, payload: { relativePath: string }) => void>();
    Object.assign(window, { ipcRenderer: {
      on: (channel: string, listener: (event: unknown, payload: { relativePath: string }) => void) =>
        listeners.set(channel, listener),
      off: (channel: string) => listeners.delete(channel),
    } });
    const texture = 'assets/kits/mediterranean/painted/test_door.png';
    const painted = { ...kit, geometry: [...kit.geometry, { ...kit.geometry[0], id: 'test_door', texture }] };
    useResolvedKitsStore.setState({ kits: { [document.id]: { status: 'ready', kit: painted } } });
    vi.mocked(loadKit).mockResolvedValue(painted);
    const stop = watchBuildingKits();
    try {
      act(() => listeners.get('app:asset-changed')!(undefined, { relativePath: 'assets/kits/other/unrelated.png' }));
      expect(loadKit).not.toHaveBeenCalled();
      act(() => listeners.get('app:asset-changed')!(undefined, { relativePath: texture }));
      await waitFor(() => expect(loadKit).toHaveBeenCalledExactlyOnceWith(document, libraryMaterials));
    } finally {
      stop();
      delete (window as { ipcRenderer?: unknown }).ipcRenderer;
    }
  });

  it("exports the kit's pieces on request and shows why an export failed", async () => {
    const exportKitPieces = vi.spyOn(fileSystem, 'exportKitPieces')
      .mockRejectedValue(new Error('test_wall: a piece needs exactly one material from the library, not 2.'));
    try {
      show();
      fireEvent.click(screen.getByRole('tab', { name: 'Pieces' }));
      fireEvent.click(screen.getByRole('button', { name: 'Export again' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('test_wall: a piece needs exactly one material');
      expect(exportKitPieces).toHaveBeenCalledExactlyOnceWith(document.source);
    } finally {
      exportKitPieces.mockRestore();
    }
  });

  it("edits a boxed piece's stretch spans in the shared manifest and refuses one running backwards", async () => {
    const setPieceStretch = vi.spyOn(fileSystem, 'setPieceStretch').mockResolvedValue();
    try {
      const { container } = render(<ChakraProvider theme={theme}><ResourceCatalogProvider><KitGlobalEditor /></ResourceCatalogProvider></ChakraProvider>);
      fireEvent.change(container.querySelector('select[aria-label="Stretching piece"]')!,
        { target: { value: 'door_surround_stone' } });
      expect(container.querySelector('canvas[aria-label="door_surround_stone from the front"]')).toBeTruthy();
      expect(container.querySelector('canvas[aria-label="door_surround_stone stretched"]')).toBeTruthy();
      const field = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      expect(field('Stretch across from (pixels)')).toHaveValue(-8);
      fireEvent.change(field('Stretch across from (pixels)'), { target: { value: '-7' } });
      fireEvent.blur(field('Stretch across from (pixels)'));
      await waitFor(() => expect(setPieceStretch).toHaveBeenLastCalledWith(document.source, 'door_surround_stone',
        { x: [-7, 8], y: [3, 34] }));
      // Emptying an end drops the span along that axis.
      fireEvent.change(field('Stretch up from (pixels)'), { target: { value: '' } });
      fireEvent.blur(field('Stretch up from (pixels)'));
      await waitFor(() => expect(setPieceStretch).toHaveBeenLastCalledWith(document.source, 'door_surround_stone',
        { x: [-7, 8] }));
      fireEvent.change(field('Stretch across to (pixels)'), { target: { value: '-9' } });
      fireEvent.blur(field('Stretch across to (pixels)'));
      expect(container.querySelector('[role="alert"]')?.textContent).toBe('A span runs from low to high.');
      expect(setPieceStretch).toHaveBeenCalledTimes(2);
    } finally {
      setPieceStretch.mockRestore();
    }
  });

  it('shows why a manifest could not be read', async () => {
    useResolvedKitsStore.getState().reset();
    vi.mocked(loadKit).mockRejectedValue(new Error('File not found'));
    const stop = watchBuildingKits();
    try {
      show();
      expect(await screen.findByRole('alert')).toHaveTextContent('File not found');
    } finally {
      stop();
    }
  });
});
