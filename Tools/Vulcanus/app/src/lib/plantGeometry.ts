import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fileSystem } from './fileSystem';
import { randomStream } from './islandGeography';
import { isPlantVolume, plantSchema, type Plant, type PlantElement, type PlantVolumeElement } from './plants';

type Volume = { bounds: THREE.Box3; contains: (point: THREE.Vector3) => boolean };

export function plantVolume(
  element: PlantVolumeElement,
  center: [number, number, number],
): Volume {
  const midpoint = new THREE.Vector3(...center);
  const radius = new THREE.Vector3(...element.size).multiplyScalar(0.5);
  const bounds = new THREE.Box3(midpoint.clone().sub(radius), midpoint.clone().add(radius));
  if (element.kind === 'wedge') {
    return {
      bounds,
      contains: point => bounds.containsPoint(point) &&
        Math.abs(point.x - midpoint.x) <= (point.y - bounds.min.y) * radius.x / element.size[1],
    };
  }
  return {
    bounds,
    contains: element.kind === 'box'
      ? (point) => bounds.containsPoint(point)
      : (point) => point.clone().sub(midpoint).divide(radius).lengthSq() <= 1,
  };
}

export function subtractPlantVolume(canopy: Volume, cutter: Volume): Volume {
  return { bounds: canopy.bounds, contains: point => canopy.contains(point) && !cutter.contains(point) };
}

export async function buildPlant(source: Plant, elements: readonly PlantElement[]) {
  const plant = plantSchema.parse(source);
  const nodes = new Map(plant.nodes.map((node) => [node.id, node]));
  const library = new Map(elements.map((element) => [element.id, element]));
  const results = new Map<string, Promise<THREE.Group | Volume>>();
  const owned = new Set<THREE.Group>();
  const model = new THREE.Group();

  function dispose() {
    const resources = new Set<{ dispose(): void }>();
    for (const group of owned) {
      group.traverse((part) => {
        if (!(part instanceof THREE.Mesh)) return;
        resources.add(part.geometry);
        for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
          resources.add(material);
          for (const value of Object.values(material))
            if (value instanceof THREE.Texture) resources.add(value);
        }
      });
    }
    for (const resource of resources) resource.dispose();
  }

  function evaluate(id: string) {
    if (!results.has(id)) results.set(id, run(id));
    return results.get(id)!;
  }

  async function run(id: string): Promise<THREE.Group | Volume> {
    const node = nodes.get(id)!;
    const wire = (input: string) => plant.edges.find(edge => edge.to === id && edge.input === input)?.from;
    const requireInput = (input: string) => {
      const from = wire(input);
      if (!from) throw new Error(`Connect ${input} on ${node.kind} before previewing the plant.`);
      return evaluate(from);
    };
    const element = (elementId?: string) => {
      const entry = elementId && library.get(elementId);
      if (!entry) throw new Error(elementId ? `Missing plant element ${elementId}.` : 'Choose a plant element.');
      return entry;
    };
    switch (node.kind) {
      case 'volume': {
        const entry = element(node.element);
        if (!isPlantVolume(entry)) throw new Error(`${entry.name} is not a solid volume.`);
        return plantVolume(entry, node.center);
      }
      case 'difference': {
        const canopy = await requireInput('Canopy') as Volume;
        return subtractPlantVolume(canopy, await requireInput('Cutter') as Volume);
      }
      case 'stems': {
        const group = new THREE.Group();
        owned.add(group);
        const material = new THREE.MeshLambertMaterial({ color: node.color, flatShading: true });
        const root = new THREE.Vector3();
        for (const [x, y, z] of [[-0.9, 0.70, 0.30], [0.17, 1, -0.25], [0.95, 0.68, 0.24]]) {
          const tip = new THREE.Vector3(x * node.spread, y * node.height, z * node.spread);
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.033, tip.length(), 5), material);
          stem.position.copy(root).lerp(tip, 0.5);
          stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.normalize());
          group.add(stem);
        }
        return group;
      }
      case 'mesh': {
        const entry = element(node.element);
        if (entry.kind === 'leaf') {
          const group = new THREE.Group();
          const geometry = new THREE.IcosahedronGeometry(0.5, 1).scale(...entry.size);
          const material = new THREE.MeshLambertMaterial({ color: entry.color, flatShading: true });
          group.add(new THREE.Mesh(geometry, material));
          owned.add(group);
          return group;
        }
        if (entry.kind !== 'mesh') throw new Error(`${entry.name} is not a foliage mesh.`);
        const blob = await fileSystem.loadAsset(entry.path);
        const { scene } = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '');
        owned.add(scene);
        if (new THREE.Box3().setFromObject(scene).isEmpty()) throw new Error(`${entry.name} contains no mesh.`);
        return scene;
      }
      case 'scatter': {
        const volume = await requireInput('Volume') as Volume;
        const mesh = await requireInput('Mesh') as THREE.Group;
        const random = randomStream(plant.seed, id);
        const group = new THREE.Group();
        const { min, max } = volume.bounds;
        for (let attempt = 0; attempt < node.count * 32 && group.children.length < node.count; attempt++) {
          const point = new THREE.Vector3(
            THREE.MathUtils.lerp(min.x, max.x, random()), THREE.MathUtils.lerp(min.y, max.y, random()),
            THREE.MathUtils.lerp(min.z, max.z, random()),
          );
          if (!volume.contains(point)) continue;
          const instance = mesh.clone(true);
          instance.position.copy(point);
          instance.rotation.y = random() * Math.PI * 2;
          instance.scale.setScalar(node.scale * (0.8 + random() * 0.4));
          group.add(instance);
        }
        if (group.children.length !== node.count) throw new Error('The canopy volume could not fit the foliage samples.');
        return group;
      }
      case 'assemble':
        for (const input of ['Stems', 'Foliage']) {
          const from = wire(input);
          if (from) model.add((await evaluate(from) as THREE.Group).clone(true));
        }
        if (!model.children.length) throw new Error('Connect stems or foliage to Assemble.');
        return model;
    }
  }

  try {
    await evaluate(plant.nodes.find(node => node.kind === 'assemble')!.id);
    return { model, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
