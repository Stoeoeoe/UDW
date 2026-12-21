import { useTerrainStore } from '../store/useTerrainStore';
import type { RockType } from './rockTypes';

/** A rock type for tests, shaped as the base game's limestone. */
export const TEST_ROCK_TYPE: RockType = {
  id: 'test:rock',
  name: 'Test rock',
  layerHeight: 0.75,
  ledge: 0.45,
  layerWander: 0.5,
  warp: 0.4,
  crags: 0.15,
  ramp: ['#46484c', '#70726c', '#9c9a8a', '#c4bea6', '#e6dec4'],
  outline: '#28282c',
  detail: 'assets/terrain/TestRockDetail.png',
};

/** Loads a terrain palette that lists only `TEST_ROCK_TYPE`, as the rock reads its type from the palette. */
export function loadTestRockType() {
  useTerrainStore.setState({
    palette: { id: 'test:terrain', surfaces: [], transitions: [], edgeWidth: 0, edgeRoughness: 0, rockTypes: [TEST_ROCK_TYPE] },
  });
}
