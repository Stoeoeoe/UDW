import type { Project } from '../types/schema';

/**
 * The game's light, shared by every map: the sun stands opposite the shadows, which reach `shadowEast` and
 * `shadowNorth` tiles per level of height. A face turned away from the sun takes `awayTint`, a face or ground the sun
 * cannot reach `shadowTint`; both multiply the unlit colours.
 */
export interface GameLight {
  shadowEast: number;
  shadowNorth: number;
  awayTint: string;
  shadowTint: string;
}

/** Sun high in the west and a little to the south: light from the top left that still falls on the south faces. */
export const DEFAULT_GAME_LIGHT: GameLight = { shadowEast: 0.6, shadowNorth: 0.3, awayTint: '#b8b8e6', shadowTint: '#858ccc' };

export function projectGameLight(project: Pick<Project, 'gameLight'> | null | undefined): GameLight {
  if (!project?.gameLight) throw new Error('The project has no game light. Set it in the project settings.');
  return project.gameLight;
}
