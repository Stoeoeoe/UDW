import type { Building } from '../../types/building';

/** A small Mediterranean house: one room under a front gable, with a door and a small window on its south wall. */
export const terraceHouse = (): Building => ({
  formatVersion: 1,
  id: 'test:terrace-house',
  name: 'Terrace House',
  kit: 'test:mediterranean',
  floors: [
    {
      innerWalls: [],
      rooms: [{ id: 'room', at: { x: 2, y: 2 }, name: 'Room', floor: 'base:limestone_paving' }],
      openings: [
        { id: 'entrance', kind: 'door', x: 3, y: 4 },
        { id: 'front-window', kind: 'window', size: 'small', x: 1, y: 4 },
      ],
      footprint: [{ x: 0, y: 0, width: 6, depth: 5 }],
    },
  ],
  massing: {
    blocks: [{ id: 'main', x: 0, y: 0, width: 4, depth: 2, storeys: 1, roof: { kind: 'gable', ridge: 'y', rise: 1.25 } }],
    entrance: { id: 'entrance', x: 2, y: 1, side: 'south' },
    windows: [{ id: 'front-window', x: 1, y: 1, side: 'south', size: 'small', bottom: 1.4375 }],
  },
  roof: {},
});

/** The terrace house with a low storage wing to the east under a shed roof, through a passage door. */
export const terraceHouseWing = (): Building => {
  const house = terraceHouse();
  const [floor] = house.floors;
  return {
    ...house,
    id: 'test:terrace-house-wing',
    name: 'Terrace House Wing',
    floors: [{
      innerWalls: [{ x: 5, y: 1, direction: 'south', length: 1 }],
      rooms: [...floor.rooms, { id: 'storage', at: { x: 7, y: 1 }, name: 'Storage', floor: 'base:wood_floor' }],
      openings: [
        ...floor.openings,
        { id: 'wing-window', kind: 'window', size: 'small', x: 7, y: 2 },
        { id: 'wing-passage', kind: 'door', x: 5, y: 1 },
      ],
      footprint: [{ x: 0, y: 0, width: 6, depth: 5 }, { x: 5, y: 0, width: 5, depth: 3 }],
    }],
    massing: {
      ...house.massing!,
      blocks: [...house.massing!.blocks,
        { id: 'wing', x: 4, y: 0, width: 2, depth: 1, storeys: 1, height: 2, roof: { kind: 'shed', side: 'east', rise: 0.75 } }],
      windows: [...house.massing!.windows!,
        { id: 'wing-window', x: 5, y: 0, side: 'south', size: 'small', bottom: 0.875 }],
    },
  };
};
