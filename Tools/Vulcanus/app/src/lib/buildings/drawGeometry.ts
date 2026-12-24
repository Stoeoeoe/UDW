import * as THREE from 'three';
import type { ShellPiece } from './architectureKit';
import { DRAWN_ART, type GeometryPasses } from './buildingArt';

/**
 * The scene's geometry through the game camera, pixel by pixel, row by row from the top: each pixel's distance from the
 * camera in tiles, the way its surface faces in view space, and which mesh it shows, counted from one. Cut-out sprites
 * keep their shapes.
 */
export type ExteriorPickPixels = { ids: string[]; pixels: Uint32Array };

export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number): GeometryPasses;
export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number, worldNormals: true, pickExterior?: boolean): GeometryPasses & {
    normal: Float32Array; picking?: ExteriorPickPixels;
  };
/** With `worldNormals`, also each pixel's surface normal in world space, turned toward the camera. */
export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number, worldNormals = false, pickExterior = false): GeometryPasses & {
    normal?: Float32Array; picking?: ExteriorPickPixels;
  } {
  const target = new THREE.WebGLRenderTarget(width, height);
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const passMaterials: THREE.ShaderMaterial[] = [];
  const featureIds = new Map<string, number>();
  const featureGeometries: THREE.BufferGeometry[] = [];
  const featureNumber = (id: string) => {
    const index = featureIds.get(id) ?? featureIds.size + 1;
    featureIds.set(id, index);
    return index;
  };
  scene.traverseVisible((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const { map, alphaMap, alphaTest } = part.material as THREE.MeshLambertMaterial;
    map?.updateMatrix();
    const index = part.userData.drawnArt ? DRAWN_ART : passMaterials.length + 1;
    const feature = pickExterior && part.userData.pickId ? featureNumber(part.userData.pickId) : 0;
    const ranges = pickExterior ? part.userData.pickRanges as NonNullable<ShellPiece['surface']>['pickRanges'] : undefined;
    if (ranges) {
      const numbers = new Float32Array(part.geometry.getAttribute('position').count);
      for (const { from, to, id } of ranges) numbers.fill(featureNumber(id), from, to);
      part.geometry.setAttribute('featureNumber', new THREE.BufferAttribute(numbers, 1));
      featureGeometries.push(part.geometry);
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, alphaMap: { value: alphaMap }, uvTransform: { value: map?.matrix ?? new THREE.Matrix3() },
        alphaTest: { value: map ? alphaTest : 0 }, pass: { value: 0 }, feature: { value: feature },
        piece: { value: new THREE.Vector3(index >> 16, (index >> 8) & 255, index & 255).divideScalar(255) } },
      defines: { ...(map && { USE_CUTOUT: '' }), ...(alphaMap && { USE_ALPHA_MASK: '' }),
        ...(ranges && { USE_FEATURE_RANGES: '' }) },
      side: (part.material as THREE.Material).side,
      // Each pixel's facing comes from its surface as drawn, so models without stored normals crease too.
      vertexShader: `uniform mat3 uvTransform;
        uniform float feature;
        varying float pickedFeature;
        #ifdef USE_FEATURE_RANGES
          attribute float featureNumber;
        #endif
        varying vec2 cutoutUv;
        varying vec3 viewPosition;
        varying vec3 worldPosition;
        void main() {
          #ifdef USE_FEATURE_RANGES
            pickedFeature = featureNumber;
          #else
            pickedFeature = feature;
          #endif
          cutoutUv = (uvTransform * vec3(uv, 1.0)).xy;
          worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          viewPosition = view.xyz;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `uniform sampler2D map;
        uniform sampler2D alphaMap;
        uniform float alphaTest;
        uniform int pass;
        uniform vec3 piece;
        varying float pickedFeature;
        varying vec2 cutoutUv;
        varying vec3 viewPosition;
        varying vec3 worldPosition;
        void main() {
          #ifdef USE_CUTOUT
            float alpha = texture2D(map, cutoutUv).a;
            #ifdef USE_ALPHA_MASK
              alpha *= texture2D(alphaMap, cutoutUv).g;
            #endif
            if (alpha < alphaTest) discard;
          #endif
          if (pass == 0) {
            float scaled = gl_FragCoord.z * 255.0;
            gl_FragColor = vec4(floor(scaled) / 255.0, fract(scaled), 0.0, 1.0);
          } else if (pass == 1) {
            vec3 normal = normalize(cross(dFdx(viewPosition), dFdy(viewPosition)));
            gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
          } else if (pass == 2) {
            gl_FragColor = vec4(piece, 1.0);
          } else if (pass == 3) {
            // The game camera looks along -(0, 1, 1): up and south face it.
            vec3 normal = normalize(cross(dFdx(worldPosition), dFdy(worldPosition)));
            if (dot(normal, vec3(0.0, 1.0, 1.0)) < 0.0) normal = -normal;
            gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
          } else {
            float id = floor(pickedFeature + 0.5);
            gl_FragColor = vec4(vec3(floor(id / 65536.0), mod(floor(id / 256.0), 256.0), mod(id, 256.0)) / 255.0, 1.0);
          }
        }`,
    });
    swapped.push([part, part.material]);
    passMaterials.push(material);
    part.material = material;
  });
  const draw = (pass: number) => {
    for (const material of passMaterials) material.uniforms.pass.value = pass;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const bytes = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes);
    return bytes;
  };
  try {
    const [depthBytes, facingBytes, pieceBytes] = [draw(0), draw(1), draw(2)];
    const normalBytes = worldNormals ? draw(3) : undefined;
    const featureBytes = featureIds.size ? draw(4) : undefined;
    const range = camera.far - camera.near;
    const depth = new Float32Array(width * height);
    const facing = new Float32Array(width * height * 3);
    const piece = new Uint32Array(width * height);
    const normal = normalBytes && new Float32Array(width * height * 3);
    const featurePixels = featureBytes && new Uint32Array(width * height);
    // The render target's rows run from the bottom.
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const offset = 4 * ((height - 1 - y) * width + x);
        const pixel = y * width + x;
        depth[pixel] = camera.near + range * (depthBytes[offset] + depthBytes[offset + 1] / 255) / 255;
        for (let axis = 0; axis < 3; axis++) facing[3 * pixel + axis] = facingBytes[offset + axis] / 127.5 - 1;
        if (normal && normalBytes[offset + 3])
          for (let axis = 0; axis < 3; axis++) normal[3 * pixel + axis] = normalBytes[offset + axis] / 127.5 - 1;
        piece[pixel] = (pieceBytes[offset] << 16) | (pieceBytes[offset + 1] << 8) | pieceBytes[offset + 2];
        if (featurePixels && featureBytes)
          featurePixels[pixel] = (featureBytes[offset] << 16) | (featureBytes[offset + 1] << 8) | featureBytes[offset + 2];
      }
    return { depth, facing, piece, pixel: (camera.right - camera.left) / camera.zoom / width, normal,
      picking: featurePixels && { ids: [...featureIds.keys()], pixels: featurePixels } };
  } finally {
    for (const [part, material] of swapped) part.material = material;
    for (const material of passMaterials) material.dispose();
    for (const geometry of featureGeometries) {
      geometry.dispose();
      geometry.deleteAttribute('featureNumber');
    }
    renderer.setRenderTarget(null);
    target.dispose();
  }
}
