import { ChakraProvider } from '@chakra-ui/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FiHome } from 'react-icons/fi';
import { theme } from '../../../theme';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { EditorDocumentFrame } from '../../common/EditorDocumentFrame';
import { farmhouse } from '../../../lib/buildings/farmhouse.fixture';
import { BuildingEditor } from './BuildingEditor';
import type { Building } from '../../../types/building';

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
    floors: [{ innerWalls: [], rooms: [ground.rooms[0]], openings: [ground.openings[0]] }],
  };
};
const building = () => useEditorStore.getState().buildings[0];
const ground = () => building().floors[0];
const cell = (x: number, y: number) => ({ clientX: x * 48 + 24, clientY: y * 48 + 24 });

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
    <ChakraProvider theme={theme}>
      <EditorDocumentFrame
        title="Farmhouse"
        resourceId="test:farmhouse"
        icon={FiHome}
        layout="canvas"
      >
        <BuildingEditor buildingId="test:farmhouse" />
      </EditorDocumentFrame>
    </ChakraProvider>,
  );
const plan = () => screen.getByLabelText('Building plan');
const useTool = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));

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
    expect(building().width).toBe(9);

    fireEvent.pointerDown(plan(), cell(6, 7));
    fireEvent.click(screen.getByRole('button', { name: 'Delete door' }));
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
      'The building needs an entrance: a door in the south wall.',
    );
    confirm.mockRestore();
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
    // Exterior tiles, with one tile of margin around the blocks.
    const at = (x: number, y: number) => ({ clientX: (x + 1) * 48, clientY: (y + 1) * 48 });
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
    const at = (x: number, y: number) => ({ clientX: (x + 1) * 48, clientY: (y + 1) * 48 });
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
    fireEvent.pointerDown(screen.getByLabelText('Building massing'), { clientX: 1.1 * 48, clientY: 2.5 * 48 });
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
    fireEvent.pointerDown(screen.getByLabelText('Building massing'), { clientX: 3.5 * 48, clientY: 2.5 * 48 });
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
  });
});
