import {
  islandCandidateSchema,
  islandElementSchema,
  islandPlacementGeometry,
  islandSpecificationSchema,
  type Constraint,
  type ElementRequest,
  type IslandCandidate,
  type IslandDiagnostic,
  type IslandElementDefinition,
  type IslandInstance,
  type IslandSpecification,
  type Preference,
  type Tile,
} from './islandPlanningModel';
import {
  generateGeography,
  randomStream,
  tileIndex,
  walkingBlockers,
  type GeographyAdapter,
  type GeographyConnection,
  type GeographyRequirement,
  type GeographyRoute,
  type TerrainCell,
} from './islandGeography';
import {
  condition,
  distance,
  evaluateIslandConstraint,
  matchesConstraintTarget,
  numericCheck,
} from './islandConstraints';
import type { IslandFeaturePlan, PreparedIslandFeature } from './islandFeatureModule';
import { prepareIslandFeatures } from './islandFeatureRegistry';
import {
  boundedWalkNetwork,
  connectWalkingStops,
  islandPathNetwork,
  walkingRoutes,
} from './islandPathNetwork';
import { paintPathNetwork, selectedIslandPathStyle } from './islandPathStyles';

export interface IslandPlanningResources {
  definitions: IslandElementDefinition[];
  objectIds: ReadonlySet<string>;
  entityIds: ReadonlySet<string>;
}

interface ResolvedRequest {
  request: ElementRequest;
  definition: IslandElementDefinition;
  tags: string[];
  constraints: Constraint[];
}

interface ResolvedIsland {
  requests: ResolvedRequest[];
  features: PreparedIslandFeature[];
}

function validateBounds(bounds: Preference, label: string, integer = false) {
  const { allowed, desired } = bounds;
  if (
    allowed.min > allowed.max ||
    (desired &&
      (desired.min > desired.max || desired.min < allowed.min || desired.max > allowed.max)) ||
    (integer &&
      [allowed.min, allowed.max, desired?.min ?? 0, desired?.max ?? 0].some(
        (value) => !Number.isInteger(value),
      ))
  ) {
    throw new Error(`${label} needs an ordered desired range inside its permitted range.`);
  }
}

function resolve(
  specification: IslandSpecification,
  resources: IslandPlanningResources,
): ResolvedIsland {
  const definitions = new Map<string, IslandElementDefinition>();
  for (const source of resources.definitions) {
    const definition = islandElementSchema.parse(source);
    if (definitions.has(definition.id))
      throw new Error(`Duplicate element definition ${definition.id}.`);
    definitions.set(definition.id, definition);
  }
  const ids = new Set(specification.intent.requests.map(({ id }) => id));
  if (ids.size !== specification.intent.requests.length)
    throw new Error('Request IDs must be unique.');
  const resolved = specification.intent.requests
    .map((request) => {
      const definition = definitions.get(request.definition);
      if (!definition)
        throw new Error(`${request.id} refers to missing definition ${request.definition}.`);
      if (definition.placement.kind !== request.placement.kind)
        throw new Error(
          `${request.id} must use the ${definition.placement.kind} placement of ${definition.id}.`,
        );
      validateBounds(request.count, `${request.id} count`, true);
      const single =
        request.placement.kind !== 'population' || request.placement.distribution.kind === 'fixed';
      const maxCount = single ? 1 : 512;
      if (request.count.allowed.max > maxCount) {
        const placement =
          request.placement.kind === 'population' ? 'fixed tile' : request.placement.kind;
        throw new Error(
          single
            ? `${request.id}: ${placement} supports at most one instance per request.`
            : `${request.id}: quantity supports at most ${maxCount} instances per request.`,
        );
      }
      if (definition.placement.kind === 'population' && definition.placement.asset) {
        const { kind, id } = definition.placement.asset;
        const catalog = kind === 'object' ? resources.objectIds : resources.entityIds;
        if (!catalog.has(id)) throw new Error(`${definition.id} refers to missing ${kind} ${id}.`);
      }
      const constraints = [...(definition.constraints ?? []), ...(request.constraints ?? [])];
      if (new Set(constraints.map(({ id }) => id)).size !== constraints.length)
        throw new Error(
          `${request.id} has duplicate constraint IDs. Definition constraints cannot be overridden.`,
        );
      for (const constraint of constraints) {
        if ('bounds' in constraint)
          validateBounds(constraint.bounds, `${request.id}/${constraint.id}`);
        if (
          constraint.kind === 'reachable' &&
          constraint.hopRange &&
          constraint.hopRange.min > constraint.hopRange.max
        )
          throw new Error(`${request.id}/${constraint.id}: minimum network hop exceeds maximum.`);
        if (
          'target' in constraint &&
          'request' in constraint.target &&
          !ids.has(constraint.target.request)
        )
          throw new Error(
            `${request.id}/${constraint.id} refers to missing request ${constraint.target.request}.`,
          );
      }
      return {
        request,
        definition,
        constraints,
        tags: [...new Set([...definition.tags, ...(request.tags ?? [])])],
      };
    })
    .sort((a, b) => a.request.id.localeCompare(b.request.id, 'en'));

  return {
    requests: resolved,
    features: prepareIslandFeatures(resolved.map(({ request }) => request)),
  };
}

function square(anchor: Tile, radius: number): Tile[] {
  const tiles: Tile[] = [];
  for (let y = anchor.y - radius; y <= anchor.y + radius; y++) {
    for (let x = anchor.x - radius; x <= anchor.x + radius; x++) tiles.push({ x, y });
  }
  return tiles;
}

function traverse(
  start: Tile,
  terrain: TerrainCell[],
  width: number,
  height: number,
  blocked: ReadonlySet<number>,
  water = false,
): Set<number> {
  const seen = new Set<number>();
  const add = (x: number, y: number) => {
    const index = y * width + x;
    if (
      x >= 0 &&
      y >= 0 &&
      x < width &&
      y < height &&
      (terrain[index] === 0) === water &&
      !blocked.has(index)
    )
      seen.add(index);
  };
  add(start.x, start.y);
  for (const index of seen) {
    const x = index % width;
    const y = Math.floor(index / width);
    add(x + 1, y);
    add(x - 1, y);
    add(x, y + 1);
    add(x, y - 1);
  }
  return seen;
}

type Distribution = Extract<ElementRequest['placement'], { kind: 'population' }>['distribution'];
type Scatter = Extract<Distribution, { kind: 'random' | 'clustered' }>;
type ScatterOrders = Record<
  Scatter['kind'],
  (domain: Tile[], random: () => number, input: Scatter) => Tile[]
>;

function shuffle(domain: Tile[], random: () => number): Tile[] {
  const result = [...domain];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function* plannedSiteProposals(width: number, height: number, random: () => number) {
  const minX = width * 0.32;
  const minY = height * 0.48;
  const spanX = width * 0.36;
  const spanY = height * 0.23;
  const first = {
    x: Math.floor(minX + random() * spanX),
    y: Math.floor(minY + random() * spanY),
  };
  yield first;

  const remaining: Tile[] = [];
  for (let y = Math.floor(minY); y < Math.ceil(minY + spanY); y++) {
    for (let x = Math.floor(minX); x < Math.ceil(minX + spanX); x++) {
      if (x !== first.x || y !== first.y) remaining.push({ x, y });
    }
  }
  yield* shuffle(remaining, random);
}

export const islandScatterOrders: ScatterOrders = {
  random: shuffle,
  clustered: (domain, random, input) => {
    if (input.kind !== 'clustered') throw new Error('Expected a clustered distribution.');
    const shuffled = shuffle(domain, random);
    const centers = shuffled.slice(0, 3);
    return shuffled.filter((point) =>
      centers.some((center) => distance(point, center) <= input.radius),
    );
  },
};

function preferredCount({ count }: ElementRequest, relaxed: boolean) {
  return relaxed ? count.allowed.min : (count.desired ?? count.allowed).min;
}

function landDomain(
  terrain: TerrainCell[],
  width: number,
  height: number,
  reserved: ReadonlySet<number>,
  { footprint, clearance }: Extract<IslandElementDefinition['placement'], { kind: 'population' }>,
): Tile[] {
  const index = (point: Tile) => tileIndex(point, width);
  const radius = Math.max(0, footprint - 1);
  return terrain.flatMap((cell, i) => {
    if (!cell) return [];
    const anchor = { x: i % width, y: Math.floor(i / width) };
    if (
      anchor.x - radius <= 0 ||
      anchor.y - radius <= 0 ||
      anchor.x + radius >= width - 1 ||
      anchor.y + radius >= height - 1
    )
      return [];
    const onLand = square(anchor, Math.max(radius, clearance)).every(
      ({ x, y }) =>
        x > 0 && y > 0 && x < width - 1 && y < height - 1 && terrain[y * width + x] !== 0,
    );
    return onLand && square(anchor, radius).every((point) => !reserved.has(index(point)))
      ? [anchor]
      : [];
  });
}

type PlannedLayout = Omit<IslandCandidate, 'diagnostics' | 'status' | 'penalty' | 'curated'>;

function layoutAttempt(
  provenance: IslandCandidate['provenance'],
  island: ResolvedIsland,
  attempt: number,
  adapter: GeographyAdapter,
): IslandCandidate {
  const { requests: resolved, features } = island;
  const { width, height } = provenance.specification.intent;
  const index = (point: Tile) => tileIndex(point, width);
  const inside = ({ x, y }: Tile) => x > 0 && y > 0 && x < width - 1 && y < height - 1;
  const instances: IslandInstance[] = [];
  const requirements: GeographyRequirement[] = [];
  const connections: GeographyConnection[] = [];
  const completeRoutes = new Map<number, (route: GeographyRoute) => void>();
  const reserved = new Set<number>();
  const footprints = new Set<number>();
  const walking = new Set<number>();
  const relaxed = attempt > 0 && attempt >= Math.ceil(provenance.budget / 2);
  const random = (key: string) => randomStream(provenance.seed, `${attempt}/${key}`);
  const add = (
    source: ResolvedRequest,
    instance: Omit<IslandInstance, 'id' | 'request' | 'definition' | 'tags'>,
  ) => {
    const request = source.request.id;
    instances.push({
      ...instance,
      request,
      id: `${request}/${instances.filter((entry) => entry.request === request).length}`,
      definition: source.definition.id,
      tags: source.tags,
    });
  };
  const endpoints = new Map<string, Tile[]>();
  const byId = new Map(resolved.map((source) => [source.request.id, source]));
  function addFeature(requestId: string, plan: IslandFeaturePlan) {
    requirements.push({ request: requestId, ...plan.requirements });
    plan.reserve.forEach((point) => reserved.add(index(point)));
    if (plan.landAccess) endpoints.set(requestId, [plan.landAccess]);
    add(byId.get(requestId)!, plan.instance);
  }

  function planFeatures(stage: PreparedIslandFeature['stage']) {
    for (const feature of features) {
      if (feature.stage !== stage) continue;
      const plans = feature.plan(
        { width, height, inside, landAccessFor: (id) => endpoints.get(id)?.[0], random },
        (request) => preferredCount(request, relaxed),
      );
      for (const { requestId, plan } of plans) {
        if ('realize' in plan)
          completeRoutes.set(connections.length, (route) =>
            addFeature(requestId, plan.realize(route)),
          );
        else addFeature(requestId, plan);
        if (plan.connection) connections.push(plan.connection);
      }
    }
  }
  planFeatures('access');

  function addPopulation(source: ResolvedRequest, anchor: Tile) {
    const placement = source.definition.placement;
    if (placement.kind !== 'population') throw new Error('Expected a population definition.');
    const footprint = placement.footprint ? square(anchor, placement.footprint - 1) : [];
    const clearance = placement.clearance ? square(anchor, placement.clearance) : [];
    const extent = footprint.length ? footprint : [anchor];
    if (
      [...extent, ...clearance].some((point) => !inside(point) || footprints.has(index(point))) ||
      extent.some(
        (point) =>
          reserved.has(index(point)) || (placement.blocksWalking && walking.has(index(point))),
      )
    )
      return false;
    extent.forEach((point) => footprints.add(index(point)));
    clearance.forEach((point) => reserved.add(index(point)));
    add(source, {
      anchor,
      footprint,
      clearance,
      geometry: 'point',
      corridor: [],
      blocksWalking: placement.blocksWalking,
    });
    return true;
  }

  for (const source of resolved) {
    const { request } = source;
    if (request.placement.kind !== 'population') continue;
    const { distribution } = request.placement;
    if (distribution.kind !== 'site' && distribution.kind !== 'fixed') continue;
    const desired = request.count.desired ?? request.count.allowed;
    const count =
      distribution.kind === 'site' && !relaxed
        ? desired.min +
          Math.floor(random(`site-count/${request.id}`)() * (desired.max - desired.min + 1))
        : preferredCount(request, relaxed);
    if (!count) continue;
    const proposals =
      distribution.kind === 'fixed'
        ? [distribution.at]
        : plannedSiteProposals(width, height, random(request.id));
    const anchors: Tile[] = [];
    for (const anchor of proposals) {
      if (!addPopulation(source, anchor)) continue;
      const site = instances[instances.length - 1];
      anchors.push(anchor);
      requirements.push({
        request: request.id,
        land: [anchor, ...site.footprint, ...site.clearance],
        water: [],
        dirt: [],
      });
      if (anchors.length === count) break;
    }
    if (anchors.length) endpoints.set(request.id, anchors);
  }

  // Preplanned endpoints can shape terrain. Relationships involving scattered placements
  // still use the finished layout in the existing constraint evaluator.
  for (const { request, constraints } of resolved) {
    const anchors = endpoints.get(request.id);
    if (!anchors) continue;
    for (const constraint of constraints) {
      if (constraint.kind !== 'reachable') continue;
      const { target } = constraint;
      const targets = instances
        .filter((instance) => matchesConstraintTarget(instance, target))
        .map(({ anchor }) => anchor);
      if (constraint.hopRange) {
        const { links } = connectWalkingStops(
          anchors,
          targets,
          { min: 0, max: constraint.hopRange.max },
          (from, to) => Math.abs(from.x - to.x) + Math.abs(from.y - to.y),
        );
        for (const { from, to } of links)
          connections.push({ from, to: [to], surface: 'land', width: 1 });
        continue;
      }
      for (const from of anchors) {
        const to = targets.filter(({ x, y }) => x !== from.x || y !== from.y);
        if (to.length) connections.push({ from, to, surface: 'land', width: 1 });
      }
    }
  }
  planFeatures('connection');

  const blockedLand = walkingBlockers(instances, width);
  const { terrain, routes } = adapter({
    width,
    height,
    requirements,
    connections,
    blockedLand,
    random: random('geography'),
  });
  if (
    routes.length !== connections.length ||
    terrain.length !== width * height ||
    terrain.some((cell) => cell !== 0 && cell !== 1 && cell !== 2)
  )
    throw new Error('The geography adapter returned an invalid layout.');
  routes.forEach((route, i) => {
    if (!route) return;
    if (connections[i].surface !== 'water')
      route.centerline.forEach((point) => walking.add(index(point)));
    completeRoutes.get(i)?.(route);
  });
  const geographyReserved = new Set(reserved);
  for (const source of resolved) {
    const { request, definition, constraints } = source;
    if (request.placement.kind !== 'population' || definition.placement.kind !== 'population')
      continue;
    const { distribution } = request.placement;
    if (distribution.kind === 'fixed' || distribution.kind === 'site') continue;
    const domain = landDomain(terrain, width, height, geographyReserved, definition.placement);
    const density = constraints.find((constraint) => constraint.kind === 'density');
    const desiredDensity =
      density &&
      (relaxed ? density.bounds.allowed : (density.bounds.desired ?? density.bounds.allowed));
    const maximum = (
      relaxed ? request.count.allowed : (request.count.desired ?? request.count.allowed)
    ).max;
    const count = Math.min(
      maximum,
      Math.max(
        preferredCount(request, relaxed),
        Math.ceil((desiredDensity?.min ?? 0) * domain.length),
      ),
    );
    const proposals = islandScatterOrders[distribution.kind](
      domain,
      random(request.id),
      distribution,
    );
    let placed = 0;
    for (const point of proposals) {
      if (placed >= count) break;
      const fits = constraints.every((constraint) => {
        if (constraint.kind !== 'separation') return true;
        const { target, bounds } = constraint;
        const separation = relaxed ? bounds.allowed.min : (bounds.desired ?? bounds.allowed).min;
        return instances.every(
          (instance) =>
            !('request' in target
              ? instance.request === target.request
              : instance.tags.includes(target.tag)) ||
            distance(point, instance.anchor) >= separation,
        );
      });
      if (fits && addPopulation(source, point)) placed++;
    }
  }
  return assessLayout(
    { provenance, attempt, width, height, terrain, instances, requirements },
    island,
  );
}

function assessLayout(
  layout: PlannedLayout,
  { requests: resolved, features }: ResolvedIsland,
): IslandCandidate {
  const { width, height, instances, terrain, requirements } = layout;
  const index = (point: Tile) => tileIndex(point, width);
  const extent = (instance: IslandInstance) =>
    instance.footprint.length ? instance.footprint : [instance.anchor];
  const diagnostics: IslandDiagnostic[] = [];
  const occupied = new Set<number>();
  const clearanceOwners = new Map<number, Set<string>>();
  for (const { id, clearance } of instances) {
    for (const cell of clearance) {
      const key = index(cell);
      if (!clearanceOwners.has(key)) clearanceOwners.set(key, new Set());
      clearanceOwners.get(key)!.add(id);
    }
  }
  const plannedRequests = new Set(requirements.map(({ request }) => request));
  const geographyReserved = new Set(
    instances.flatMap((instance) => {
      if (!plannedRequests.has(instance.request)) return [];
      return (instance.geometry === 'line' ? instance.corridor : instance.clearance).map(index);
    }),
  );
  const blocked = walkingBlockers(instances, width);
  const walk = walkingRoutes(layout);
  const reachability = new Map<number, ReadonlySet<number>>();
  const reachableFrom = (anchor: Tile) => {
    const key = index(anchor);
    if (!reachability.has(key))
      reachability.set(key, traverse(anchor, terrain, width, height, blocked));
    return reachability.get(key)!;
  };
  const requestIds = new Set(resolved.map(({ request }) => request.id));
  if (
    instances.some(({ request }) => !requestIds.has(request)) ||
    requirements.some(({ request }) => !requestIds.has(request))
  ) {
    throw new Error('Candidate geometry refers to an unknown request.');
  }
  for (const { request, definition, constraints, tags } of resolved) {
    const subjects = instances.filter((instance) => instance.request === request.id);
    diagnostics.push(
      numericCheck(
        {
          id: 'count',
          request: request.id,
          message: 'Placed instances',
        },
        subjects.length,
        request.count,
      ),
    );
    for (const subject of subjects) {
      const placement = definition.placement;
      const correctType =
        subject.definition === definition.id &&
        subject.geometry === islandPlacementGeometry[placement.kind] &&
        subject.tags.length === tags.length &&
        tags.every((tag) => subject.tags.includes(tag));
      let fits = correctType;
      if (placement.kind === 'population') {
        const expectedFootprint = placement.footprint
          ? square(subject.anchor, placement.footprint - 1)
          : [];
        const expectedClearance = placement.clearance
          ? square(subject.anchor, placement.clearance)
          : [];
        const sameTiles = (a: Tile[], b: Tile[]) =>
          a.length === b.length && a.every((point, i) => point.x === b[i].x && point.y === b[i].y);
        fits =
          fits &&
          placement.blocksWalking === subject.blocksWalking &&
          sameTiles(subject.footprint, expectedFootprint) &&
          sameTiles(subject.clearance, expectedClearance) &&
          [...extent(subject), ...subject.clearance].every(
            (point) => terrain[index(point)] !== 0 && !occupied.has(index(point)),
          ) &&
          extent(subject).every((point) => {
            const owners = clearanceOwners.get(index(point));
            return !owners || (owners.size === 1 && owners.has(subject.id));
          });
        extent(subject).forEach((point) => occupied.add(index(point)));
      }
      if (!fits)
        diagnostics.push(
          condition(
            request.id,
            subject.id,
            false,
            'Placement violates its definition, footprint or clearance.',
          ),
        );
    }
    const eligibleArea =
      definition.placement.kind === 'population' &&
      constraints.some(({ kind }) => kind === 'density')
        ? landDomain(terrain, width, height, geographyReserved, definition.placement).length
        : 0;
    for (const constraint of constraints) {
      if (constraint.kind === 'reachable' && constraint.hopRange) {
        const { hopRange, target } = constraint;
        const roots = instances.filter((instance) => matchesConstraintTarget(instance, target));
        const { unreachable } = boundedWalkNetwork(
          subjects.map(({ anchor }) => anchor),
          roots.map(({ anchor }) => anchor),
          hopRange,
          walk,
        );
        diagnostics.push(
          condition(
            request.id,
            constraint.id,
            !unreachable.length,
            `${subjects.length - unreachable.length}/${subjects.length} connected with hops of ${hopRange.min}–${hopRange.max} walking tiles.`,
          ),
        );
        continue;
      }
      diagnostics.push(
        evaluateIslandConstraint(request.id, constraint, {
          eligibleArea,
          instances,
          width,
          reachableFrom,
        }),
      );
    }
  }
  for (const requirement of requirements) {
    diagnostics.push(
      condition(
        requirement.request,
        'terrain',
        requirement.land.every((point) => terrain[index(point)] !== 0) &&
          requirement.water.every((point) => terrain[index(point)] === 0) &&
          requirement.dirt.every((point) => terrain[index(point)] === 2),
        'Terrain meets the planned land, water and dirt requirements.',
      ),
    );
  }
  const instancesFor = (id: string) => instances.filter(({ request }) => request === id);
  const landAccessFor = (id: string) => instancesFor(id)[0]?.anchor;
  for (const feature of features) {
    diagnostics.push(
      ...feature.assess({
        width,
        height,
        terrain,
        instancesFor,
        landAccessFor,
        reachableFrom,
        navigableWaterFrom: (anchor) => traverse(anchor, terrain, width, height, new Set(), true),
      }),
    );
  }
  const status = diagnostics.some(({ outcome }) => outcome === 'violated')
    ? 'invalid'
    : diagnostics.some(({ outcome }) => outcome === 'deferred')
      ? 'incomplete'
      : 'valid';
  return {
    ...layout,
    diagnostics,
    status,
    penalty: diagnostics.reduce((total, report) => total + report.penalty, 0),
    curated: false,
  };
}

export function validateIslandCandidate(
  source: IslandCandidate,
  catalogs: Omit<IslandPlanningResources, 'definitions'>,
): IslandCandidate {
  const candidate = islandCandidateSchema.parse(source);
  const { provenance, attempt, width, height, terrain, instances, requirements, curated } =
    candidate;
  const resolved = resolve(provenance.specification, {
    ...catalogs,
    definitions: provenance.definitions,
  });
  const checked = assessLayout(
    { provenance, attempt, width, height, terrain, instances, requirements },
    resolved,
  );
  return { ...checked, curated: curated && checked.status === 'valid' };
}

export function generateIslandCandidates(
  source: IslandSpecification,
  resources: IslandPlanningResources,
  seeds: number[],
  options: { budget?: number; geography?: GeographyAdapter } = {},
): IslandCandidate[] {
  const specification = islandSpecificationSchema.parse(source);
  const budget = options.budget ?? 6;
  if (!Number.isInteger(budget) || budget < 1 || budget > 32)
    throw new Error('Attempt budget must be 1–32.');
  if (
    !seeds.length ||
    seeds.length > 8 ||
    seeds.some((seed) => !Number.isInteger(seed) || seed < 0 || seed > 4294967295)
  )
    throw new Error('Supply one to eight unsigned 32-bit seeds.');
  const resolved = resolve(specification, resources);
  const definitions = [
    ...new Map(resolved.requests.map(({ definition }) => [definition.id, definition])).values(),
  ];
  const statusRank = { valid: 0, incomplete: 1, invalid: 2 };
  const compare = (a: IslandCandidate, b: IslandCandidate) =>
    statusRank[a.status] - statusRank[b.status] ||
    a.diagnostics.filter(({ outcome }) => outcome === 'violated').length -
      b.diagnostics.filter(({ outcome }) => outcome === 'violated').length ||
    a.penalty - b.penalty;
  return seeds
    .map((seed) => {
      const provenance = { seed, budget, revision: 1 as const, specification, definitions };
      let best = layoutAttempt(provenance, resolved, 0, options.geography ?? generateGeography);
      for (
        let attempt = 1;
        attempt < budget && (best.status !== 'valid' || best.penalty > 0);
        attempt++
      ) {
        const next = layoutAttempt(
          provenance,
          resolved,
          attempt,
          options.geography ?? generateGeography,
        );
        if (compare(next, best) < 0) best = next;
      }
      const style = selectedIslandPathStyle(provenance);
      if (style) {
        best = { ...best, terrain: [...best.terrain] };
        paintPathNetwork(best, islandPathNetwork(best, style === 'winding').routes, style);
      }
      return best;
    })
    .sort(compare);
}
