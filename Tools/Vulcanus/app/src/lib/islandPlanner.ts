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
  noiseField,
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
  adjacentIslandCells,
  buildIslandElevation,
  isCliffEdge,
  islandGroundCoverGrid,
  islandRidgeProfile,
  type IslandRelief,
} from './islandRelief';
import { generateIslandRocks } from './islandRocks';
import { decodeRockHeights } from './rockHeights';
import {
  condition,
  distance,
  evaluateIslandConstraint,
  matchesConstraintTarget,
  numericCheck,
} from './islandConstraints';
import type { IslandFeaturePlan, PreparedIslandFeature } from './islandFeatureModule';
import { prepareIslandFeatures } from './islandFeatureRegistry';
import { islandBuildingShape, type IslandBuildingShape } from './islandBuildingFeature';
import type { Building } from '../types/building';
import type { BuildingExtent } from './buildings/exteriorBake';
import {
  boundedWalkNetwork,
  connectWalkingStops,
  islandPathNetwork,
  walkingDistances,
  walkingRoutes,
} from './islandPathNetwork';
import { paintPathNetwork, selectedIslandPathStyle } from './islandPathStyles';
import { islandTextureField, paintTrailGraph } from './islandTrailGraph';
import { roadStyles } from './islandTrailEndpoints';
import {
  compileIslandGraph,
  createIslandGenerationGraph,
  type IslandGenerationNode,
} from './islandGenerationGraph';

export interface IslandPlanningResources {
  definitions: IslandElementDefinition[];
  objectIds: ReadonlySet<string>;
  entityIds: ReadonlySet<string>;
  buildings: readonly Building[];
  /** The extents the buildings' exterior bakes recorded, by building ID. */
  buildingExtents: Readonly<Record<string, BuildingExtent>>;
  /** Optional rock type IDs from the project terrain palette for validating rock landforms. */
  rockTypeIds?: ReadonlySet<string>;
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
  roadStyles: ReturnType<typeof roadStyles>;
  definitions: IslandElementDefinition[];
  /** The shapes of the buildings that building elements place, by element definition. */
  buildingShapes: ReadonlyMap<string, IslandBuildingShape>;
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
  const buildingShapes = new Map<string, IslandBuildingShape>();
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
      if (definition.placement.kind === 'trail' && definition.placement.roadStyle)
        throw new Error(`${request.id} must reference a road network definition; use ${definition.id} on a segment.`);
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
      if (definition.placement.kind === 'building') {
        const { building: buildingId } = definition.placement;
        const building = resources.buildings.find(({ id }) => id === buildingId);
        if (!building) throw new Error(`${definition.id} refers to missing building ${buildingId}.`);
        buildingShapes.set(definition.id, islandBuildingShape(building, resources.buildingExtents[buildingId]));
      }
      if (request.placement.kind === 'population' && request.placement.distribution.kind === 'site') {
        for (const { object } of request.placement.distribution.scenery ?? []) {
          if (!resources.objectIds.has(object))
            throw new Error(`${request.id} scenery refers to missing object ${object}.`);
        }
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

  const styles = roadStyles([...definitions.values()]);
  if (resources.rockTypeIds) {
    if (specification.intent.cliffRockType && !resources.rockTypeIds.has(specification.intent.cliffRockType)) {
      throw new Error(
        `Island '${specification.name}' refers to missing cliff rock type ${specification.intent.cliffRockType}.`,
      );
    }
    for (const landform of specification.intent.landforms ?? []) {
      if (!landform.enabled || landform.kind === 'ridge') continue;
      if (!resources.rockTypeIds.has(landform.rockTypeId)) {
        throw new Error(
          `Landform '${landform.name}' refers to missing rock type ${landform.rockTypeId}.`,
        );
      }
    }
  }
  const used = new Map(resolved.map(({ definition }) => [definition.id, definition]));
  for (const { request } of resolved) {
    if (request.placement.kind !== 'trail') continue;
    for (const { style } of request.placement.roadNetwork?.connections ?? []) {
      if (!style) continue;
      if (!styles.has(style)) throw new Error(`${request.id} refers to missing road style ${style}.`);
      used.set(style, definitions.get(style)!);
    }
  }
  return {
    requests: resolved,
    features: prepareIslandFeatures(resolved.map(({ request }) => request)),
    roadStyles: styles,
    definitions: [...used.values()],
    buildingShapes,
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
  relief: IslandRelief = { width },
): Set<number> {
  const seen = new Set<number>();
  const add = (cell: number) => {
    if ((terrain[cell] === 0) === water && !blocked.has(cell)) seen.add(cell);
  };
  if (start.x < 0 || start.x >= width || start.y < 0 || start.y >= height) return seen;
  add(tileIndex(start, width));
  for (const cell of seen) {
    for (const next of adjacentIslandCells(cell, width, height))
      if (!isCliffEdge(relief, cell, next)) add(next);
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

function landAccessTile(
  instance: IslandInstance,
  width: number,
  height: number,
  blocked: ReadonlySet<number>,
): Tile | undefined {
  const { anchor, footprint, blocksWalking } = instance;
  if (!blocksWalking) return anchor;
  const occupied = footprint.length ? footprint : [anchor];
  let closest: Tile | undefined;
  let nearest = Infinity;
  for (const point of occupied) {
    for (const cell of adjacentIslandCells(tileIndex(point, width), width, height)) {
      const x = cell % width;
      const y = Math.floor(cell / width);
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1 || blocked.has(cell))
        continue;
      const steps = Math.abs(x - anchor.x) + Math.abs(y - anchor.y);
      if (steps >= nearest) continue;
      closest = { x, y };
      nearest = steps;
    }
  }
  return closest;
}

function layoutAttempt(
  provenance: IslandCandidate['provenance'],
  island: ResolvedIsland,
  attempt: number,
  adapter: GeographyAdapter,
  steps: ReturnType<typeof compileIslandGraph>,
): IslandCandidate {
  const { requests: resolved, features } = island;
  const { width, height } = provenance.specification.intent;
  const index = (point: Tile) => tileIndex(point, width);
  const inside = ({ x, y }: Tile) => x > 0 && y > 0 && x < width - 1 && y < height - 1;
  const instances: IslandInstance[] = [];
  const requirements: GeographyRequirement[] = [];
  const connections: GeographyConnection[] = [];
  const completeRoutes: ((
    routes: (GeographyRoute | undefined)[],
    terrain: TerrainCell[],
  ) => void)[] = [];
  const reserved = new Set<number>();
  const footprints = new Set<number>();
  const levelled: Tile[][] = [];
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
    if (plan.level) levelled.push(plan.level);
    if (plan.landAccess) endpoints.set(requestId, [plan.landAccess]);
    add(byId.get(requestId)!, plan.instance);
  }

  function planFeatures(stage: PreparedIslandFeature['stage']) {
    const blocked = walkingBlockers(instances, width);
    for (const feature of features) {
      if (feature.stage !== stage) continue;
      const plans = feature.plan(
        {
          width,
          height,
          inside,
          free: (point) => !reserved.has(index(point)) && !footprints.has(index(point)),
          roadStyles: island.roadStyles,
          buildingShape: (definition) => island.buildingShapes.get(definition)!,
          landAccessFor: (id, site = 0) => {
            const anchor = endpoints.get(id)?.[site];
            if (!anchor) return;
            const instance = instances.filter(({ request }) => request === id)[site];
            return landAccessTile(instance, width, height, blocked);
          },
          random,
        },
        (request) => preferredCount(request, relaxed),
      );
      for (const { requestId, plan } of plans) {
        if ('realize' in plan) {
          const offset = connections.length;
          connections.push(...plan.connections);
          completeRoutes.push((routes, terrain) => {
            const group = routes.slice(offset, offset + plan.connections.length);
            const feature = plan.realize(group);
            if (!feature) return;
            addFeature(requestId, feature);
            for (const point of feature.requirements.dirt) {
              const cell = index(point);
              if (terrain[cell] !== 0) terrain[cell] = 2;
            }
          });
        } else {
          addFeature(requestId, plan);
          if (plan.connection) connections.push(plan.connection);
        }
      }
    }
  }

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

  const roadSiteMinimums = new Map<string, number>();
  for (const { request } of resolved) {
    if (request.placement.kind !== 'trail' || preferredCount(request, relaxed) === 0) continue;
    for (const { request: feature, site } of request.placement.roadNetwork?.anchors ?? [])
      roadSiteMinimums.set(feature, Math.max(roadSiteMinimums.get(feature) ?? 0, site + 1));
  }

  function planSites(sources: readonly ResolvedRequest[], density?: (tile: Tile) => number) {
    for (const source of sources) {
      const { request } = source;
      if (request.placement.kind !== 'population') continue;
      const { distribution } = request.placement;
      if (distribution.kind !== 'site' && distribution.kind !== 'fixed') continue;
      const desired = request.count.desired ?? request.count.allowed;
      const baseline =
        distribution.kind === 'site' && !relaxed
          ? desired.min +
            Math.floor(random(`site-count/${request.id}`)() * (desired.max - desired.min + 1))
          : preferredCount(request, relaxed);
      const count = Math.max(baseline, roadSiteMinimums.get(request.id) ?? 0);
      if (!count) continue;
      const proposals =
        distribution.kind === 'fixed'
          ? [distribution.at]
          : plannedSiteProposals(width, height, random(request.id));
      const ordered = density
        ? Array.from(proposals).sort((a, b) => density(b) - density(a))
        : proposals;
      const anchors: Tile[] = [];
      for (const anchor of ordered) {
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
  }

  function planConnections() {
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
  }

  function shapeTerrain(coastField: (tile: Tile) => number) {
    const blockedLand = walkingBlockers(instances, width);
    const { terrain, routes } = adapter({
      width,
      height,
      requirements,
      connections,
      blockedLand,
      random: random('geography'),
      coastField,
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
    });
    completeRoutes.forEach((complete) => complete(routes, terrain));
    const settings = provenance.specification.intent.geography;
    if (!settings) return { terrain };
    const { elevation, slopes, ladders } = buildIslandElevation({
      width,
      height,
      terrain,
      settings,
      seed: provenance.seed,
      landforms: provenance.specification.intent.landforms ?? [],
      landing: instances
        .filter(({ boat }) => boat !== undefined)
        .flatMap(({ clearance }) => clearance),
      levelled,
      routes: routes.filter(
        (route, i): route is GeographyRoute => route !== undefined && connections[i].surface !== 'water',
      ),
      // Keep the island's relief field stable while retrying site locations for the same seed.
      random: randomStream(provenance.seed, '0/elevation'),
    });
    return { terrain, elevation, slopes, ladders };
  }

  function scatter(
    sources: readonly ResolvedRequest[],
    terrain: TerrainCell[],
    elevation?: number[],
    densityField?: (tile: Tile) => number,
    encounterGround?: { blocked: ReadonlySet<number>; distances: ReturnType<typeof walkingDistances> },
  ) {
    const geographyReserved = new Set(reserved);
    const settings = provenance.specification.intent.geography;
    const ground =
      settings &&
      elevation &&
      islandGroundCoverGrid(width, height, elevation, settings, provenance.seed);
    for (const source of sources) {
      const { request, definition, constraints } = source;
      if (request.placement.kind !== 'population' || definition.placement.kind !== 'population')
        continue;
      const { distribution, preferredGround } = request.placement;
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
      if (preferredGround || densityField || elevation) {
        const pondPoints = instances
          .filter(({ outline }) => outline?.length)
          .flatMap(({ outline }) => outline!);
        const maxElev = elevation
          ? Math.max(1, elevation.reduce((best, value) => Math.max(best, value), 0))
          : 1;
        const prefersRock = preferredGround === 'rock';
        const tieNoise = randomStream(provenance.seed, `${attempt}/edge-bias/${request.id}`);
        const edgeJitter = new Map<number, number>();
        for (const tile of proposals) edgeJitter.set(index(tile), (tieNoise() - 0.5) * 0.26);
        const edgeAffinity = (tile: Tile) => {
          if (!elevation) return 0;
          const level = elevation[index(tile)];
          if (level < 0) return 0;
          let bonus = edgeJitter.get(index(tile)) ?? 0;
          if (prefersRock) {
            bonus += 0.28 * (level / maxElev);
          } else {
            // Flora hugs sheltered cliff bases and pond banks while thinning on exposed high ridges.
            let nearCliff = 0;
            for (let dy = -2; dy <= 2; dy++) {
              for (let dx = -2; dx <= 2; dx++) {
                const nx = tile.x + dx;
                const ny = tile.y + dy;
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                if (elevation[ny * width + nx] > level) {
                  const d = Math.hypot(dx, dy);
                  if (d <= 1.1) nearCliff = Math.max(nearCliff, 0.3);
                  else if (d <= 2.1) nearCliff = Math.max(nearCliff, 0.16);
                }
              }
            }
            bonus += nearCliff;
            if (pondPoints.length) {
              let minPond = Infinity;
              for (const point of pondPoints) {
                const d = Math.hypot(tile.x + 0.5 - point.x, tile.y + 0.5 - point.y);
                if (d < minPond) minPond = d;
              }
              if (minPond < 4) bonus += (1 - minPond / 4) * 0.34;
            }
            bonus += 0.12 * (1 - level / maxElev);
          }
          return Math.max(-0.15, Math.min(0.55, bonus));
        };
        const score = (tile: Tile) =>
          Number(preferredGround !== undefined && ground![index(tile)] === preferredGround) +
          (densityField?.(tile) ?? 0) +
          edgeAffinity(tile);
        proposals.sort((a, b) => score(b) - score(a));
      }
      const stepsByAnchor = new Map<string, ReadonlyMap<number, number>>();
      let placed = 0;
      for (const point of proposals) {
        if (placed >= count) break;
        if (encounterGround) {
          if (square(point, Math.max(definition.placement.clearance, definition.placement.footprint - 1))
            .some((tile) => encounterGround.blocked.has(index(tile)))) continue;
          const roots = instances.filter((instance) => instance.request === request.id);
          const connected = constraints.every((constraint) => {
            if (constraint.kind !== 'reachable' || !constraint.hopRange) return true;
            const { min, max } = constraint.hopRange;
            const targets = [...roots, ...instances.filter((instance) => matchesConstraintTarget(instance, constraint.target))];
            return targets.some(({ anchor, id }) => {
              const key = `${id}/${max}`;
              if (!stepsByAnchor.has(key)) stepsByAnchor.set(key, encounterGround.distances(anchor, max));
              const steps = stepsByAnchor.get(key)!.get(index(point));
              return steps !== undefined && steps >= min;
            });
          });
          if (!connected) continue;
        }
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
  }
  // Walking encounters choose a location on the finished island, so adding a bandit does not reshape the coast or cliffs.
  const walkingScatter = resolved.filter(({ request, definition, constraints }) =>
    request.placement.kind === 'population' &&
    request.placement.distribution.kind === 'random' &&
    definition.placement.kind === 'population' && !definition.placement.blocksWalking &&
    constraints.some((constraint) => constraint.kind === 'reachable' && constraint.hopRange),
  );
  const ordinaryScatter = resolved.filter((source) => !walkingScatter.includes(source));
  const fields = new Map<string, (tile: Tile) => number>();
  const seeds = new Map<string, number>();
  const terrains = new Map<string, ReturnType<typeof shapeTerrain>>();
  const placements = new Map<string, PlannedLayout>();
  const networks = new Map<string, ReturnType<typeof islandPathNetwork>['routes']>();
  const surfaces = new Map<string, (candidate: IslandCandidate) => void>();
  const graph = provenance.specification.intent.trailGraph;
  const style = graph ? undefined : selectedIslandPathStyle(provenance);
  const siteRequests = new Set(
    steps.flatMap(({ node }) => (node.kind === 'site' ? [node.request] : [])),
  );
  const evaluate = {
    inputs(node) {
      seeds.set(node.id, provenance.seed);
    },
    landing() {
      planFeatures('access');
    },
    sites() {
      planSites(resolved.filter(({ request }) => !siteRequests.has(request.id)));
    },
    site(node, inputs) {
      planSites([byId.get(node.request)!], fields.get(inputs.density));
    },
    connections() {
      planConnections();
    },
    noise(node, inputs) {
      const stream = randomStream(
        seeds.get(inputs.attributes)!,
        node.offset ? `${attempt}/geography/${node.offset}` : `${attempt}/geography`,
      );
      // Match the base adapter's stream after its two radius samples.
      stream();
      stream();
      fields.set(node.id, noiseField(width, height, node.scale, stream));
    },
    texture(node) {
      fields.set(node.id, islandTextureField(node.mask, width, height));
    },
    geography(node, inputs) {
      terrains.set(node.id, shapeTerrain(fields.get(inputs.field)!));
    },
    scatter(node, inputs) {
      const { terrain, elevation, slopes, ladders } = terrains.get(inputs.terrain)!;
      const density = fields.get(inputs.density);
      scatter(ordinaryScatter, terrain, elevation, density);
      const rocks =
        elevation && slopes && provenance.specification.intent.landforms?.some(
          (entry) => entry.enabled && entry.kind !== 'ridge',
        )
          ? generateIslandRocks({
              width,
              height,
              terrain,
              elevation,
              slopes,
              instances,
              landforms: provenance.specification.intent.landforms,
              seed: provenance.seed,
            })
          : undefined;
      if (walkingScatter.length) {
        const blocked = new Set<number>();
        if (rocks?.rockHeights) {
          const { cellsPerTile } = rocks.rockHeights;
          const heights = decodeRockHeights(rocks.rockHeights, width, height, provenance.specification.id);
          const middle = Math.floor(cellsPerTile / 2);
          for (let y = 0; y < height; y++) {
            const rockRow = (height - 1 - y) * cellsPerTile + middle;
            for (let x = 0; x < width; x++) {
              if (heights[rockRow * width * cellsPerTile + x * cellsPerTile + middle] > 0)
                blocked.add(y * width + x);
            }
          }
        }
        for (const piece of rocks?.rockPieces ?? []) {
          for (let y = Math.max(0, Math.floor(piece.y - piece.radius)); y < Math.min(height, Math.ceil(piece.y + piece.radius)); y++) {
            for (let x = Math.max(0, Math.floor(piece.x - piece.radius)); x < Math.min(width, Math.ceil(piece.x + piece.radius)); x++) {
              if (Math.hypot(x + 0.5 - piece.x, y + 0.5 - piece.y) <= piece.radius) blocked.add(y * width + x);
            }
          }
        }
        const distances = walkingDistances({ width, height, terrain, elevation, slopes, ladders, instances }, blocked);
        scatter(walkingScatter, terrain, elevation, density, { blocked, distances });
      }
      placements.set(node.id, {
        provenance,
        attempt,
        width,
        height,
        terrain,
        ...(elevation && { elevation, slopes, ladders }),
        ...(rocks?.rockHeights && rocks.rockTypes && {
          rockHeights: rocks.rockHeights,
          rockTypes: rocks.rockTypes,
        }),
        ...(rocks?.rockVegetation && { rockVegetation: rocks.rockVegetation }),
        ...(rocks?.rockPieces && { rockPieces: rocks.rockPieces }),
        instances,
        requirements,
      });
    },
    routes(node, inputs) {
      networks.set(
        node.id,
        graph || style
          ? islandPathNetwork(placements.get(inputs.placements)!, style === 'winding').routes
          : [],
      );
    },
    trail(node, inputs) {
      const routes = networks.get(inputs.routes)!;
      surfaces.set(node.id, (candidate) => {
        if (graph) paintTrailGraph(candidate, graph, routes);
        else if (style) paintPathNetwork(candidate, routes, style);
      });
    },
    output(_node, inputs) {
      const candidate = assessLayout(placements.get(inputs.placements)!, island);
      if (inputs.surface && (graph || style)) {
        candidate.terrain = [...candidate.terrain];
        surfaces.get(inputs.surface)!(candidate);
      }
      return candidate;
    },
  } satisfies {
    [K in IslandGenerationNode['kind']]: (
      node: IslandGenerationNode & { kind: K },
      inputs: Record<string, string>,
    ) => IslandCandidate | void;
  };
  for (const { node, inputs } of steps) {
    const run = evaluate[node.kind] as (
      node: IslandGenerationNode,
      inputs: Record<string, string>,
    ) => IslandCandidate | void;
    const result = run(node, inputs);
    if (result) return result;
  }
  throw new Error('Island graph did not produce a candidate.');
}

function assessLayout(
  layout: PlannedLayout,
  { requests: resolved, features }: ResolvedIsland,
): IslandCandidate {
  const { width, height, instances, terrain, elevation, slopes, ladders, requirements } = layout;
  const { seed, specification } = layout.provenance;
  const settings = specification.intent.geography;
  const ground =
    settings && elevation && islandGroundCoverGrid(width, height, elevation, settings, seed);
  const index = (point: Tile) => tileIndex(point, width);
  const extent = (instance: IslandInstance) =>
    instance.footprint.length ? instance.footprint : [instance.anchor];
  const diagnostics: IslandDiagnostic[] = [];
  for (const landform of specification.intent.landforms ?? []) {
    if (!landform.enabled) continue;
    if (landform.kind === 'ridge') {
      const profile = islandRidgeProfile(landform, width, height, seed);
      const peak = elevation!.reduce(
        (highest, level, cell) => profile(cell) >= 0.8 ? Math.max(highest, level) : highest,
        0,
      );
      diagnostics.push(numericCheck(
        {
          id: `landform/${landform.id}/height`,
          request: landform.id,
          message: `${landform.name} reaches elevation ${peak} of its preferred ${landform.height}.`,
        },
        peak,
        { allowed: { min: 0, max: settings!.relief }, desired: { min: landform.height, max: settings!.relief } },
      ));
    } else if (landform.kind === 'rockMass') {
      const hasRock = Boolean(layout.rockTypes?.ids.includes(landform.rockTypeId));
      diagnostics.push(
        condition(
          landform.id,
          `landform/${landform.id}/rock`,
          hasRock,
          hasRock
            ? `${landform.name} placed ${landform.rockTypeId} rock.`
            : `${landform.name} found no open land for ${landform.rockTypeId} rock.`,
        ),
      );
    } else {
      const placed = (layout.rockPieces ?? []).filter((piece) =>
        piece.id.startsWith(`${landform.id}-`),
      ).length;
      diagnostics.push(
        numericCheck(
          {
            id: `landform/${landform.id}/pieces`,
            request: landform.id,
            message: `${landform.name} placed ${placed} ${landform.shape}${placed === 1 ? '' : 's'}.`,
          },
          placed,
          { allowed: { min: 0, max: landform.count.max }, desired: landform.count },
        ),
      );
    }
  }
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
      reachability.set(key, traverse(anchor, terrain, width, height, blocked, false, layout));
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
    if (request.placement.kind === 'population' && request.placement.preferredGround) {
      const preferred = request.placement.preferredGround;
      const matches = subjects.filter(({ anchor }) => ground![index(anchor)] === preferred).length;
      diagnostics.push(
        numericCheck(
          {
            id: 'preferred-ground',
            request: request.id,
            message: `${matches}/${subjects.length} on preferred ground (${preferred.replace('-', ' ')}).`,
          },
          matches,
          {
            allowed: { min: 0, max: subjects.length },
            desired: { min: subjects.length, max: subjects.length },
          },
        ),
      );
    }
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
  const landAccessFor = (id: string, site = 0) => {
    const instance = instancesFor(id)[site];
    return instance && landAccessTile(instance, width, height, blocked);
  };
  for (const feature of features) {
    diagnostics.push(
      ...feature.assess({
        width,
        height,
        terrain,
        elevation,
        slopes,
        ladders,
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
  const { curated, ...layout } = candidate;
  const { provenance } = layout;
  const resolved = resolve(provenance.specification, {
    ...catalogs,
    definitions: provenance.definitions,
  });
  const checked = assessLayout(layout, resolved);
  return { ...checked, curated: curated && checked.status === 'valid' };
}

export function generateIslandCandidates(
  source: IslandSpecification,
  resources: IslandPlanningResources,
  seeds: number[],
  options: { budget?: number; geography?: GeographyAdapter } = {},
): IslandCandidate[] {
  const specification = islandSpecificationSchema.parse(source);
  const steps = compileIslandGraph(
    specification.intent.generationGraph ?? createIslandGenerationGraph(),
  );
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
  const { definitions } = resolved;
  const statusRank = { valid: 0, incomplete: 1, invalid: 2 };
  const compare = (a: IslandCandidate, b: IslandCandidate) =>
    statusRank[a.status] - statusRank[b.status] ||
    a.diagnostics.filter(({ outcome }) => outcome === 'violated').length -
      b.diagnostics.filter(({ outcome }) => outcome === 'violated').length ||
    a.penalty - b.penalty;
  return seeds
    .map((seed) => {
      const provenance = { seed, budget, revision: 1 as const, specification, definitions };
      let best = layoutAttempt(
        provenance,
        resolved,
        0,
        options.geography ?? generateGeography,
        steps,
      );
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
          steps,
        );
        if (compare(next, best) < 0) best = next;
      }
      return best;
    })
    .sort(compare);
}
