import { condition, distance } from './islandConstraints';
import { registerIslandFeature } from './islandFeatureModule';
import { tileIndex } from './islandGeography';
import type { Tile } from './islandPlanningModel';

export const trailFeature = registerIslandFeature({
  kind: 'trail',
  stage: 'connection',
  validateRequests(requests, canProvideLandAccess) {
    for (const {
      id,
      placement: { from, to },
    } of requests) {
      if (from === to) throw new Error(`${id} needs distinct trail endpoints.`);
      for (const endpoint of [from, to]) {
        if (!canProvideLandAccess(endpoint))
          throw new Error(`${id} endpoint ${endpoint} must reference a beach or a planned site.`);
      }
    }
  },
  plan({ placement: { from, to, width } }, { landAccessFor }) {
    const start = landAccessFor(from);
    const end = landAccessFor(to);
    if (!start || !end) return;
    if (start.x === end.x && start.y === end.y) return;
    return {
      connection: { from: start, to: [end], surface: 'dirt', width },
      realize: ({ centerline, corridor }) => ({
        requirements: { land: corridor, water: [], dirt: corridor },
        reserve: corridor,
        instance: {
          anchor: start,
          geometry: 'line',
          footprint: [],
          clearance: [],
          corridor,
          centerline,
          blocksWalking: false,
        },
      }),
    };
  },
  assess(
    { id, placement: { from, to } },
    { width, terrain, landAccessFor, instancesFor, reachableFrom },
  ) {
    const index = (tile: Tile) => tileIndex(tile, width);
    const start = landAccessFor(from);
    const end = landAccessFor(to);
    return instancesFor(id).map((instance) => {
      const centerline = instance.centerline ?? [];
      const open = reachableFrom(instance.anchor);
      const corridor = new Set(instance.corridor.map(index));
      const connects =
        start &&
        end &&
        centerline.length > 1 &&
        index(centerline[0]) === index(start) &&
        index(centerline[centerline.length - 1]) === index(end) &&
        centerline.every(
          (point, i) =>
            corridor.has(index(point)) && (!i || distance(point, centerline[i - 1]) === 1),
        );
      return condition(
        id,
        'trail-access',
        Boolean(connects) &&
          instance.corridor.every((point) => open.has(index(point)) && terrain[index(point)] === 2),
        'The dirt trail connects both endpoints after placing obstacles.',
      );
    });
  },
});
