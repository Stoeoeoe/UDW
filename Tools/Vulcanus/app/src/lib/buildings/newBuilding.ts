import type { Building } from '../../types/building';

/** Starts with a rectangular house with one room and a south entrance. */
export function newBuilding(
  id: string,
  name: string,
  folderPath: string,
  kit = '',
  floor = '',
): Building {
  const width = 6;
  const depth = 5;
  return {
    formatVersion: 1,
    id,
    name,
    kit,
    floors: [
      {
        innerWalls: [],
        rooms: [
          {
            id: 'room-1',
            at: { x: 1, y: 1 },
            name: 'Room',
            floor,
          },
        ],
        openings: [{ id: 'entrance', kind: 'door', x: Math.floor(width / 2), y: depth - 1 }],
        footprint: [{ x: 0, y: 0, width, depth }],
      },
    ],
    roof: {},
    folderPath,
  };
}
