import { beachFeature } from './islandBeachFeature';
import { buildingFeature } from './islandBuildingFeature';
import type { IslandFeatureKind, IslandFeatureModule } from './islandFeatureModule';
import type { ElementRequest } from './islandPlanningModel';
import { pondFeature } from './islandPondFeature';
import { trailFeature } from './islandTrailFeature';

const modules: { [K in IslandFeatureKind]: IslandFeatureModule<K> } = {
  beach: beachFeature,
  trail: trailFeature,
  pond: pondFeature,
  building: buildingFeature,
};

export function providesPlannedLandAccess({ placement }: ElementRequest): boolean {
  return placement.kind === 'population'
    ? placement.distribution.kind === 'site' || placement.distribution.kind === 'fixed'
    : modules[placement.kind].providesLandAccess === true;
}

export function prepareIslandFeatures(requests: ElementRequest[]) {
  const accessIds = new Set(requests.filter(providesPlannedLandAccess).map(({ id }) => id));
  return Object.values(modules).map((module) =>
    module.prepare(requests, (id) => accessIds.has(id)),
  );
}
