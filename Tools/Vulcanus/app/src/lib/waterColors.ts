import * as THREE from 'three';

/** The sea's and ponds' flat game-view colours, linear RGB. */
export const SEA_COLOR: readonly number[] = [0.18, 0.43, 0.6];
export const POND_COLOR: readonly number[] = [0.29, 0.56, 0.72];

/** A linear RGB colour as the sRGB bytes of an opaque texel. */
export function srgbBytes(linear: readonly number[]): Uint8Array {
  const color = new THREE.Color().setRGB(linear[0], linear[1], linear[2], THREE.LinearSRGBColorSpace);
  const srgb = { r: 0, g: 0, b: 0 };
  color.getRGB(srgb, THREE.SRGBColorSpace);
  return Uint8Array.from([srgb.r, srgb.g, srgb.b, 1].map((channel) => Math.round(channel * 255)));
}
