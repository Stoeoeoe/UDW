import type {
  ElementRequest,
  IslandElementDefinition,
  RoadConnection,
  RoadNetwork,
} from './islandPlanningModel';

type TrailPlacement = Extract<ElementRequest['placement'], { kind: 'trail' }>;

export const roadEndpointPair = ({ from, to }: RoadConnection) => [from, to].sort().join('/');
export const roadConnectionKey = (link: RoadConnection) => link.id ?? roadEndpointPair(link);

export function roadStyles(definitions: IslandElementDefinition[]) {
  return new Map(
    definitions.flatMap(({ id, name, placement }) =>
      placement.kind === 'trail' && placement.roadStyle
        ? [[id, { name, ...placement.roadStyle }] as const]
        : [],
    ),
  );
}

export function roadAnchorId(network: RoadNetwork, request: string, site: number) {
  const base = site ? `${request}-${site + 1}` : request;
  let id = base;
  for (let suffix = 2; network.anchors.some((anchor) => anchor.id === id); suffix++)
    id = `${base}-${suffix}`;
  return id;
}

export function createRoadNetwork(placement: TrailPlacement): RoadNetwork {
  const anchors = [placement.from, ...trailDestinations(placement)]
    .filter(Boolean)
    .map((request) => ({ id: request, request, site: 0 }));
  return {
    anchors,
    connections: placement.from
      ? anchors.slice(1).map(({ id }) => ({ from: placement.from, to: id }))
      : [],
  };
}

export function layOutRoadNetwork(
  network: RoadNetwork,
  entrance: string,
  pattern: 'direct' | 'hub' | 'chain',
  hub: string,
): RoadNetwork {
  const stops = network.anchors.filter(({ id }) => id !== entrance);
  const ordered =
    pattern === 'hub'
      ? [hub, ...stops.map(({ id }) => id).filter((id) => id !== hub)]
      : stops.map(({ id }) => id);
  const existing = new Map(network.connections.map((link) => [roadEndpointPair(link), link]));
  const connections = ordered.map((to, i) => {
    const from =
      i === 0 || pattern === 'direct' ? entrance : pattern === 'hub' ? hub : ordered[i - 1];
    const previous = existing.get(roadEndpointPair({ from, to }));
    return { ...previous, from, to, position: undefined };
  });
  const anchors = network.anchors.map((anchor) => {
    const i = ordered.indexOf(anchor.id);
    const isEntrance = anchor.id === entrance;
    const isHub = pattern === 'hub' && anchor.id === hub;
    const column = isEntrance
      ? 0
      : pattern === 'chain'
        ? i + 1
        : isHub || pattern === 'direct'
          ? 1
          : 2;
    const row = isEntrance || isHub || pattern === 'chain' ? 0 : i - (pattern === 'hub' ? 1 : 0);
    return {
      ...anchor,
      kind: isHub ? ('hub' as const) : undefined,
      position: { x: column * 430, y: row * 126 },
    };
  });
  return { anchors, connections };
}

export function syncRoadNetwork(placement: TrailPlacement): TrailPlacement {
  const existing = placement.roadNetwork;
  if (!existing) return placement;
  const bound = new Set([placement.from, ...trailDestinations(placement)].filter(Boolean));
  const anchors = existing.anchors.filter(({ request }) => bound.has(request));
  const ids = new Set(anchors.map(({ id }) => id));
  const next: RoadNetwork = {
    anchors,
    connections: existing.connections.filter(
      ({ from, to }) => (!from || ids.has(from)) && (!to || ids.has(to)),
    ),
  };
  for (const request of bound)
    if (
      !anchors.some(
        (anchor) => anchor.request === request && (request !== placement.from || anchor.site === 0),
      )
    )
      anchors.push({ id: roadAnchorId(next, request, 0), request, site: 0 });
  return { ...placement, roadNetwork: next };
}

export function removeRoadSelection(
  placement: TrailPlacement,
  network: RoadNetwork,
  selectedAnchors: ReadonlySet<string>,
  selectedRoads: ReadonlySet<string>,
): TrailPlacement {
  const anchors = network.anchors.filter(
    ({ id, request, site }) =>
      !selectedAnchors.has(id) || (request === placement.from && site === 0),
  );
  const remaining = new Set(anchors.map(({ id }) => id));
  const bound = new Set(anchors.map(({ request }) => request));
  let next = placement;
  for (const destination of trailDestinations(placement))
    if (!bound.has(destination)) next = removeTrailDestination(next, destination);
  return {
    ...next,
    roadNetwork: {
      anchors,
      connections: network.connections
        .filter((link) => {
          const key = roadConnectionKey(link);
          return (
            (!link.from || remaining.has(link.from)) &&
            (!link.to || remaining.has(link.to)) &&
            !selectedRoads.has(key)
          );
        })
        .map((link) => {
          const key = roadConnectionKey(link);
          if (!link.id) return link;
          return {
            ...link,
            from: selectedRoads.has(`${key}:from`) ? '' : link.from,
            to: selectedRoads.has(`${key}:to`) ? '' : link.to,
          };
        }),
    },
  };
}

export function trailDestinations({ to, branches }: TrailPlacement) {
  return [to, ...(branches ?? [])];
}

export function removeTrailDestination(placement: TrailPlacement, id: string): TrailPlacement {
  const [to = '', ...branches] = trailDestinations(placement).filter(
    (destination) => destination !== id,
  );
  const next = { ...placement, to };
  if (branches.length) next.branches = branches;
  else delete next.branches;
  return next;
}
