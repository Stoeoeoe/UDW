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
  blockWidth: 1.5,
  blockHeight: 1,
  plants: 0,
  plantSize: 1,
  plantTrail: 1,
  plantGathering: 0.8,
  smallRockPlants: 0.2,
  scrub: 0,
  scrubSize: 1,
  lichen: 0,
  waterline: 0,
  waterlineColor: '#2c3a34',
  saltLine: 0,
  lichenColor: '#9aa668',
  droppings: 0,
  droppingSize: 1,
  droppingOpacity: 0.55,
  stains: 0,
  stainColor: '#f2ecd8',
  droppingColor: '#f4f3ea',
  groundGrowth: 5,
  plantRamp: ['#1f2d16', '#36491c', '#566b28', '#83933c'],
  scrubRamp: ['#343a26', '#5f6b3c', '#8d9858', '#bcc07c'],
  ramp: ['#46484c', '#70726c', '#9c9a8a', '#c4bea6', '#e6dec4'],
  outline: '#28282c',
  detail: 'assets/terrain/TestRockDetail.png',
};

/** A second rock type for tests, with taller, narrower-ledged layers and its own colours. */
export const TEST_TALL_ROCK_TYPE: RockType = {
  ...TEST_ROCK_TYPE,
  id: 'test:tall-rock',
  name: 'Tall test rock',
  layerHeight: 1.5,
  ledge: 0.2,
  ramp: ['#4a2420', '#7a3a2c', '#a4553a', '#c87a52', '#e8a878'],
  outline: '#2a1210',
};

/** Loads a terrain palette that lists the test rock types, as the rock reads its types from the palette. */
export function loadTestRockTypes() {
  useTerrainStore.setState({
    palette: {
      id: 'test:terrain', surfaces: [], transitions: [], edgeWidth: 0, edgeRoughness: 0,
      rockTypes: [TEST_ROCK_TYPE, TEST_TALL_ROCK_TYPE],
    },
  });
}

/** Each cell's rock type for `heights`: `id` wherever a cell has a rock height, as the Mountain brush leaves it. */
export function rockTypesFor(heights: readonly number[], id = TEST_ROCK_TYPE.id) {
  return heights.map((height) => (height ? id : ''));
}
