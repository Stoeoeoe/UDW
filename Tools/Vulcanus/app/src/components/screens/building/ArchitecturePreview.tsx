import { Box, Button, ButtonGroup, Flex, Text } from '@chakra-ui/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Building } from '../../../types/building';
import { fileSystem } from '../../../lib/fileSystem';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  type ArchitectureKit,
  type ShellPiece,
} from '../../../lib/buildings/architectureKit';
import { configurePixelArtTexture } from '../map/mapThreeUtils';

const loader = new GLTFLoader();
const unitPiece = (id: string): ShellPiece => ({ id, position: [0, 0, 0] });

async function textureFor(kit: ArchitectureKit, id: string) {
  const asset = kit.materials.find((entry) => entry.id === id);
  if (!asset) throw new Error(`The kit has no material ${id}.`);
  const bitmap = await createImageBitmap(await fileSystem.loadAsset(kit.root + asset.file), {
    imageOrientation: 'flipY',
  });
  const texture = new THREE.Texture(bitmap);
  configurePixelArtTexture(texture);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function gableGeometry([width, rise]: [number, number]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-width / 2, 0, 0, width / 2, 0, 0, 0, rise, 0], 3),
  );
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, width / 2, 0, width / 4, rise / 2], 2),
  );
  geometry.computeVertexNormals();
  return geometry;
}

/** Resized box faces keep their texture repeat rate in each local planar direction. */
function scaleUvs(geometry: THREE.BufferGeometry, scale: NonNullable<ShellPiece['scale']>) {
  const normals = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const x = Math.abs(normals.getX(i));
    const y = Math.abs(normals.getY(i));
    const z = Math.abs(normals.getZ(i));
    const u = x > y && x > z ? scale[2] : scale[0];
    const v = y >= x && y >= z ? scale[2] : scale[1];
    uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  }
}

async function loadArchitectureScene(
  kit: ArchitectureKit,
  pieces: ShellPiece[],
  isCurrent: () => boolean,
) {
  const scene = new THREE.Scene();
  const meshes = new Map<string, THREE.BufferGeometry>();
  const textures = new Map<string, THREE.Texture>();
  const dispose = () => {
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
    meshes.forEach((geometry) => geometry.dispose());
    textures.forEach((texture) => {
      (texture.image as ImageBitmap).close();
      texture.dispose();
    });
  };
  try {
    for (const piece of pieces) {
      const entry = kit.geometry.find(({ id }) => id === piece.id);
      if (!entry) throw new Error(`The kit has no piece ${piece.id}.`);
      const materialId = piece.material ?? entry.material;
      if (!textures.has(materialId)) textures.set(materialId, await textureFor(kit, materialId));
      if (!piece.gable && !meshes.has(piece.id)) {
        const data = await (await fileSystem.loadAsset(kit.root + entry.file)).arrayBuffer();
        const gltf = await loader.parseAsync(data, '');
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          meshes.set(piece.id, object.geometry);
          const material = object.material as THREE.MeshStandardMaterial;
          material.map?.dispose();
          material.dispose();
        });
        if (!meshes.has(piece.id)) throw new Error(`Piece ${piece.id} has no mesh.`);
      }
      if (!isCurrent()) {
        dispose();
        return;
      }
      const geometry = piece.gable ? gableGeometry(piece.gable) : meshes.get(piece.id)!.clone();
      const material = new THREE.MeshLambertMaterial({
        map: textures.get(materialId),
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.fromArray(piece.position);
      if (piece.roof) mesh.userData.roof = true;
      if (piece.turn) mesh.rotation.y = (piece.turn * Math.PI) / 2;
      if (piece.scale) {
        mesh.scale.fromArray(piece.scale);
        scaleUvs(geometry, piece.scale);
      }
      scene.add(mesh);
    }

    scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-3, 5, 1);
    scene.add(sun);
    return { scene, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

function drawGameCamera(canvas: HTMLCanvasElement, scene: THREE.Scene) {
  const viewBounds = new THREE.Box2();
  const bounds = new THREE.Box3().setFromObject(scene);
  viewBounds.expandByPoint(new THREE.Vector2(bounds.min.x, bounds.min.y - bounds.max.z));
  viewBounds.expandByPoint(new THREE.Vector2(bounds.max.x, bounds.max.y - bounds.min.z));
  const size = viewBounds.getSize(new THREE.Vector2()).addScalar(2);
  const focus = viewBounds
    .getCenter(new THREE.Vector2())
    .multiplyScalar(16)
    .round()
    .divideScalar(16);
  const width = Math.ceil(size.x * 16);
  const height = Math.ceil(size.y * 16);
  const camera = new THREE.OrthographicCamera(
    -width / 32,
    width / 32,
    height / 32,
    -height / 32,
    0,
    200,
  );
  // Supply the Unity view directly. Three's camera update strips the view's scale.
  camera.matrixWorldInverse.set(1, 0, 0, -focus.x, 0, 1, -1, -focus.y, 0, 1, 1, -100, 0, 0, 0, 1);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  camera.matrixWorldAutoUpdate = false;

  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    renderer.setSize(width, height);
    renderer.render(scene, camera);
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function mountOrbitView(host: HTMLDivElement, scene: THREE.Scene) {
  const sphere = new THREE.Box3().setFromObject(scene).getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(40, 1, sphere.radius / 100, sphere.radius * 30);
  const direction = new THREE.Vector3(1, 0.75, 1).normalize();
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '3D orbit preview');
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
  renderer.setPixelRatio(window.devicePixelRatio);
  host.appendChild(canvas);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(sphere.center);
  controls.minDistance = sphere.radius * 0.3;
  controls.maxDistance = sphere.radius * 15;
  controls.enablePan = false;
  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  };
  const aspect = Math.max(host.clientWidth, 1) / Math.max(host.clientHeight, 1);
  const distance =
    (sphere.radius * 1.08) /
    Math.sin(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(aspect, 1)));
  camera.position.copy(sphere.center).addScaledVector(direction, distance);
  controls.update();
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  const dispose = () => {
    observer.disconnect();
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
  return { render, dispose };
}

function setRoofVisible(scene: THREE.Scene, visible: boolean) {
  for (const part of scene.children) if (part.userData.roof) part.visible = visible;
}

export function ArchitecturePreview({
  kit,
  building,
  pieceId,
}: {
  kit: ArchitectureKit;
  building?: Building;
  pieceId?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const orbitHost = useRef<HTMLDivElement>(null);
  const orbit = useRef<ReturnType<typeof mountOrbitView>>();
  const [mode, setMode] = useState<'game' | 'orbit'>('game');
  const [showRoof, setShowRoof] = useState(true);
  const [scene, setScene] = useState<THREE.Scene>();
  const [error, setError] = useState('');
  const problems = useMemo(
    () => (building ? architecturePlanProblems(building, kit) : []),
    [building, kit],
  );
  const pieces = useMemo(() => {
    if (problems.length) return [];
    if (building) return assembleArchitectureShell(building, kit);
    return pieceId ? [unitPiece(pieceId)] : [];
  }, [building, kit, pieceId, problems]);
  useEffect(() => {
    setScene(undefined);
    setError('');
    if (!pieces.length) return;
    let active = true;
    let dispose: (() => void) | undefined;
    void loadArchitectureScene(kit, pieces, () => active)
      .then((result) => {
        if (!result) return;
        if (!active) {
          result.dispose();
          return;
        }
        dispose = result.dispose;
        setScene(result.scene);
      })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [kit, pieces]);
  useEffect(() => {
    if (!scene) return;
    setError('');
    try {
      if (mode === 'orbit' && orbitHost.current) {
        orbit.current = mountOrbitView(orbitHost.current, scene);
        return () => {
          orbit.current?.dispose();
          orbit.current = undefined;
        };
      }
      if (mode === 'game' && canvas.current) {
        setRoofVisible(scene, true);
        drawGameCamera(canvas.current, scene);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [mode, scene]);
  useEffect(() => {
    if (!scene || mode !== 'orbit') return;
    setRoofVisible(scene, showRoof);
    orbit.current?.render();
  }, [mode, scene, showRoof]);

  return (
    <Flex p={3} h="full" minH={0} direction="column" gap={2}>
      <ButtonGroup size="xs" variant="outline" isAttached alignSelf="start">
        <Button
          aria-pressed={mode === 'game'}
          isActive={mode === 'game'}
          onClick={() => setMode('game')}
        >
          Game camera
        </Button>
        <Button
          aria-pressed={mode === 'orbit'}
          isActive={mode === 'orbit'}
          onClick={() => setMode('orbit')}
        >
          3D orbit
        </Button>
      </ButtonGroup>
      {building && mode === 'orbit' && (
        <Button
          size="xs"
          variant="outline"
          alignSelf="start"
          onClick={() => setShowRoof(!showRoof)}
        >
          {showRoof ? 'Hide roof' : 'Show roof'}
        </Button>
      )}
      {problems.length > 0 ? (
        <Text>{problems.join(' ')}</Text>
      ) : mode === 'orbit' ? (
        <Box ref={orbitHost} flex={1} minH={0} />
      ) : (
        <Box flex={1} minH={0} overflow="auto">
          <Box
            as="canvas"
            ref={canvas}
            aria-label="Game camera preview"
            width="full"
            style={{ imageRendering: 'pixelated' }}
          />
        </Box>
      )}
      {error && (
        <Text role="alert" color="editorDangerText">
          {error}
        </Text>
      )}
    </Flex>
  );
}
