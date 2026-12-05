import { condition, distance } from './islandConstraints';
import { registerIslandFeature } from './islandFeatureModule';
import { tileIndex } from './islandGeography';
import type { Tile } from './islandPlanningModel';
import { adjacentIslandCells, isCliffEdge } from './islandRelief';
import { createRoadNetwork, roadConnectionKey } from './islandTrailEndpoints';
import { resolveRoadStyle } from './islandRoadSurface';
import { curveRoom } from './islandRoadCurve';

export const trailFeature = registerIslandFeature({
  kind: 'trail',
  stage: 'connection',
  validateRequests(requests, canProvideLandAccess) {
    for (const {
      id,
      placement: { from, to, branches },
    } of requests) {
      const endpoints = [from, to, ...(branches ?? [])];
      if (new Set(endpoints).size !== endpoints.length)
        throw new Error(`${id} needs distinct trail endpoints.`);
      for (const endpoint of endpoints) {
        if (!canProvideLandAccess(endpoint))
          throw new Error(`${id} endpoint ${endpoint} must reference a beach or a planned site.`);
      }
    }
  },
  plan({ placement }, { landAccessFor, width: mapWidth, roadStyles }) {
    const { from, width, roadNetwork } = placement;
    const network = roadNetwork ?? createRoadNetwork(placement);
    const start = landAccessFor(from);
    if (!start) return;
    const points = new Map(
      network.anchors.map(({ id, request, site }) => [id, landAccessFor(request, site)]),
    );
    const links = network.connections.flatMap((link) => {
      const a = points.get(link.from);
      const b = points.get(link.to);
      return a && b && distance(a, b) > 0 ? [{ link, a, b }] : [];
    });
    if (!links.length || (!roadNetwork && links.length !== network.connections.length)) return;
    return {
      connections: links.map(({ a, b, link }) => {
        const style = link.style ? resolveRoadStyle(link, roadStyles.get(link.style)!) : undefined;
        return {
          from: a,
          to: [b],
          surface: 'land',
          // A styled road reserves room on both sides for its curve to swing (see curveRoom).
          width: style ? style.width + 2 * curveRoom(style.bend) : width,
          routing: style?.routing,
        };
      }),
      realize: (routes) => {
        const available = routes.filter((route) => route !== undefined);
        if (!available.length || (!roadNetwork && available.length !== links.length)) return;
        const corridor = [
          ...new Map(
            available.flatMap((route) =>
              route.corridor.map((tile) => [tileIndex(tile, mapWidth), tile] as const),
            ),
          ).values(),
        ];
        return {
          requirements: { land: corridor, water: [], dirt: corridor },
          reserve: corridor,
          instance: {
            anchor: start,
            geometry: 'line',
            footprint: [],
            clearance: [],
            corridor,
            centerline: available[0].centerline,
            roadSegments: routes.flatMap((route, i) =>
              route
                ? [
                    {
                      ...links[i].link,
                      centerline: route.centerline,
                      ...(links[i].link.style && { corridor: route.corridor }),
                    },
                  ]
                : [],
            ),
            blocksWalking: false,
          },
        };
      },
    };
  },
  assess(
    { id, count, placement },
    {
      width,
      height,
      terrain,
      landAccessFor,
      instancesFor,
      reachableFrom,
      elevation,
      slopes,
      ladders,
    },
  ) {
    const relief = { width, elevation, slopes, ladders };
    const index = (tile: Tile) => tileIndex(tile, width);
    const { from, to, branches, roadNetwork } = placement;
    const start = landAccessFor(from);
    const end = landAccessFor(to);
    const branchEnds = (branches ?? []).map((id) => landAccessFor(id));
    if (roadNetwork) {
      const instance = instancesFor(id)[0];
      if (!instance && (count.desired ?? count.allowed).min === 0) return [];
      const anchors = new Map(
        roadNetwork.anchors.map(({ id, request, site }) => [id, landAccessFor(request, site)]),
      );
      const segments = new Map(
        (instance?.roadSegments ?? []).map((segment) => [roadConnectionKey(segment), segment]),
      );
      const corridor = new Set(instance?.corridor.map(index));
      const open = start && reachableFrom(start);
      const checks = roadNetwork.connections.map((connection) => {
        const key = roadConnectionKey(connection);
        const segment = segments.get(key);
        const line = segment?.centerline;
        const a = anchors.get(connection.from);
        const b = anchors.get(connection.to);
        const valid = Boolean(
          line &&
          a &&
          b &&
          segment?.from === connection.from &&
          segment.to === connection.to &&
          segment.style === connection.style &&
          segment.width === connection.width &&
          segment.routing === connection.routing &&
          segment.coverage === connection.coverage &&
          segment.bend === connection.bend &&
          (!connection.style ||
            (segment.corridor?.every((tile) => corridor.has(index(tile))) &&
              line.every((tile) =>
                segment.corridor!.some((point) => distance(tile, point) === 0),
              ))) &&
          distance(line[0], a) === 0 &&
          distance(line[line.length - 1], b) === 0 &&
          line.every((tile, i) => {
            const cell = index(tile);
            return (
              corridor.has(cell) &&
              terrain[cell] === 2 &&
              open?.has(cell) &&
              (!i ||
                (distance(tile, line[i - 1]) === 1 &&
                  !isCliffEdge(relief, cell, index(line[i - 1]))))
            );
          }),
        );
        const name = (anchorId: string) =>
          roadNetwork.anchors.find(({ id }) => id === anchorId)!.label ?? anchorId;
        return condition(
          id,
          `road/${key}`,
          valid,
          `${name(connection.from)} → ${name(connection.to)}: ${valid ? 'road connected' : 'road could not be connected'}.`,
        );
      });
      return checks;
    }
    return instancesFor(id).map((instance) => {
      const centerline = instance.centerline ?? [];
      const open = reachableFrom(instance.anchor);
      const corridor = new Set(instance.corridor.map(index));
      const connected = new Set([index(instance.anchor)]);
      for (const cell of connected)
        for (const next of adjacentIslandCells(cell, width, height))
          if (corridor.has(next) && terrain[next] === 2 && !isCliffEdge(relief, cell, next))
            connected.add(next);
      const connects =
        start &&
        end &&
        centerline.length > 1 &&
        index(centerline[0]) === index(start) &&
        index(centerline[centerline.length - 1]) === index(end) &&
        centerline.every(
          (point, i) =>
            corridor.has(index(point)) &&
            (!i ||
              (distance(point, centerline[i - 1]) === 1 &&
                !isCliffEdge(relief, index(point), index(centerline[i - 1])))),
        );
      return condition(
        id,
        'trail-access',
        Boolean(connects) &&
          branchEnds.every((point) => point && connected.has(index(point))) &&
          instance.corridor.every((point) => open.has(index(point)) && terrain[index(point)] === 2),
        'The dirt trail connects all destinations after placing obstacles.',
      );
    });
  },
});
