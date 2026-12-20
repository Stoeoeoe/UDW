import type {
  GeographyConnection,
  GeographyRequirement,
  GeographyRoute,
  TerrainCell,
} from './islandGeography';
import type { ElementRequest, IslandDiagnostic, IslandInstance, Tile } from './islandPlanningModel';
import type { roadStyles } from './islandTrailEndpoints';
import type { IslandBuildingShape } from './islandBuildingFeature';

export type IslandFeatureKind = Exclude<ElementRequest['placement']['kind'], 'population'>;
type FeatureRequest<K extends IslandFeatureKind> = Omit<ElementRequest, 'placement'> & {
  placement: Extract<ElementRequest['placement'], { kind: K }>;
};

export interface IslandFeaturePlan {
  instance: Omit<IslandInstance, 'id' | 'request' | 'definition' | 'tags'>;
  requirements: Omit<GeographyRequirement, 'request'>;
  reserve: Tile[];
  landAccess?: Tile;
  connection?: GeographyConnection;
  /** Ground the island levels to one height for the feature, such as a pond and its margin. */
  level?: Tile[];
}

type FeatureProposal =
  | IslandFeaturePlan
  | {
      connections: GeographyConnection[];
      realize: (routes: (GeographyRoute | undefined)[]) => IslandFeaturePlan | undefined;
    };

interface FeaturePlanningContext {
  width: number;
  height: number;
  inside: (tile: Tile) => boolean;
  /** Whether no earlier placement holds or keeps clear the tile. */
  free: (tile: Tile) => boolean;
  landAccessFor: (request: string, site?: number) => Tile | undefined;
  roadStyles: ReturnType<typeof roadStyles>;
  /** The footprint and door of the building a building element places, by element definition. */
  buildingShape: (definition: string) => IslandBuildingShape;
  random: (key: string) => () => number;
}

interface FeatureValidationContext {
  width: number;
  height: number;
  terrain: TerrainCell[];
  instancesFor: (request: string) => IslandInstance[];
  landAccessFor: (request: string, site?: number) => Tile | undefined;
  reachableFrom: (anchor: Tile) => ReadonlySet<number>;
  navigableWaterFrom: (anchor: Tile) => ReadonlySet<number>;
  elevation?: readonly number[];
  slopes?: readonly number[];
  ladders?: readonly Tile[];
}

type FeatureStage = 'access' | 'connection';
export interface PreparedIslandFeature {
  stage: FeatureStage;
  plan: (
    context: FeaturePlanningContext,
    countFor: (request: ElementRequest) => number,
  ) => { requestId: string; plan: FeatureProposal }[];
  assess: (context: FeatureValidationContext) => IslandDiagnostic[];
}

export interface IslandFeatureModule<K extends IslandFeatureKind> {
  kind: K;
  providesLandAccess?: true;
  prepare: (
    requests: ElementRequest[],
    canProvideLandAccess: (id: string) => boolean,
  ) => PreparedIslandFeature;
}

export function registerIslandFeature<K extends IslandFeatureKind>(module: {
  kind: K;
  stage: FeatureStage;
  providesLandAccess?: true;
  validateRequests?: (
    requests: FeatureRequest<K>[],
    canProvideLandAccess: (id: string) => boolean,
  ) => void;
  plan: (
    request: FeatureRequest<K>,
    context: FeaturePlanningContext,
  ) => FeatureProposal | undefined;
  assess: (request: FeatureRequest<K>, context: FeatureValidationContext) => IslandDiagnostic[];
}): IslandFeatureModule<K> {
  const { kind, stage, providesLandAccess } = module;
  return {
    kind,
    providesLandAccess,
    prepare(requests, canProvideLandAccess) {
      const matching = requests.filter(
        (request): request is FeatureRequest<K> => request.placement.kind === kind,
      );
      module.validateRequests?.(matching, canProvideLandAccess);
      return {
        stage,
        plan: (context, countFor) =>
          matching.flatMap((request) => {
            if (!countFor(request)) return [];
            const plan = module.plan(request, context);
            return plan ? [{ requestId: request.id, plan }] : [];
          }),
        assess: (context) => matching.flatMap((request) => module.assess(request, context)),
      };
    },
  };
}
