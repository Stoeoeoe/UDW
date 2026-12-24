import { expect, it } from 'vitest';
import type { BuildingKit } from '../../types/building';
import {
  kitPartDocument, kitPartKey, kitPartName, kitPartNodes, parseKitPartKey, ruleLabel, withoutRoomKind, withoutRoomRule,
  withRoomKind, withRoomRule, type KitPart,
} from './kitParts';

const kit: BuildingKit = {
  formatVersion: 1, id: 'base:test', name: 'Test kit', source: '',
  roomKinds: [{ id: 'hall', name: 'Hall', rules: [{ id: 'beds', tag: 'bed', count: [1, 2], spread: true }] }],
};

it('names every part by a key it reads back, and refuses keys no part has', () => {
  const parts: KitPart[] = [
    { view: 'pieces' }, { view: 'piece', piece: 'doric_column' },
    { view: 'modules' }, { view: 'module', module: 'portico' },
    { view: 'interior-settings' }, { view: 'rooms' }, { view: 'room', room: 'hall' },
    { view: 'room-rule', room: 'hall', rule: 'beds' },
  ];
  for (const part of parts) expect(parseKitPartKey(kitPartKey(part))).toEqual(part);
  expect(parseKitPartKey('roof')).toBeUndefined();
  expect(parseKitPartKey('room:a:b:c')).toBeUndefined();
});

it('names parts live from the kit and shares the kit save unit', () => {
  expect(ruleLabel(kit.roomKinds![0].rules[0])).toBe('bed ×1–2');
  expect(kitPartName(kit, { view: 'room-rule', room: 'hall', rule: 'beds' })).toBe('Hall › bed ×1–2');
  expect(kitPartName(kit, { view: 'room', room: 'kitchen' })).toBeUndefined();
  expect(kitPartDocument(kit, { view: 'room', room: 'hall' })).toEqual({
    kind: 'kit-part', kitId: 'base:test', part: { view: 'room', room: 'hall' }, label: 'Test kit › Hall',
    saveUnitId: 'building-kit:base:test',
  });
});

it('lists Interior with its settings and room kinds, each holding its rules, plus Modules and Pieces', () => {
  const [interior, modules, pieces] = kitPartNodes(kit, {
    status: 'ready',
    kit: { geometry: [{ id: 'doric_column' }] } as never,
  });
  expect(interior.document).toBeUndefined();
  expect(interior.children!.map(({ label }) => label)).toEqual(['Settings', 'Rooms']);
  const [hall] = interior.children![1].children!;
  expect(hall.label).toBe('Hall');
  expect(hall.children!.map(({ label, document }) => [label, document?.kind])).toEqual([['bed ×1–2', 'kit-part']]);
  expect(modules.label).toBe('Modules');
  expect(pieces.label).toBe('Pieces');
  expect(pieces.children!.map(({ label, document }) => [label, document?.kind])).toEqual([['doric_column', 'kit-part']]);
});

it('adds and removes room kinds and rules under free IDs', () => {
  const { kinds, room } = withRoomKind(kit.roomKinds!);
  expect(room).toEqual({ id: 'room', name: 'Room', rules: [] });
  const { kinds: ruled, rule } = withRoomRule(kinds, 'hall', 'chair');
  expect(rule).toEqual({ id: 'rule', tag: 'chair', count: [1, 1] });
  expect(ruled[0].rules.map(({ id }) => id)).toEqual(['beds', 'rule']);
  expect(withoutRoomRule(ruled, 'hall', 'beds')[0].rules).toEqual([rule]);
  expect(withoutRoomKind(ruled, 'room').map(({ id }) => id)).toEqual(['hall']);
  expect(() => withRoomRule(kinds, 'kitchen', 'chair')).toThrow('The kit has no room kind kitchen.');
});
