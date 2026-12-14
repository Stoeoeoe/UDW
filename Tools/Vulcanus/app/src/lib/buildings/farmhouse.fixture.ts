import type { Building } from '../../types/building';

/** The example farmhouse of docs/building-editor.md, 9 × 8 tiles inside: a kitchen and a bedroom under a side gable roof. */
export const farmhouse = (): Building => ({
  formatVersion: 1,
  id: 'test:farmhouse',
  name: 'Farmhouse',
  kit: 'test:kit',
  floors: [
    {
      innerWalls: [{ x: 4, y: 1, direction: 'south', length: 6 }],
      rooms: [
        { id: 'kitchen', at: { x: 2, y: 3 }, name: 'Kitchen', floor: 'floor_tiles' },
        { id: 'bedroom', at: { x: 6, y: 3 }, name: 'Bedroom', floor: 'floor_boards' },
      ],
      openings: [
        { id: 'entrance', kind: 'door', x: 6, y: 7 },
        { id: 'window-1', kind: 'window', size: 'medium', x: 2, y: 7 },
        { id: 'window-2', kind: 'window', size: 'small', x: 5, y: 7 },
        { id: 'inner-door', kind: 'door', x: 4, y: 5 },
      ],
      footprint: [{ x: 0, y: 0, width: 9, depth: 8 }],
    },
  ],
  massing: {
    blocks: [{ id: 'main', x: 0, y: 0, width: 6, depth: 4, storeys: 1, roof: { kind: 'gable', ridge: 'x', rise: 1 } }],
    entrance: { id: 'entrance', x: 4, y: 3, side: 'south' },
    windows: [{ id: 'window-1', x: 1, y: 3, side: 'south', size: 'medium', bottom: 1.0625 }],
  },
  roof: {},
});

/** The farmhouse with an upper floor: one room under the roof, reached by stairs from the kitchen. */
export const twoStoreyFarmhouse = (): Building => {
  const ground = farmhouse();
  return {
    ...ground,
    floors: [
      { ...ground.floors[0], stairsUp: { x: 2, y: 5 } },
      {
        innerWalls: [],
        rooms: [{ id: 'loft', at: { x: 1, y: 3 }, name: 'Loft', floor: 'floor_boards' }],
        openings: [{ id: 'window-1', kind: 'window', size: 'small', x: 4, y: 7 }],
        footprint: [{ x: 0, y: 0, width: 9, depth: 8 }],
      },
    ],
    massing: { ...ground.massing!, blocks: ground.massing!.blocks.map((block) => ({ ...block, storeys: 2 })) },
  };
};
