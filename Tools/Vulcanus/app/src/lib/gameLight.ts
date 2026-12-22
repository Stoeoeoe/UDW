import type { Project } from '../types/schema';

/**
 * The game's light, shared by every map: the sun stands opposite the shadows, which reach `shadowEast` and
 * `shadowNorth` tiles per level of height. Faces are shaded by a light of their own, standing as the sun would to cast
 * shadows `shadeEast` and `shadeNorth`, so they can be lit from the front while shadows fall away from it. A face
 * turned away from the shading light takes `awayTint`, a face or ground the sun cannot reach `shadowTint`; both
 * multiply the unlit colours.
 */
export interface GameLight {
  shadowEast: number;
  shadowNorth: number;
  shadeEast: number;
  shadeNorth: number;
  awayTint: string;
  shadowTint: string;
}

/**
 * The classic top-left light: shadows drop east and south, down and to the right on screen, while faces are shaded from
 * the west and a little south, so the south faces the camera sees stay lit.
 */
export const DEFAULT_GAME_LIGHT: GameLight = {
  shadowEast: 0.6,
  shadowNorth: -0.3,
  shadeEast: 0.6,
  shadeNorth: 0.3,
  awayTint: '#b8b8e6',
  shadowTint: '#bac3de',
};

export function projectGameLight(project: Pick<Project, 'gameLight'> | null | undefined): GameLight {
  if (!project?.gameLight) throw new Error('The project has no game light. Set it in the project settings.');
  return project.gameLight;
}
