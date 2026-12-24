import { ChakraProvider } from '@chakra-ui/react';
import { ResourceCatalogProvider } from '../../../hooks/ResourceCatalog';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { act, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FiHome } from 'react-icons/fi';
import manifest from '../../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import mediterranean from '../../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import { theme } from '../../../theme';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { EditorDocumentFrame } from '../../common/EditorDocumentFrame';
import { farmhouse } from '../../../lib/buildings/farmhouse.fixture';
import { parseArchitectureKit } from '../../../lib/buildings/architectureKit';
import { appearanceSchema } from '../../../lib/buildings/kitAppearance';
import { stampFeature } from '../../../lib/buildings/features';
import { libraryMaterials } from '../../../lib/buildings/materialLibrary.fixture';
import { BuildingEditor } from './BuildingEditor';
import { BuildingInspector } from './BuildingInspector';
import { MASSING_MARGIN } from './MassingCanvas';
import { PLAN_MARGIN, type PlanSelection } from './PlanCanvas';
import { planSize } from '../../../lib/buildings/plan';
import type { Building, BuildingKit } from '../../../types/building';

// jsdom has no canvas: every drawing call is a no-op.
beforeAll(() => {
  const context = new Proxy(
    {},
    { get: (_target, key) => (key === 'canvas' ? {} : () => undefined) },
  );
  HTMLCanvasElement.prototype.getContext = (() => context) as never;
  // Nor layout: the canvas fits nothing to its pane and keeps the default zoom.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
});

// A plan before its massing is authored: the plan tools edit it freely.
const start = (): Building => {
  const [ground] = farmhouse().floors;
  return {
    ...farmhouse(),
    massing: undefined,
    floors: [{ innerWalls: [], rooms: [ground.rooms[0]], openings: [ground.openings[0]], footprint: ground.footprint }],
  };
};
const building = () => useEditorStore.getState().buildings[0];
const ground = () => building().floors[0];
const cell = (x: number, y: number) =>
  ({ clientX: (x + PLAN_MARGIN) * 48 + 24, clientY: (y + PLAN_MARGIN) * 48 + 24 });

beforeEach(() => {
  const shell = start();
  useEditorStore.setState({
    buildings: [shell],
    savedBuildings: { [shell.id]: shell },
    buildingPast: {},
    buildingFuture: {},
    buildingKits: [{ formatVersion: 1, id: 'test:kit', name: 'Kit', source: 'manifest.json' }],
  });
  useResolvedKitsStore.setState({ kits: {}, sources: {} });
});
afterEach(cleanup);

const show = () =>
  render(
    <ChakraProvider theme={theme}><ResourceCatalogProvider>
      <EditorDocumentFrame
        title="Farmhouse"
        resourceId="test:farmhouse"
        icon={FiHome}
        layout="canvas"
      >
        <BuildingEditor buildingId="test:farmhouse" />
      </EditorDocumentFrame>
    </ResourceCatalogProvider></ChakraProvider>,
  );
const plan = () => screen.getByLabelText('Building plan');
const useTool = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const tap = (x: number, y: number) => {
  fireEvent.pointerDown(plan(), cell(x, y));
  fireEvent.pointerUp(plan(), cell(x, y));
};
const drag = ([fromX, fromY]: [number, number], [toX, toY]: [number, number]) => {
  fireEvent.pointerDown(plan(), cell(fromX, fromY));
  fireEvent.pointerMove(plan(), cell(toX, toY));
  fireEvent.pointerUp(plan(), cell(toX, toY));
};

describe('building editor', () => {
  it('draws a wall that splits the room in two, and undoes it', () => {
    show();
    useTool('Draw wall (W)');
    fireEvent.pointerDown(plan(), cell(4, 1));
    fireEvent.pointerMove(plan(), cell(4, 6));
    fireEvent.pointerUp(plan(), cell(4, 6));
    expect(ground().innerWalls).toEqual([{ x: 4, y: 1, direction: 'south', length: 6 }]);
    expect(ground().rooms.map((room) => room.id)).toEqual(['kitchen', 'room-1']);

    act(() => useEditorStore.getState().undoBuilding('test:farmhouse'));
    expect(ground().innerWalls).toEqual([]);
  });

  it('says why a door cannot go somewhere, and places windows in the south wall', () => {
    show();
    useTool('Door (D)');
    fireEvent.pointerMove(plan(), cell(0, 3));
    expect(screen.getByText('Only the south wall has a door to the outside.')).toBeTruthy();
    fireEvent.pointerDown(plan(), cell(0, 3));
    expect(ground().openings).toHaveLength(1);

    useTool('Window (N)');
    fireEvent.pointerDown(plan(), cell(2, 7));
    expect(ground().openings.at(-1)).toEqual({
      id: 'window-1',
      kind: 'window',
      size: 'medium',
      x: 2,
      y: 7,
    });
    expect(screen.getByRole('button', { name: 'Delete window' })).toBeTruthy();
  });

  it('asks before a resize removes something, and lists the plan problems', () => {
    show();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const width = screen.getByLabelText('Width');
    fireEvent.change(width, { target: { value: '5' } });
    fireEvent.blur(width);
    expect(confirm).toHaveBeenCalledWith('Resizing removes door entrance. Continue?');
    expect(planSize(building()).width).toBe(9);

    fireEvent.pointerDown(plan(), cell(6, 7));
    fireEvent.click(screen.getByRole('button', { name: 'Delete door' }));
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
      'The building needs an entrance: a door in the south wall.',
    );
    confirm.mockRestore();
  });

  it('grows the plan of a building with massing to a footprint painted beyond it', () => {
    const shell = { ...start(), massing: farmhouse().massing };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    const { width, depth } = planSize(building());
    fireEvent.click(screen.getByRole('button', { name: 'Paint footprint (F)' }));
    fireEvent.pointerDown(plan(), cell(-2, 3));
    fireEvent.pointerUp(plan(), cell(0, 5));
    expect(planSize(building())).toEqual({ width: width + 2, depth });
    expect(ground().footprint).toContainEqual({ x: 0, y: 3, width: 3, depth: 3 });
    // The entrance moved east with the rest of the plan; the massing did not move.
    expect(ground().openings.find(({ id }) => id === 'entrance')).toMatchObject({ x: 8, y: 7 });
    expect(building().massing).toEqual(shell.massing);
    expect(screen.queryByLabelText('Width')).toBeNull();
  });

  it('draws a tagged area, tags it, selects it again and deletes it; and tags a room', () => {
    show();
    useTool('Tag area (A)');
    fireEvent.pointerDown(plan(), cell(5, 2));
    fireEvent.pointerMove(plan(), cell(6, 4));
    fireEvent.pointerUp(plan(), cell(6, 4));
    expect(ground().areas).toEqual([{ id: 'area-1', x: 5, y: 2, width: 2, depth: 3, tags: [] }]);
    const tags = screen.getByLabelText('Furnishing tags');
    fireEvent.change(tags, { target: { value: 'fish' } });
    fireEvent.keyDown(tags, { key: 'Enter' });
    expect(ground().areas![0].tags).toEqual(['fish']);

    useTool('Select (V)');
    fireEvent.pointerDown(plan(), cell(3, 3));
    const roomTags = screen.getByLabelText('Furnishing tags');
    fireEvent.change(roomTags, { target: { value: 'grain' } });
    fireEvent.keyDown(roomTags, { key: 'Enter' });
    expect(ground().rooms[0].tags).toEqual(['grain']);
    // Selecting inside the area picks it first, then the room under it; dragging it moves it.
    tap(6, 3);
    expect(screen.getByText('Tagged area')).toBeTruthy();
    tap(6, 3);
    expect(screen.getByText('Room')).toBeTruthy();
    drag([6, 3], [4, 3]);
    expect(ground().areas![0]).toMatchObject({ x: 3, y: 2 });

    useTool('Tag area (A)');
    fireEvent.pointerDown(plan(), cell(4, 3));
    fireEvent.pointerUp(plan(), cell(4, 3));
    fireEvent.click(screen.getByRole('button', { name: 'Delete area' }));
    expect(ground().areas).toBeUndefined();
  });

  it('selects a room and renames it', () => {
    show();
    fireEvent.pointerDown(plan(), cell(3, 3));
    const name = screen.getByLabelText('Name');
    fireEvent.change(name, { target: { value: 'Hall' } });
    fireEvent.blur(name);
    expect(ground().rooms[0].name).toBe('Hall');
  });

  it('selects massing items on the exterior view and edits, adds and deletes them', () => {
    const shell = { ...start(), massing: farmhouse().massing };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    const massing = () => screen.getByLabelText('Building massing');
    // Exterior tiles, with a margin around the blocks.
    const at = (x: number, y: number) => ({ clientX: (x + MASSING_MARGIN) * 48, clientY: (y + MASSING_MARGIN) * 48 });
    fireEvent.pointerDown(massing(), at(2.5, 1.5));
    const storeys = screen.getByLabelText('Storeys');
    fireEvent.change(storeys, { target: { value: '2' } });
    fireEvent.blur(storeys);
    expect(building().massing!.blocks[0].storeys).toBe(2);

    fireEvent.pointerDown(massing(), at(4.5, 3.9));
    expect(screen.getByText('Door entrance')).toBeTruthy();
    fireEvent.pointerDown(massing(), at(1.5, 3.9));
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'large' } });
    expect(building().massing!.windows![0].size).toBe('large');

    fireEvent.click(screen.getByRole('button', { name: 'Window (N)' }));
    fireEvent.pointerDown(massing(), at(0.1, 1.5));
    expect(screen.getByText('window-2')).toBeTruthy();
    expect(building().massing!.windows![1]).toMatchObject({ x: 0, y: 1, side: 'west' });
    // Edits closer together than the history's merge window undo as one.
    const later = Date.now() + 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    fireEvent.click(screen.getByRole('button', { name: 'Delete window' }));
    expect(building().massing!.windows!.map(({ id }) => id)).toEqual(['window-1']);
    act(() => useEditorStore.getState().undoBuilding('test:farmhouse'));
    expect(building().massing!.windows!.map(({ id }) => id)).toEqual(['window-1', 'window-2']);
    clock.mockRestore();
  });

  it('moves and resizes blocks and draws holes by dragging on the massing view', () => {
    const shell = { ...start(), massing: farmhouse().massing };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    const massing = () => screen.getByLabelText('Building massing');
    const at = (x: number, y: number) => ({ clientX: (x + MASSING_MARGIN) * 48, clientY: (y + MASSING_MARGIN) * 48 });
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now += 1000);

    fireEvent.pointerDown(massing(), at(2.5, 1.5));
    fireEvent.pointerMove(massing(), at(3, 2));
    fireEvent.pointerUp(massing(), at(3.6, 1.4));
    expect(building().massing!.blocks[0]).toMatchObject({ x: 1, y: 0, width: 6 });
    // The entrance and window stand on the block's own tiles, so they move with it.
    expect(building().massing!.entrance).toMatchObject({ x: 5, y: 3 });

    fireEvent.pointerDown(massing(), at(7.1, 1.5));
    fireEvent.pointerUp(massing(), at(8, 1.5));
    expect(building().massing!.blocks[0]).toMatchObject({ x: 1, width: 7 });

    fireEvent.click(screen.getByRole('button', { name: 'Draw hole (H)' }));
    fireEvent.pointerDown(massing(), at(2.5, 1.5));
    fireEvent.pointerUp(massing(), at(3.5, 1.5));
    expect(building().massing!.holes).toEqual([{ id: 'hole-1', x: 2, y: 1, width: 2, depth: 1 }]);
    expect(screen.getByText('Delete hole')).toBeTruthy();

    act(() => useEditorStore.getState().undoBuilding('test:farmhouse'));
    act(() => useEditorStore.getState().undoBuilding('test:farmhouse'));
    expect(building().massing!.blocks[0]).toMatchObject({ x: 1, width: 6 });

    // A block drawn west of the others shifts the massing back to the origin, with what stands on it.
    fireEvent.click(screen.getByRole('button', { name: 'Draw block (B)' }));
    fireEvent.pointerDown(massing(), at(-2.5, 0.5));
    fireEvent.pointerUp(massing(), at(-1.5, 1.5));
    expect(building().massing!.blocks.map(({ x, y, width }) => [x, y, width])).toEqual([[4, 0, 6], [0, 0, 2]]);
    expect(building().massing!.entrance).toMatchObject({ x: 8, y: 3 });
    clock.mockRestore();
  });

  it('builds compound walls: a dragged yard, a gate, a reshaped corner and a wall drawn a corner at a time', () => {
    const shell = { ...start(), massing: farmhouse().massing };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    const massing = () => screen.getByLabelText('Building massing');
    const at = (x: number, y: number) => ({ clientX: (x + 0.5 + MASSING_MARGIN) * 48, clientY: (y + 0.5 + MASSING_MARGIN) * 48 });
    const click = (x: number, y: number) => {
      fireEvent.pointerDown(massing(), at(x, y));
      fireEvent.pointerUp(massing(), at(x, y));
    };
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now += 1000);
    const walls = () => building().massing!.walls!;

    fireEvent.click(screen.getByRole('button', { name: 'Draw compound wall (W)' }));
    fireEvent.pointerDown(massing(), at(0, 5));
    fireEvent.pointerMove(massing(), at(6, 7));
    fireEvent.pointerUp(massing(), at(6, 7));
    expect(walls()).toEqual([{ id: 'wall-1', closed: true,
      points: [{ x: 0, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 7 }, { x: 0, y: 7 }] }]);
    expect(screen.getByText('Delete wall')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Gate (G)' }));
    click(3, 7);
    click(0, 7);
    expect(walls()[0].gates).toEqual([{ x: 3, y: 7 }]);

    // Dragging the selected wall's corner takes its neighbours along, so the yard stays rectangular.
    fireEvent.click(screen.getByRole('button', { name: 'Select, move and resize (V)' }));
    fireEvent.pointerDown(massing(), at(6, 7));
    fireEvent.pointerMove(massing(), at(8, 8));
    fireEvent.pointerUp(massing(), at(8, 8));
    expect(walls()[0].points).toEqual([{ x: 0, y: 5 }, { x: 8, y: 5 }, { x: 8, y: 8 }, { x: 0, y: 8 }]);

    // A click starts a wall; each click adds a corner straight on from the last, and clicking the last again ends it.
    fireEvent.click(screen.getByRole('button', { name: 'Draw compound wall (W)' }));
    click(10, 0);
    click(10, 3);
    // Off the line, the corner still goes straight on along the axis the pointer is further along.
    click(13, 4);
    click(13, 3);
    expect(walls()[1]).toEqual({ id: 'wall-2', points: [{ x: 10, y: 0 }, { x: 10, y: 3 }, { x: 13, y: 3 }] });

    act(() => useEditorStore.getState().undoBuilding('test:farmhouse'));
    expect(walls()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Select, move and resize (V)' }));
    click(0, 6);

    // The selected yard's west side pushes out; a double-click on its south side adds a corner there.
    fireEvent.pointerDown(massing(), at(0, 6));
    fireEvent.pointerMove(massing(), at(-1, 6));
    fireEvent.pointerUp(massing(), at(-1, 6));
    // The yard reached west of the house, so the massing shifted back to the origin by a tile.
    expect(walls()[0].points).toEqual([{ x: 0, y: 5 }, { x: 9, y: 5 }, { x: 9, y: 8 }, { x: 0, y: 8 }]);
    expect(building().massing!.blocks[0].x).toBe(1);
    fireEvent.doubleClick(massing(), at(5, 8));
    expect(walls()[0].points).toHaveLength(5);
    fireEvent.keyDown(massing().closest('[tabindex="0"]')!, { key: 'Delete' });
    expect(walls()).toEqual([]);
    clock.mockRestore();
  });

  it('adds the outside end of a second ground floor door with the Door tool', () => {
    const plan = farmhouse();
    const ground = plan.floors[0];
    const shell = { ...plan, floors: [{ ...ground, openings: [...ground.openings, { id: 'back', kind: 'door' as const, x: 0, y: 2 }] }] };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Door (D)' }));
    fireEvent.pointerDown(screen.getByLabelText('Building massing'), { clientX: (0.1 + MASSING_MARGIN) * 48, clientY: (1.5 + MASSING_MARGIN) * 48 });
    expect(building().massing!.doors).toEqual([{ id: 'back', x: 0, y: 1, side: 'west' }]);
    expect(screen.getByText('Exterior door')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete door' }));
    expect(building().massing!.doors).toEqual([]);
  });

  it("changes the selected block's roof in the inspector", () => {
    const shell = { ...start(), massing: farmhouse().massing };
    useEditorStore.setState({ buildings: [shell], savedBuildings: { [shell.id]: shell } });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Exterior' }));
    fireEvent.pointerDown(screen.getByLabelText('Building massing'), { clientX: (2.5 + MASSING_MARGIN) * 48, clientY: (1.5 + MASSING_MARGIN) * 48 });
    fireEvent.change(screen.getByLabelText('Roof'), { target: { value: 'hip' } });
    expect(building().massing!.blocks[0].roof).toEqual({ kind: 'hip', rise: 1 });
    fireEvent.change(screen.getByLabelText('Roof'), { target: { value: 'shed-south' } });
    expect(building().massing!.blocks[0].roof).toEqual({ kind: 'shed', side: 'south', rise: 1 });
  });

  it('adds a floor above, with stairs up to it from the floor below', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Add floor' }));
    expect(building().floors).toHaveLength(2);
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
      'Ground floor needs stairs up to floor 2.',
    );

    useTool('Stairs up (S)');
    fireEvent.pointerMove(plan(), cell(2, 4));
    expect(
      screen.getByText('The top floor has no stairs up; add a floor above first.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Ground floor' }));
    fireEvent.pointerDown(plan(), cell(2, 4));
    expect(ground().stairsUp).toEqual({ x: 2, y: 4 });
    expect(screen.queryAllByRole('alert')).toEqual([]);

    // Selecting on the stairs picks them first, then the room under them; dragging them moves them.
    useTool('Select (V)');
    tap(2, 4);
    expect(screen.getByText('Stairs up')).toBeTruthy();
    tap(2, 4);
    expect(screen.getByLabelText('Name')).toBeTruthy();
    tap(2, 4);
    drag([2, 4], [3, 4]);
    expect(ground().stairsUp).toEqual({ x: 3, y: 4 });
  });

  it('drags the entrance along the south wall, and not off it', () => {
    show();
    drag([6, 7], [3, 7]);
    expect(ground().openings[0]).toMatchObject({ id: 'entrance', x: 3, y: 7 });
    drag([3, 7], [0, 4]);
    expect(ground().openings[0]).toMatchObject({ x: 3, y: 7 });
  });

  it('selects and removes features with icon buttons and deep-links to the module in the kit', () => {
    useWorkspaceStore.getState().resetWorkspace();
    const appearance = appearanceSchema.parse(mediterranean.appearance);
    const kitDoc: BuildingKit = {
      formatVersion: 1,
      id: 'base:mediterranean',
      name: 'Mediterranean',
      source: 'assets/kits/mediterranean/manifest.json',
      appearance,
    };
    const kit = { ...parseArchitectureKit(kitDoc.source, manifest, libraryMaterials), appearance };
    const module = kit.appearance.modules[0];
    const initial: Building = {
      ...start(),
      kit: kitDoc.id,
      massing: stampFeature(farmhouse().massing!, module, { id: 'porch', module: module.id, x: 1, y: 4 }),
    };
    let latest = initial;

    function Harness() {
      const [current, setCurrent] = useState(initial);
      const [selection, setSelection] = useState<PlanSelection>(null);
      return (
        <ChakraProvider theme={theme}><ResourceCatalogProvider>
          <BuildingInspector
            building={current}
            floor={0}
            kits={[kitDoc]}
            kit={kit}
            issues={[]}
            selection={selection}
            defaultFloor="stone"
            onChange={(next) => {
              latest = next;
              setCurrent(next);
            }}
            onSelect={setSelection}
          />
        </ResourceCatalogProvider></ChakraProvider>
      );
    }

    render(<Harness />);
    const row = screen.getByLabelText('Feature porch');
    const selectButton = within(row).getByRole('button', { name: 'Select feature porch' });
    expect(selectButton).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(selectButton);
    expect(selectButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(row).getByRole('button', { name: module.name }));
    expect(useWorkspaceStore.getState().activeTabId).toBe(`kit-part:${kitDoc.id}:module:${module.id}`);

    fireEvent.click(within(row).getByRole('button', { name: 'Remove feature porch' }));
    expect(latest.massing!.features).toEqual([]);
    expect(screen.queryByLabelText('Feature porch')).toBeNull();
  });
});
