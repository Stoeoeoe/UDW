import * as THREE from 'three';
import { fileSystem } from '../src/lib/fileSystem';
import { projectGameLight } from '../src/lib/gameLight';
import { loadCliffRocks, loadGroundPalette } from '../src/lib/groundArt';
import { CELLS_PER_TILE } from '../src/lib/groundWeights';
import {
  isCliffEdge,
  isCliffShore,
  islandGroundCoverGrid,
  islandSlope,
} from '../src/lib/islandRelief';
import { islandRoadSurface } from '../src/lib/islandRoadSurface';
import { islandSiteScenery } from '../src/lib/islandSiteScenery';
import { generateIslandCandidates } from '../src/lib/islandPlanner';
import { bakeIslandMap, selectQuickTestIslandTileset } from '../src/lib/islandMapBake';
import { islandSpecificationSchema } from '../src/lib/islandPlanningModel';
import { buildMapGameMesh } from '../src/lib/mapGameMesh';
import { MapGroundTexture } from '../src/lib/mapGroundTexture';
import { CliffSquares } from '../src/lib/cliffArt';
import { defaultCliffType } from '../src/lib/cliffTypes';
import { buildRockGeometry } from '../src/lib/rockArt';
import { decodeRockHeights, decodeRockTypes, decodeRockVegetation, TEXELS_PER_TILE } from '../src/lib/rockHeights';
import { rockSurface } from '../src/lib/rockSurfaces';
import { tileLevels } from '../src/lib/reliefCells';
import { buildRockPieces } from '../src/lib/rockPieces';
import { exportRock, RockBaker } from '../src/components/screens/map/bakeRock';
import { exportCliffs } from '../src/lib/cliffExport';
import { serializeMap } from '../src/lib/mapMigration';
import { mapHasRock } from '../src/lib/mapRockExport';
import { useTerrainStore } from '../src/store/useTerrainStore';
import { useEditorStore } from '../src/store/useEditorStore';

fileSystem.loadAsset = async (assetPath) => {
  const resp = await fetch(`/project/${assetPath}`);
  if (!resp.ok) throw new Error(`Missing asset: ${assetPath}`);
  return resp.blob();
};
fileSystem.readJson = async (folder, filename) => {
  const rel = folder ? `${folder}/${filename}` : filename;
  const resp = await fetch(`/project/${rel}`);
  if (!resp.ok) return null;
  return resp.json();
};

const GROUND_COLORS = {
  sea: '#244765',
  shallows: '#42939c',
  sand: '#dab77e',
  grass: '#5b824a',
  'dry-grass': '#a39256',
  rock: '#8c827a',
};

function renderSchematic(candidate, rockTypePalette, scale = 8) {
  const { width, height, terrain, elevation, slopes, ladders, instances, rockPieces } = candidate;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  const geography = candidate.provenance.specification.intent.geography;
  const ground = elevation && geography
    ? islandGroundCoverGrid(width, height, elevation, geography, candidate.provenance.seed)
    : undefined;
  const roadSurface = islandRoadSurface(candidate);
  const scenery = islandSiteScenery(candidate);

  const cell = (x, y, color, inset = 0) => {
    ctx.fillStyle = color;
    ctx.fillRect(x * scale + inset, (height - 1 - y) * scale + inset, scale - 2 * inset, scale - 2 * inset);
  };

  terrain.forEach((value, i) => {
    const painted = value === 2 && roadSurface.trails.has(i);
    let color = value === 0 ? '#1a365d' : painted ? '#c05621' : '#2f855a';
    if (elevation && ground && !painted) color = GROUND_COLORS[ground[i]];
    cell(i % width, Math.floor(i / width), color);
  });

  if (elevation) {
    ctx.beginPath();
    ctx.strokeStyle = '#25232b';
    ctx.lineWidth = 2;
    const cliff = (a, b) =>
      elevation[a] >= 0 && elevation[b] >= 0
        ? isCliffEdge({ width, elevation, slopes }, a, b)
        : isCliffShore(Math.max(elevation[a], elevation[b]));
    elevation.forEach((_, i) => {
      const x = i % width;
      const y = height - 1 - Math.floor(i / width);
      if (x < width - 1 && cliff(i, i + 1)) {
        ctx.moveTo((x + 1) * scale, y * scale);
        ctx.lineTo((x + 1) * scale, (y + 1) * scale);
      }
      if (y > 0 && cliff(i, i + width)) {
        ctx.moveTo(x * scale, y * scale);
        ctx.lineTo((x + 1) * scale, y * scale);
      }
    });
    ctx.stroke();

    ctx.fillStyle = '#f4ecd8';
    slopes.forEach((slope, i) => {
      if (slope === islandSlope.flat) return;
      const left = (i % width) * scale;
      const top = (height - 1 - Math.floor(i / width)) * scale;
      const [tip, ...base] = slope === islandSlope.risesEast
        ? [[0.8, 0.5], [0.3, 0.2], [0.3, 0.8]]
        : slope === islandSlope.risesWest
          ? [[0.2, 0.5], [0.7, 0.2], [0.7, 0.8]]
          : [[0.5, 0.2], [0.2, 0.7], [0.8, 0.7]];
      ctx.beginPath();
      ctx.moveTo(left + tip[0] * scale, top + tip[1] * scale);
      for (const [bx, by] of base) ctx.lineTo(left + bx * scale, top + by * scale);
      ctx.fill();
    });

    ctx.strokeStyle = '#e0a84f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const { x, y } of ladders) {
      const left = x * scale;
      const edge = (height - 1 - y) * scale;
      for (const rail of [0.25, 0.75]) {
        ctx.moveTo(left + rail * scale, edge - 0.5 * scale);
        ctx.lineTo(left + rail * scale, edge + 0.5 * scale);
      }
      for (const rung of [-0.25, 0.25]) {
        ctx.moveTo(left + 0.25 * scale, edge + rung * scale);
        ctx.lineTo(left + 0.75 * scale, edge + rung * scale);
      }
    }
    ctx.stroke();
  }

  // Painted rock masses.
  if (candidate.rockHeights && candidate.rockTypes) {
    const heights = decodeRockHeights(candidate.rockHeights, width, height, 'mcp');
    const types = decodeRockTypes(candidate.rockTypes, heights, 'mcp');
    const veg = candidate.rockVegetation
      ? decodeRockVegetation(candidate.rockVegetation, width, height, 'mcp')
      : null;
    const cellSize = scale / CELLS_PER_TILE;
    const cellsWide = width * CELLS_PER_TILE;
    const cellsHigh = height * CELLS_PER_TILE;
    const byId = new Map(rockTypePalette.map((entry) => [entry.id, entry]));
    const fallback = ['#46484c', '#70726c', '#9c9a8a', '#c4bea6', '#e6dec4'];
    for (let cy = 0; cy < cellsHigh; cy++) {
      for (let cx = 0; cx < cellsWide; cx++) {
        const idx = cy * cellsWide + cx;
        const rh = heights[idx];
        if (rh <= 0) continue;
        const ramp = byId.get(types[idx])?.ramp ?? fallback;
        const tx = Math.floor(cx / CELLS_PER_TILE);
        const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
        const baseTexels = Math.max(0, (elevation?.[ty * width + tx] ?? 0) * TEXELS_PER_TILE);
        const shade = Math.max(0, Math.min(4, Math.floor(((rh - baseTexels) / (TEXELS_PER_TILE * 2.5)) * 4)));
        ctx.fillStyle = ramp[shade];
        ctx.fillRect(cx * cellSize, cy * cellSize, cellSize, cellSize);
        if (veg?.[idx] === 2 && (cx + cy) % 2 === 0) {
          ctx.fillStyle = 'rgba(92, 152, 68, 0.65)';
          ctx.fillRect(cx * cellSize, cy * cellSize, cellSize, cellSize);
        } else if (veg?.[idx] === 0 && (cx + cy) % 3 === 0) {
          ctx.fillStyle = 'rgba(235, 225, 210, 0.35)';
          ctx.fillRect(cx * cellSize, cy * cellSize, cellSize, cellSize);
        }
      }
    }
  }

  // Ponds.
  ctx.fillStyle = '#1a365d';
  for (const { outline } of instances) {
    if (!outline) continue;
    ctx.beginPath();
    outline.forEach(({ x, y }, i) => {
      if (i === 0) ctx.moveTo(x * scale, (height - y) * scale);
      else ctx.lineTo(x * scale, (height - y) * scale);
    });
    ctx.closePath();
    ctx.fill();
  }

  // Styled roads.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { surface, stretches } of roadSurface.roads) {
    ctx.strokeStyle = surface.color;
    ctx.lineWidth = surface.width * scale;
    ctx.globalAlpha = surface.look === 'patchy' ? 0.55 : 1;
    for (const stretch of stretches) {
      ctx.beginPath();
      stretch.points.forEach(({ x, y }, i) => {
        if (i === 0) ctx.moveTo(x * scale, (height - y) * scale);
        else ctx.lineTo(x * scale, (height - y) * scale);
      });
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  for (const instance of instances) {
    for (const { x, y } of instance.clearance) cell(x, y, '#fbb6ce', 2.5);
    for (const { x, y } of instance.footprint) cell(x, y, '#faf089', 1.5);
    if (instance.boat) {
      for (const { x, y } of instance.corridor) cell(x, y, '#9decf9', 3);
      cell(instance.boat.x, instance.boat.y, '#9decf9', 1);
    }
  }

  ctx.fillStyle = '#ffffff';
  for (const { position, placed } of scenery) {
    if (!placed) continue;
    ctx.beginPath();
    ctx.arc((position.x + 0.5) * scale, (height - position.y - 0.5) * scale, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Standalone rock pieces.
  if (rockPieces?.length) {
    const byId = new Map(rockTypePalette.map((entry) => [entry.id, entry]));
    for (const piece of rockPieces) {
      const type = byId.get(piece.rockTypeId);
      const px = piece.x * scale;
      const py = (height - piece.y) * scale;
      const r = Math.max(2.6, Math.min(scale * 1.4, piece.radius * scale * 0.65));
      ctx.save();
      ctx.fillStyle = type?.ramp[3] ?? '#b4afa0';
      ctx.strokeStyle = type?.outline ?? '#303236';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      if (piece.shape === 'spire') {
        ctx.moveTo(px, py - r * 1.35);
        ctx.lineTo(px + r * 0.85, py + r * 0.65);
        ctx.lineTo(px - r * 0.85, py + r * 0.65);
        ctx.closePath();
      } else if (piece.shape === 'stack') {
        ctx.roundRect(px - r * 0.85, py - r * 0.9, r * 1.7, r * 1.6, r * 0.45);
      } else {
        ctx.ellipse(px, py, r * 0.95, r * 0.72, 0, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  return canvas.toDataURL('image/png').split(',')[1];
}

async function renderOutdoor(map, palette, project, terrainTypes, pixelsPerTile = 12) {
  const tileSize = project.tileSize || 16;
  const light = projectGameLight(project);
  const defaultRock = defaultCliffType(map.relief, palette);
  const cliffType = palette.rockTypes?.find(({ id }) => id === defaultRock);
  const meshData = buildMapGameMesh(map, terrainTypes, tileSize, cliffType?.ramp[0]);
  const groundPalette = await loadGroundPalette(palette);
  const groundTex = new MapGroundTexture(map.width, map.height);
  groundTex.update(map, groundPalette, tileSize);

  const scene = new THREE.Scene();
  const terrainGeom = new THREE.BufferGeometry();
  terrainGeom.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
  terrainGeom.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
  terrainGeom.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
  terrainGeom.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
  terrainGeom.addGroup(0, meshData.topIndices, 0);
  terrainGeom.addGroup(meshData.topIndices, meshData.indices.length - meshData.topIndices, 1);

  const topMat = new THREE.MeshBasicMaterial({ map: groundTex.texture, side: THREE.DoubleSide });
  const wallMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const terrainMesh = new THREE.Mesh(terrainGeom, [topMat, wallMat]);
  scene.add(terrainMesh);

  const cliffs = new CliffSquares();
  if (map.relief && cliffType) {
    const rocks = await loadCliffRocks(palette.rockTypes, cliffType.id);
    const cliffMeshes = cliffs.update(map.width, map.height, map.relief, rocks);
    if (cliffMeshes.length) scene.add(...cliffMeshes);
  }

  const surface = rockSurface(map);
  const pieces = map.relief?.rockPieces?.length && palette.rockTypes
    ? buildRockPieces(map.relief.rockPieces, palette.rockTypes)
    : [];
  const veg = map.relief?.rockVegetation
    ? { values: map.relief.rockVegetation, width: map.width, height: map.height }
    : null;
  const rockGround = { texture: groundTex.texture, width: map.width, height: map.height };
  const baker = new RockBaker();
  const disposables = [];

  try {
    const rockScene = { rock: surface, ground: rockGround, vegetation: veg, pieces };
    if (surface) {
      const rockGeom = buildRockGeometry(surface);
      const bakedRock = await baker.bake({ geometry: rockGeom }, rockScene, light);
      rockGeom.dispose();
      const mat = new THREE.MeshBasicMaterial({
        map: bakedRock.texture,
        transparent: true,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
      });
      scene.add(new THREE.Mesh(bakedRock.geometry, mat));
      disposables.push(bakedRock.geometry, bakedRock.texture, mat);
    }
    for (const piece of pieces) {
      const bakedPiece = await baker.bake({ geometry: piece.geometry, piece }, rockScene, light);
      const mat = new THREE.MeshBasicMaterial({
        map: bakedPiece.texture,
        transparent: true,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
      });
      scene.add(new THREE.Mesh(bakedPiece.geometry, mat));
      disposables.push(bakedPiece.geometry, bakedPiece.texture, mat);
    }

    const topLevel = Math.max(0, ...(map.relief ? tileLevels(map.relief, map.width) : [0]));
    const screenHeight = map.height + topLevel + 4;
    const widthPx = Math.round(map.width * pixelsPerTile);
    const heightPx = Math.round(screenHeight * pixelsPerTile);
    const depthOffset = map.height + 40;
    const camera = new THREE.OrthographicCamera(
      -map.width / 2,
      map.width / 2,
      screenHeight / 2,
      -screenHeight / 2,
      0,
      2 * depthOffset,
    );
    camera.matrixWorldAutoUpdate = false;
    camera.matrixWorldInverse.set(
      1, 0, 0, -map.width / 2,
      0, 1, -1, -screenHeight / 2 + 1,
      0, 1, 1, -depthOffset,
      0, 0, 0, 1,
    );
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert();

    const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
    renderer.setSize(widthPx, heightPx);
    renderer.setClearColor('#181a1f');
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.render(scene, camera);
    const png = renderer.domElement.toDataURL('image/png').split(',')[1];
    renderer.dispose();
    return { png, width: widthPx, height: heightPx };
  } finally {
    baker.dispose();
    cliffs.dispose();
    groundTex.dispose();
    terrainGeom.dispose();
    topMat.dispose();
    wallMat.dispose();
    for (const p of pieces) p.geometry.dispose();
    for (const d of disposables) d.dispose();
  }
}

window.mcpRenderIsland = async ({
  specification,
  definitions,
  objects,
  entityTypes,
  buildings,
  buildingExtents,
  tilesets: tilesetList,
  palette,
  project,
  seed,
  pixelsPerTile = 10,
}) => {
  useTerrainStore.setState({ palette, surfaces: palette.surfaces, rockTypes: palette.rockTypes ?? [] });
  const parsedSpec = islandSpecificationSchema.parse(specification);
  const resources = {
    definitions,
    objectIds: new Set(objects.map(({ id }) => id)),
    entityIds: new Set(entityTypes.map(({ id }) => id)),
    buildings,
    buildingExtents,
    rockTypeIds: new Set((palette.rockTypes ?? []).map(({ id }) => id)),
  };
  const [candidate] = generateIslandCandidates(parsedSpec, resources, [seed]);
  const pngSchematic = renderSchematic(candidate, palette.rockTypes ?? [], 8);

  const tilesets = new Map(tilesetList.map((t) => [t.id, t]));
  const record = { id: 'mcp:island-preview', name: parsedSpec.name, candidate: { ...candidate, curated: true } };
  let outdoor = null;
  let outdoorError = null;
  if (candidate.status === 'valid') {
    const { baseTileset, palette: bakePalette } = selectQuickTestIslandTileset(record, tilesets.values());
    const bakedMap = bakeIslandMap(record, {
      id: 'mcp:island-preview',
      name: parsedSpec.name,
      tileSize: project.tileSize || 16,
      baseTileset,
      palette: bakePalette,
      tilesets,
      objects,
      entityTypes,
      buildings,
      buildingExtents,
    });

    const terrainTypes = palette.surfaces.map((s) => ({
      id: s.mapTerrainIds?.[0] ?? s.id.split(':').at(-1),
      name: s.id,
      color: '#6b8e4e',
      tilesetId: baseTileset.id,
    }));
    outdoor = await renderOutdoor(bakedMap, palette, project, terrainTypes, pixelsPerTile);
  } else {
    outdoorError = `Skipped outdoor render because candidate status is '${candidate.status}'.`;
  }

  return {
    pngSchematic,
    pngOutdoor: outdoor?.png ?? null,
    outdoorWidth: outdoor?.width ?? 0,
    outdoorHeight: outdoor?.height ?? 0,
    outdoorError,
    summary: {
      id: parsedSpec.id,
      seed: candidate.provenance.seed,
      status: candidate.status,
      penalty: candidate.penalty,
      hasRockHeights: Boolean(candidate.rockHeights),
      rockTypes: candidate.rockTypes?.ids ?? [],
      rockPieceCount: candidate.rockPieces?.length ?? 0,
      diagnostics: candidate.diagnostics.filter((d) => d.outcome !== 'satisfied'),
    },
  };
};

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

window.mcpBakeIsland = async ({
  specification,
  definitions,
  objects,
  entityTypes,
  buildings,
  buildingExtents,
  tilesets: tilesetList,
  palette,
  project,
  seed,
  mapId,
  mapName,
  bakeFolder,
}) => {
  useTerrainStore.setState({ palette, surfaces: palette.surfaces, rockTypes: palette.rockTypes ?? [] });
  useEditorStore.setState({ project });

  const parsedSpec = islandSpecificationSchema.parse(specification);
  const resources = {
    definitions,
    objectIds: new Set(objects.map(({ id }) => id)),
    entityIds: new Set(entityTypes.map(({ id }) => id)),
    buildings,
    buildingExtents,
    rockTypeIds: new Set((palette.rockTypes ?? []).map(({ id }) => id)),
  };
  const [candidate] = generateIslandCandidates(parsedSpec, resources, [seed]);
  const failedDiagnostics = candidate.diagnostics.filter((d) => d.outcome !== 'satisfied');
  if (candidate.status !== 'valid') {
    throw new Error(
      `Island candidate '${parsedSpec.id}' (seed ${seed}) is '${candidate.status}': ${JSON.stringify(failedDiagnostics)}`,
    );
  }

  const tilesets = new Map(tilesetList.map((t) => [t.id, t]));
  const record = { id: mapId, name: mapName, candidate: { ...candidate, curated: true } };
  const { baseTileset, palette: bakePalette } = selectQuickTestIslandTileset(record, tilesets.values());
  const bakedMap = bakeIslandMap(record, {
    id: mapId,
    name: mapName,
    tileSize: project.tileSize || 16,
    baseTileset,
    palette: bakePalette,
    tilesets,
    objects,
    entityTypes,
    buildings,
    buildingExtents,
  });

  const wireMap = serializeMap(bakedMap);
  const hasRock = mapHasRock(bakedMap);
  const bakedFiles = [];

  if (hasRock || bakedMap.relief) {
    const prevSave = fileSystem.saveProjectFile;
    const prevDelete = fileSystem.deleteProjectFile;
    const prevLoadAsset = fileSystem.loadAsset;
    const prefix = `${bakeFolder}/`;
    const previousManifests = [`${prefix}rock.vrock`, `${prefix}cliffs.vcliff`];

    fileSystem.saveProjectFile = async (relPath, blob) => {
      if (!relPath.startsWith(prefix)) {
        throw new Error(`Unexpected bake output path '${relPath}' outside '${prefix}'.`);
      }
      bakedFiles.push({
        name: relPath.slice(prefix.length),
        base64: await blobToBase64(blob),
      });
    };
    fileSystem.deleteProjectFile = async () => {};
    fileSystem.loadAsset = async (assetPath) => {
      // Stale-piece cleanup runs in Node against the actual output directory.
      if (previousManifests.includes(assetPath)) throw new Error('Skip existing manifest read during MCP bake.');
      return prevLoadAsset.call(fileSystem, assetPath);
    };

    try {
      if (hasRock) await exportRock(bakedMap, bakeFolder);
      if (bakedMap.relief) await exportCliffs(bakedMap, bakeFolder);
    } finally {
      fileSystem.saveProjectFile = prevSave;
      fileSystem.deleteProjectFile = prevDelete;
      fileSystem.loadAsset = prevLoadAsset;
    }
  }

  return {
    wireMap,
    bakedFiles,
    summary: {
      archetypeId: parsedSpec.id,
      mapId,
      mapName,
      seed: candidate.provenance.seed,
      width: bakedMap.width,
      height: bakedMap.height,
      hasRock,
      rockPieceCount: bakedMap.relief?.rockPieces?.length ?? 0,
      cliffRockType: bakedMap.relief?.cliffRockType ?? palette.cliffRockType ?? null,
      atmosphereIds: bakedMap.relief?.atmosphereIds ?? [],
      diagnostics: failedDiagnostics,
    },
  };
};
