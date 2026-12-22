import { ChakraProvider } from '@chakra-ui/react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { theme } from '../../../theme';
import { runEditorHistoryCommand, useEditorStore } from '../../../store/useEditorStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BuildingKit } from '../../../types/building';
import { kitPartDocument, type KitPart } from '../../../lib/buildings/kitParts';
import { KitPartEditor } from './KitPartEditor';

const document: BuildingKit = {
  formatVersion: 1, id: 'base:test', name: 'Test kit', source: '',
  roomKinds: [{ id: 'hall', name: 'Hall', rules: [{ id: 'beds', tag: 'bed', count: [1, 2] }] }],
};
const kinds = () => useEditorStore.getState().buildingKits[0].roomKinds!;

beforeEach(() => {
  useEditorStore.setState({
    buildingKits: [document], savedBuildingKits: { [document.id]: document }, buildingKitPast: {}, buildingKitFuture: {},
    objects: [], buildings: [], tagDefinitions: [],
  });
  useWorkspaceStore.setState({ tabs: [], activeTabId: null });
});

afterEach(cleanup);

const show = (part: KitPart) => render(
  <ChakraProvider theme={theme}><KitPartEditor kitId={document.id} part={part} /></ChakraProvider>,
);

it('lists the room kinds, opens one, and adds a room kind in its own tab', () => {
  show({ view: 'rooms' });
  expect(screen.getByText('bed ×1–2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hall' }));
  expect(useWorkspaceStore.getState().activeTabId).toBe('kit-part:base:test:room:hall');
  fireEvent.click(screen.getByRole('button', { name: 'Add room kind' }));
  expect(kinds().map(({ id }) => id)).toEqual(['hall', 'room']);
  expect(useWorkspaceStore.getState().activeTabId).toBe('kit-part:base:test:room:room');
});

it('adds, edits and removes a rule, undone through the kit history from the part tab', () => {
  let clock = 0;
  const now = Date.now;
  Date.now = () => (clock += 1000);
  try {
    const { unmount } = show({ view: 'room', room: 'hall' });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(kinds()[0].rules.map(({ id }) => id)).toEqual(['beds', 'rule']);
    expect(useWorkspaceStore.getState().activeTabId).toBe('kit-part:base:test:room:hall:rule');
    unmount();
    show({ view: 'room-rule', room: 'hall', rule: 'rule' });
    const most = screen.getByLabelText('Most');
    fireEvent.change(most, { target: { value: '3' } });
    fireEvent.blur(most);
    expect(kinds()[0].rules[1].count).toEqual([1, 3]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule' }));
    expect(screen.getByText('Removed from the kit')).toBeTruthy();
    // The global Undo in the rule's tab undoes on its kit.
    useWorkspaceStore.getState().openDocument(kitPartDocument(useEditorStore.getState().buildingKits[0],
      { view: 'room-rule', room: 'hall', rule: 'rule' }));
    act(() => void runEditorHistoryCommand('undo'));
    expect(kinds()[0].rules[1].count).toEqual([1, 3]);
  } finally {
    Date.now = now;
  }
});

it("shows the objects a rule chooses from and opens one, and says when none carries the tag", () => {
  useEditorStore.setState({ objects: [
    { formatVersion: 1, id: 'base:bed_oak', name: 'Oak bed', tags: ['bed'], tilesetId: 'base:interior', tiles: [{ x: 0, y: 0, tileIndex: 0 }] },
  ] });
  show({ view: 'room-rule', room: 'hall', rule: 'beds' });
  fireEvent.click(screen.getByRole('button', { name: /Oak bed/ }));
  expect(useWorkspaceStore.getState().activeTabId).toBe('object:base:bed_oak');
  cleanup();
  useEditorStore.setState({ objects: [] });
  show({ view: 'room-rule', room: 'hall', rule: 'beds' });
  expect(screen.getByText('No object is tagged bed, so the rule places nothing.')).toBeTruthy();
});

it('offers tags from objects for placement and from the kit’s buildings, rooms and areas for restrictions', () => {
  useEditorStore.setState({
    objects: [
      { formatVersion: 1, id: 'base:bed_oak', name: 'Oak bed', tags: ['bed'], tilesetId: 'base:interior', tiles: [{ x: 0, y: 0, tileIndex: 0 }] },
    ],
    buildings: [{
      formatVersion: 1, id: 'base:fisher', name: 'Fisher cottage', kit: document.id, tags: ['coastal'], roof: {},
      floors: [{
        innerWalls: [], openings: [], footprint: [{ x: 0, y: 0, width: 8, depth: 6 }],
        rooms: [{ id: 'hall', at: { x: 2, y: 2 }, name: 'Hall', kind: 'hall', floor: 'base:wood', tags: ['family'] }],
        areas: [{ id: 'fish', x: 2, y: 2, width: 2, depth: 2, tags: ['fish'] }],
      }],
    }],
    tagDefinitions: [{ id: 'luxurious', description: 'Uses the ornate finish' }],
  });
  show({ view: 'room-rule', room: 'hall', rule: 'beds' });
  const context = within(screen.getByRole('combobox', { name: 'Only in rooms or areas tagged' }));
  expect(context.getByRole('option', { name: /fish.*1 area/ })).toBeInTheDocument();
  expect(context.getByRole('option', { name: /family.*1 room/ })).toBeInTheDocument();
  expect(context.getByRole('option', { name: /coastal.*1 building/ })).toBeInTheDocument();
  expect(context.getByRole('option', { name: /luxurious.*Uses the ornate finish/ })).toBeInTheDocument();
  expect(context.queryByRole('option', { name: /^bed\b/ })).not.toBeInTheDocument();
  const objects = within(screen.getByRole('combobox', { name: 'Objects tagged' }));
  expect(objects.getByRole('option', { name: /bed.*1 object/ })).toBeInTheDocument();
  expect(objects.queryByRole('option', { name: /^fish\b/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Only in rooms or areas tagged' }), { target: { value: 'fish' } });
  expect(kinds()[0].rules[0].onlyIn).toBe('fish');
});
