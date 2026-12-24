#!/usr/bin/env node
/**
 * Minimal stdio MCP server for Vulcanus building kits and buildings.
 * Tools:
 *   - inspect_kit_assets: summarize kits, materials, geometry, sprites, profiles, modules
 *   - validate_project: validate materials, kits, manifests, and buildings against project rules
 *   - render_building: render a building via scripts/audit-buildings.mjs and return PNG/report paths
 *   - render_plant: render a plant's game-camera sprite at native resolution and integer zoom
 *
 * Uses pure Node.js built-ins (no extra npm dependencies).
 */
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import readline from 'node:readline';
import { build as esbuild } from 'esbuild';
import { findProjectFiles } from '../electron/projectFiles.ts';
import { noWorkers } from './no-workers.mjs';
import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);
const APP_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const DEFAULT_PROJECT = path.resolve(APP_DIR, '../../../Assets/Vulcan/0204project');

const readJson = async (filePath) => JSON.parse(await readFile(filePath, 'utf8'));

/** Read PNG width/height directly from the IHDR header (bytes 16..23). */
async function readPngSize(filePath) {
  const buf = await readFile(filePath);
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

/** Validate a binary glTF 2.0 header and return basic mesh metadata. */
async function inspectGlb(filePath) {
  const buf = await readFile(filePath);
  if (buf.length < 20) return { error: 'File too small for GLB header.' };
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) return { error: `Invalid GLB magic: 0x${magic.toString(16)}` };
  if (version !== 2) return { error: `Unsupported GLB version: ${version}` };
  if (length !== buf.length) return { error: `GLB length mismatch (${length} !== ${buf.length})` };
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const mesh = gltf.meshes?.[0];
  const prim = mesh?.primitives?.[0];
  if (!prim) return { error: 'Missing mesh primitive.' };
  const posAcc = gltf.accessors?.[prim.attributes?.POSITION];
  const idxAcc = gltf.accessors?.[prim.indices];
  return {
    meshes: gltf.meshes.length,
    hasNormals: prim.attributes?.NORMAL !== undefined,
    hasUv0: prim.attributes?.TEXCOORD_0 !== undefined,
    min: posAcc?.min ?? null,
    max: posAcc?.max ?? null,
    triangles: idxAcc ? Math.floor(idxAcc.count / 3) : null,
  };
}

async function inspectKitAssets(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const kitFilter = args.kitId || null;

  const materials = [];
  for (const name of await findProjectFiles(projectDir, '.material.json')) {
    const m = await readJson(path.join(projectDir, name));
    if (kitFilter && !m.id.startsWith(kitFilter.split(':')[0] + ':')) continue;
    materials.push({
      id: m.id,
      category: m.category,
      tilePixels: m.tilePixels,
      borderPixels: m.borderPixels ?? 0,
      roofWear: m.roofWear ?? null,
      texture: m.texture,
    });
  }

  const kits = [];
  for (const name of await findProjectFiles(projectDir, '.kit.json')) {
    const k = await readJson(path.join(projectDir, name));
    if (kitFilter && k.id !== kitFilter) continue;
    const manifestPath = path.join(projectDir, k.source);
    let manifestSummary = null;
    if (existsSync(manifestPath)) {
      const man = await readJson(manifestPath);
      manifestSummary = {
        geometry: (man.geometry ?? []).map((g) => ({
          id: g.id,
          category: g.category,
          sizeTiles: g.sizeTiles,
          bounds: g.bounds,
          material: g.material ?? null,
          texture: g.texture ?? null,
          stretch: g.stretch ?? null,
        })),
        sprites: (man.sprites ?? []).map((s) => ({
          id: s.id,
          category: s.category,
          pixels: s.pixels,
          placement: s.placement,
        })),
        profiles: (man.profiles ?? []).map((p) => p.id),
      };
    }
    kits.push({
      id: k.id,
      name: k.name,
      source: k.source,
      modules: (k.appearance?.modules ?? []).map((m) => m.id),
      pieces: k.appearance?.pieces ?? {},
      manifest: manifestSummary,
    });
  }

  return { projectDir, kits, materials };
}

async function validateProject(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const errors = [];
  const materials = new Map();

  for (const name of await findProjectFiles(projectDir, '.material.json')) {
    const full = path.join(projectDir, name);
    const m = await readJson(full);
    if (!m.id || !m.category || !Array.isArray(m.tilePixels)) {
      errors.push(`${name}: missing required id/category/tilePixels`);
      continue;
    }
    materials.set(m.id, m);
    if (m.texture && m.texture.toLowerCase().endsWith('.png')) {
      const texPath = path.join(projectDir, m.texture);
      if (!existsSync(texPath)) {
        errors.push(`${name}: missing texture ${m.texture}`);
      } else {
        const size = await readPngSize(texPath);
        const bp = m.borderPixels ?? 0;
        const expW = m.tilePixels[0] + 2 * bp;
        const expH = m.tilePixels[1] + 2 * bp;
        if (size && (size[0] !== expW || size[1] !== expH)) {
          errors.push(`${name}: PNG size ${size[0]}x${size[1]} != expected ${expW}x${expH} (tilePixels + 2*borderPixels)`);
        }
      }
    }
  }

  const kits = new Map();
  const kitModules = new Map();
  for (const name of await findProjectFiles(projectDir, '.kit.json')) {
    const k = await readJson(path.join(projectDir, name));
    kits.set(k.id, k);
    kitModules.set(k.id, new Set((k.appearance?.modules ?? []).map((m) => m.id)));
    const manifestPath = path.join(projectDir, k.source);
    if (!existsSync(manifestPath)) {
      errors.push(`${name}: missing manifest ${k.source}`);
      continue;
    }
    const manifestDir = path.dirname(manifestPath);
    const man = await readJson(manifestPath);
    const geomById = new Map();
    const spriteById = new Map();
    const profileIds = new Set((man.profiles ?? []).map((p) => p.id));

    for (const g of man.geometry ?? []) {
      geomById.set(g.id, g);
      const gp = path.join(manifestDir, g.file);
      if (!existsSync(gp)) {
        errors.push(`${name}: missing geometry ${g.file}`);
      } else {
        const info = await inspectGlb(gp);
        if (info.error) errors.push(`${name} (${g.file}): ${info.error}`);
      }
      if (g.texture && !existsSync(path.join(manifestDir, g.texture))) {
        errors.push(`${name}: missing painted texture ${g.texture}`);
      }
      if (g.material && !materials.has(g.material)) {
        errors.push(`${name} (${g.id}): unknown material ${g.material}`);
      }
    }
    for (const s of man.sprites ?? []) {
      spriteById.set(s.id, s);
      const sp = path.join(manifestDir, s.file);
      if (!existsSync(sp)) {
        errors.push(`${name}: missing sprite ${s.file}`);
      } else if (sp.toLowerCase().endsWith('.png')) {
        const size = await readPngSize(sp);
        if (size && (size[0] !== s.pixels[0] || size[1] !== s.pixels[1])) {
          errors.push(`${name} (${s.id}): PNG size ${size[0]}x${size[1]} != manifest ${s.pixels[0]}x${s.pixels[1]}`);
        }
      }
    }

    const pieces = k.appearance?.pieces ?? {};
    const effectiveRoll = pieces.rollProfile === undefined ? 'thatch_roll' : pieces.rollProfile;
    if (effectiveRoll && !profileIds.has(effectiveRoll)) {
      errors.push(`${name}: appearance.pieces.rollProfile references missing ${effectiveRoll}`);
    }
    for (const [field, val] of Object.entries(pieces)) {
      if (!val || field === 'rollProfile') continue;
      if (field === 'roofMaterial' || field === 'ridgeMaterial') {
        const mat = materials.get(val);
        if (!mat) errors.push(`${name}: appearance.pieces.${field} missing material ${val}`);
        else if (mat.category !== 'roof') errors.push(`${name}: appearance.pieces.${field} material ${val} must have category "roof" (has "${mat.category}")`);
      } else if (['wall', 'gableFill', 'frame', 'cornerPost', 'lintel', 'foundation', 'trim', 'frieze', 'wainscot', 'stairs', 'deck'].includes(field)) {
        if (!materials.has(val)) errors.push(`${name}: appearance.pieces.${field} missing material ${val}`);
      } else if (['ridgeProfile', 'saddleProfile'].includes(field)) {
        if (!profileIds.has(val)) errors.push(`${name}: appearance.pieces.${field} missing profile ${val}`);
      } else if (['rake', 'eave', 'ridge', 'doorSurround', 'windowSurround', 'railing', 'merlon'].includes(field)) {
        if (!geomById.has(val)) errors.push(`${name}: appearance.pieces.${field} missing geometry ${val}`);
      } else if (!spriteById.has(val)) {
        errors.push(`${name}: appearance.pieces.${field} missing sprite ${val}`);
      }
    }
  }

  let buildingCount = 0;
  for (const name of await findProjectFiles(projectDir, '.building.json')) {
    buildingCount++;
    const b = await readJson(path.join(projectDir, name));
    for (const req of ['formatVersion', 'id', 'name', 'kit', 'floors', 'roof']) {
      if (b[req] === undefined) errors.push(`${name}: missing required top-level field "${req}"`);
    }
    if (b.kit && !kits.has(b.kit)) errors.push(`${name}: unknown kit "${b.kit}"`);
    if (b.massing && Array.isArray(b.floors) && b.floors[0]?.footprint) {
      const ext = (b.massing.blocks ?? []).reduce((sum, blk) => sum + blk.width * blk.depth, 0);
      const intr = b.floors[0].footprint.reduce((sum, rect) => sum + rect.width * rect.depth, 0);
      if (intr <= ext) errors.push(`${name}: compact exterior (${ext}) must occupy fewer tiles than interior (${intr})`);
      const mods = kitModules.get(b.kit);
      if (mods) {
        for (const f of b.massing.features ?? []) {
          if (!mods.has(f.module)) errors.push(`${name}: feature "${f.id}" references missing module "${f.module}"`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    counts: { materials: materials.size, kits: kits.size, buildings: buildingCount },
    errors,
  };
}

async function withRenderBrowser(projectDir, entryPoint, fn) {
  const bundle = await esbuild({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: 'iife',
    absWorkingDir: APP_DIR,
    plugins: [noWorkers],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
    alias: { fengari: path.resolve(APP_DIR, 'node_modules/fengari-web/dist/fengari-web.bundle.js') },
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
  });
  const channel = process.platform === 'win32' ? 'msedge' : 'chromium';
  const browser = await chromium.launch({
    channel,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://mcp.local') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>MCP Render</title>' });
      const file = path.resolve(projectDir, '.' + decodeURIComponent(url.pathname.slice('/project'.length)));
      if (!url.pathname.startsWith('/project/') || !file.startsWith(projectDir + path.sep)) return route.abort();
      try { await route.fulfill({ body: await readFile(file) }); }
      catch { await route.fulfill({ status: 404, body: 'Missing asset' }); }
    });
    await page.goto('https://mcp.local/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    return await fn(page);
  } finally {
    await browser.close();
  }
}

async function loadKitBundle(projectDir, kitId) {
  const materialsById = {};
  for (const name of await findProjectFiles(projectDir, '.material.json')) {
    const m = await readJson(path.join(projectDir, name));
    materialsById[m.id] = m;
  }
  for (const name of await findProjectFiles(projectDir, '.kit.json')) {
    const k = await readJson(path.join(projectDir, name));
    if (k.id !== kitId) continue;
    const manifestPath = path.join(projectDir, k.source);
    const man = await readJson(manifestPath);
    const manifestDirUrl = '/project/' + path.posix.dirname(k.source.replace(/\\/g, '/'));
    return { kit: k, manifest: man, manifestDirUrl, materialsById };
  }
  throw new Error(`Unknown kit "${kitId}".`);
}

async function renderKitPart(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const { kit, manifest, manifestDirUrl, materialsById } = await loadKitBundle(projectDir, args.kitId);
  const entry = (manifest.geometry ?? []).find((g) => g.id === args.partId);
  if (!entry) throw new Error(`Kit "${args.kitId}" has no geometry piece "${args.partId}".`);
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', 'mcp-parts'));
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `${args.partId}.png`);
  const res = await withRenderBrowser(projectDir, 'scripts/mcp-pieces-browser.js', (page) =>
    page.evaluate((input) => window.mcpRenderPieces(input), {
      placements: [{ entry }],
      manifestDirUrl,
      materialsById,
      orbitSun: kit.appearance?.orbitSun,
      orbitAmbient: kit.appearance?.orbitAmbient,
      size: args.size || 384,
    }),
  );
  await writeFile(outFile, Buffer.from(res.png, 'base64'));
  return { image: outFile, width: res.width, height: res.height, bounds: res.bounds };
}

async function renderFeature(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const { kit, manifest, manifestDirUrl, materialsById } = await loadKitBundle(projectDir, args.kitId);
  const mod = (kit.appearance?.modules ?? []).find((m) => m.id === args.featureId);
  if (!mod) throw new Error(`Kit "${args.kitId}" has no module/feature "${args.featureId}".`);
  const geomById = new Map((manifest.geometry ?? []).map((g) => [g.id, g]));
  const placements = (mod.pieces ?? []).map((p) => {
    const entry = geomById.get(p.piece);
    if (!entry) throw new Error(`Module "${mod.id}" references missing piece "${p.piece}".`);
    return { entry, x: p.x ?? 0, y: p.y ?? 0, up: p.up ?? 0, turn: p.turn ?? 0 };
  });
  if (!placements.length) throw new Error(`Module "${mod.id}" has no open pieces to render.`);
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', 'mcp-features'));
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `${mod.id}.png`);
  const res = await withRenderBrowser(projectDir, 'scripts/mcp-pieces-browser.js', (page) =>
    page.evaluate((input) => window.mcpRenderPieces(input), {
      placements,
      manifestDirUrl,
      materialsById,
      orbitSun: kit.appearance?.orbitSun,
      orbitAmbient: kit.appearance?.orbitAmbient,
      size: args.size || 448,
    }),
  );
  await writeFile(outFile, Buffer.from(res.png, 'base64'));
  return { image: outFile, width: res.width, height: res.height, bounds: res.bounds };
}

async function renderCliff(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const projFiles = await findProjectFiles(projectDir, '.vproj');
  const project = projFiles.length ? await readJson(path.join(projectDir, projFiles[0])) : {};
  // Load terrain palette and *.rocktype.json files from project root / terrain/.
  const paletteCandidates = [
    path.join(projectDir, 'terrain.terrainpalette'),
    path.join(projectDir, 'terrain.palette.json'),
    path.join(projectDir, 'terrain-palette.json'),
  ];
  let palette = null;
  for (const c of paletteCandidates) {
    if (existsSync(c)) {
      palette = await readJson(c);
      break;
    }
  }
  const rockTypes = [...(palette?.rockTypes ?? [])].filter((t) => t && typeof t === 'object' && t.id);
  const terrainDir = path.join(projectDir, 'terrain');
  if (existsSync(terrainDir)) {
    for (const name of await findProjectFiles(terrainDir, '.rocktype.json')) {
      const rt = await readJson(path.join(terrainDir, name));
      const fallbackId = path.basename(name, '.rocktype.json');
      if (!rt.id) rt.id = fallbackId;
      if (!rockTypes.some((t) => t.id === rt.id)) rockTypes.push(rt);
    }
  }
  if (!rockTypes.length) throw new Error(`No rock types found in ${projectDir}.`);
  const typeId = args.typeId || rockTypes[0].id;
  if (!rockTypes.some((t) => t.id === typeId)) {
    throw new Error(`Unknown rock type "${typeId}". Available: ${rockTypes.map((t) => t.id).join(', ')}`);
  }
  const mergedPalette = { ...(palette ?? {}), rockTypes };
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', 'mcp-cliffs'));
  await mkdir(outDir, { recursive: true });
  const slug = typeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outFile = path.join(outDir, `${slug}.png`);
  const res = await withRenderBrowser(projectDir, 'scripts/mcp-render-browser.js', (page) =>
    page.evaluate((input) => window.mcpRenderCliff(input), {
      typeId,
      palette: mergedPalette,
      project,
      scale: args.scale || 3,
    }),
  );
  await writeFile(outFile, Buffer.from(res.png, 'base64'));
  return { image: outFile, typeId, width: res.width, height: res.height, bakeSize: res.bakeSize };
}

async function renderBuilding(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const house = String(args.house || '').trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(house)) {
    throw new Error('Expected "house" slug matching /^[a-zA-Z0-9_-]+$/ (e.g. "minoan_sanctuary").');
  }
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', `mcp-${house}`));
  const material = args.material || 'authored';
  const seed = args.seed || 'authored';
  try {
    await execFileAsync(
      process.execPath,
      ['scripts/audit-buildings.mjs', '--project', projectDir, '--houses', house, '--materials', material, '--seeds', seed, '--out', outDir],
      { cwd: APP_DIR, maxBuffer: 10 * 1024 * 1024 },
    );
  } catch (err) {
    // audit-buildings.mjs exits with code 1 when edge-coverage checks fail, even after writing report.json and PNGs.
    if (!existsSync(path.join(outDir, 'report.json'))) throw err;
  }
  const report = await readJson(path.join(outDir, 'report.json'));
  return {
    outDir,
    image: report.cases?.[0]?.image ? path.join(outDir, report.cases[0].image) : null,
    overlay: report.cases?.[0]?.overlay ? path.join(outDir, report.cases[0].overlay) : null,
    report,
  };
}

async function renderPlant(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const projectFiles = await findProjectFiles(projectDir, '.vproj');
  if (projectFiles.length !== 1) throw new Error(`Expected one .vproj in ${projectDir}.`);
  const project = await readJson(path.join(projectDir, projectFiles[0]));
  const plants = await Promise.all((await findProjectFiles(projectDir, '.plant.json'))
    .map(file => readJson(path.join(projectDir, file))));
  const plant = plants.find(entry => entry.id === args.plantId);
  if (!plant) throw new Error(`Unknown plant "${args.plantId}". Available: ${plants.map(entry => entry.id).join(', ')}`);
  const seed = args.seed ?? plant.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 2147483647) throw new Error('Seed must be an integer from 0 to 2147483647.');
  const bend = args.bend ?? 0;
  const windPixels = plant.windPixels ?? 0;
  if (!Number.isInteger(bend) || bend < 0 || bend > windPixels)
    throw new Error(`Bend must be a whole-pixel pose from 0 to ${windPixels} for ${plant.id}.`);
  const scale = args.scale ?? 8;
  if (!Number.isInteger(scale) || scale < 1 || scale > 16) throw new Error('Scale must be an integer from 1 to 16.');
  const elements = await Promise.all((await findProjectFiles(projectDir, '.plant-element.json'))
    .map(file => readJson(path.join(projectDir, file))));
  const res = await withRenderBrowser(projectDir, 'scripts/mcp-plant-browser.js', page =>
    page.evaluate(input => window.mcpRenderPlant(input), { plant: { ...plant, seed }, elements, project, scale, bend }));
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', 'mcp-plants'));
  await mkdir(outDir, { recursive: true });
  const stem = `${plant.id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${seed}${bend ? `-bend-${bend}` : ''}`;
  const image = path.join(outDir, `${stem}.png`);
  const preview = path.join(outDir, `${stem}-${scale}x.png`);
  await writeFile(image, Buffer.from(res.png, 'base64'));
  await writeFile(preview, Buffer.from(res.preview, 'base64'));
  return { plantId: plant.id, seed, bend, image, preview, width: res.width, height: res.height,
    artWidth: res.artWidth, artHeight: res.artHeight, spriteSize: plant.spriteSize, scale };
}

async function loadTerrainPaletteFromProject(projectDir) {
  const manifestPath = path.join(projectDir, 'terrain.terrainpalette');
  const manifest = await readJson(manifestPath);
  const surfaces = [];
  const transitions = [];
  for (const ref of manifest.surfaces ?? []) {
    const { transitions: edges = [], ...surface } = await readJson(path.join(projectDir, ref));
    surfaces.push(surface);
    for (const edge of edges) transitions.push({ ...edge, from: surface.id });
  }
  const rockTypes = [];
  for (const ref of manifest.rockTypes ?? []) {
    const rockType = await readJson(path.join(projectDir, ref));
    rockTypes.push(rockType);
  }
  return { ...manifest, surfaces, transitions, rockTypes };
}

async function loadIslandInputs(projectDir, archetypeId) {
  const projFiles = await findProjectFiles(projectDir, '.vproj');
  if (projFiles.length !== 1) throw new Error(`Expected one .vproj in ${projectDir}.`);
  const project = await readJson(path.join(projectDir, projFiles[0]));

  const specs = await Promise.all(
    (await findProjectFiles(projectDir, '.island-specification.json'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const rawSpec = specs.find((entry) => entry.id === archetypeId);
  if (!rawSpec) {
    throw new Error(
      `Unknown archetype "${archetypeId}". Available: ${specs.map((entry) => entry.id).join(', ')}`,
    );
  }
  const biomes = await Promise.all(
    (await findProjectFiles(projectDir, '.biome.json')).map((file) => readJson(path.join(projectDir, file))),
  );
  const spec = (() => {
    const biomeId = rawSpec.intent?.biome;
    if (!biomeId) return rawSpec;
    const biome = biomes.find((entry) => entry.id === biomeId);
    if (!biome) {
      throw new Error(
        `Unknown biome "${biomeId}" referenced by "${rawSpec.id}". Available: ${biomes.map((entry) => entry.id).join(', ') || 'none'}`,
      );
    }
    const intent = rawSpec.intent;
    const hasIslandMusic = intent.musicCue !== undefined || intent.musicPreset !== undefined;
    const surfacePalette =
      biome.surfacePalette || intent.surfacePalette
        ? { ...biome.surfacePalette, ...intent.surfacePalette }
        : undefined;
    const geography =
      intent.geography && biome.climate && intent.geography.climate === undefined
        ? { ...intent.geography, climate: biome.climate }
        : intent.geography;
    return {
      ...rawSpec,
      intent: {
        ...intent,
        ...(geography ? { geography } : {}),
        ...(surfacePalette ? { surfacePalette } : {}),
        cliffRockType: intent.cliffRockType ?? biome.cliffRockType,
        atmosphereIds: intent.atmosphereIds ?? (biome.atmosphereIds ? [...biome.atmosphereIds] : undefined),
        oceanProfile: intent.oceanProfile ?? biome.oceanProfile,
        musicCue: hasIslandMusic ? intent.musicCue : biome.musicCue,
        musicPreset: hasIslandMusic ? intent.musicPreset : biome.musicPreset,
      },
    };
  })();

  const definitions = await Promise.all(
    (await findProjectFiles(projectDir, '.island-element.json'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const objects = await Promise.all(
    (await findProjectFiles(projectDir, '.object.json'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const entityTypes = await Promise.all(
    (await findProjectFiles(projectDir, '.entity.json'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const buildings = await Promise.all(
    (await findProjectFiles(projectDir, '.building.json'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const buildingExtents = {};
  const bakedDir = path.join(projectDir, 'buildings', 'baked');
  if (existsSync(bakedDir)) {
    for (const file of await findProjectFiles(bakedDir, '.vbuild')) {
      const data = await readJson(path.join(bakedDir, file));
      if (data.buildingId && data.extent) buildingExtents[data.buildingId] = data.extent;
    }
  }
  // Fallback for buildings whose exterior hasn't been baked yet so planning tests still run.
  for (const b of buildings) {
    if (!buildingExtents[b.id] && b.massing?.blocks?.length) {
      const minX = Math.min(...b.massing.blocks.map((bl) => bl.x));
      const minY = Math.min(...b.massing.blocks.map((bl) => bl.y));
      const maxX = Math.max(...b.massing.blocks.map((bl) => bl.x + bl.width));
      const maxY = Math.max(...b.massing.blocks.map((bl) => bl.y + bl.depth));
      buildingExtents[b.id] = { x: minX, y: minY, width: maxX - minX, depth: maxY - minY };
    }
  }
  const tilesets = await Promise.all(
    (await findProjectFiles(projectDir, '.vts'))
      .map((file) => readJson(path.join(projectDir, file))),
  );
  const palette = await loadTerrainPaletteFromProject(projectDir);
  return {
    specification: spec,
    definitions,
    objects,
    entityTypes,
    buildings,
    buildingExtents,
    tilesets,
    palette,
    project,
  };
}

async function renderIsland(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const inputs = await loadIslandInputs(projectDir, args.archetypeId);
  const seed = Number.isInteger(args.seed) ? args.seed : 42;
  const pixelsPerTile = Number.isFinite(args.pixelsPerTile) ? args.pixelsPerTile : 10;

  const res = await withRenderBrowser(projectDir, 'scripts/mcp-island-browser.js', (page) =>
    page.evaluate((input) => window.mcpRenderIsland(input), {
      ...inputs,
      seed,
      pixelsPerTile,
    }),
  );

  const outDir = path.resolve(args.out || path.join(APP_DIR, 'building-audit-results', 'mcp-islands'));
  await mkdir(outDir, { recursive: true });
  const slug = `${inputs.specification.id.replace(/[^a-zA-Z0-9_-]/g, '_')}-seed-${seed}`;
  const schematic = path.join(outDir, `${slug}-schematic.png`);
  await writeFile(schematic, Buffer.from(res.pngSchematic, 'base64'));
  let outdoor = null;
  if (res.pngOutdoor) {
    outdoor = path.join(outDir, `${slug}-outdoor.png`);
    await writeFile(outdoor, Buffer.from(res.pngOutdoor, 'base64'));
  }
  return {
    ...res.summary,
    schematic,
    outdoor,
    outdoorWidth: res.outdoorWidth,
    outdoorHeight: res.outdoorHeight,
    ...(res.outdoorError ? { outdoorError: res.outdoorError } : {}),
  };
}

async function bakeIsland(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const inputs = await loadIslandInputs(projectDir, args.archetypeId);
  const seed = args.seed ?? 42;
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    throw new Error('Seed must be an integer from 0 to 4294967295.');
  }

  const [specNs, specLocal] = inputs.specification.id.includes(':')
    ? inputs.specification.id.split(':')
    : ['base', inputs.specification.id];
  const prefix = inputs.project.idPrefix || specNs || 'base';
  const defaultLocal = `${specLocal.replace(/[^a-zA-Z0-9_]+/g, '_')}_seed_${seed}`;
  const mapId = String(args.mapId || `${prefix}:${defaultLocal}`).trim();
  if (!/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(mapId)) {
    throw new Error(`Invalid mapId "${mapId}". Expected namespaced ID like "base:hades_test".`);
  }
  const mapName = String(args.mapName || `${inputs.specification.name} (Seed ${seed})`).trim();
  if (!mapName) throw new Error('mapName must not be empty.');

  const stem = String(args.stem || mapId.split(':')[1]).trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(stem)) {
    throw new Error(`Invalid stem "${stem}". Expected /^[a-zA-Z0-9_-]+$/.`);
  }

  const mapsDir = path.resolve(args.out || path.join(projectDir, 'maps'));
  // Baking a map again overwrites it wherever it was moved.
  const existing = args.out ? undefined
    : (await findProjectFiles(projectDir, '.vmap')).find((file) => path.posix.basename(file) === `${stem}.vmap`);
  const mapPath = existing ? path.join(projectDir, existing) : path.join(mapsDir, `${stem}.vmap`);
  const outDir = path.dirname(mapPath);
  const overwrite = args.overwrite ?? true;
  if (!overwrite && existsSync(mapPath)) {
    throw new Error(`Map file already exists and overwrite=false: ${mapPath}`);
  }

  const bakeDir = path.join(mapsDir, 'baked', stem);
  const bakeFolder = `maps/baked/${stem}`;
  const res = await withRenderBrowser(projectDir, 'scripts/mcp-island-browser.js', (page) =>
    page.evaluate((input) => window.mcpBakeIsland(input), {
      ...inputs,
      seed,
      mapId,
      mapName,
      bakeFolder,
    }),
  );

  await mkdir(outDir, { recursive: true });
  const schemaAbs = path.resolve(APP_DIR, '../../../Schemas/map.schema.json');
  const schemaRel = path.relative(outDir, schemaAbs).replace(/\\/g, '/');
  const mapDoc = { $schema: schemaRel, ...res.wireMap };
  await writeFile(mapPath, JSON.stringify(mapDoc, null, 2) + '\n', 'utf8');

  const deletedStaleFiles = [];
  const deleteStale = async (names) => {
    for (const stale of names) {
      const stalePath = path.join(bakeDir, stale);
      if (!existsSync(stalePath)) continue;
      await unlink(stalePath);
      deletedStaleFiles.push(stale);
    }
  };
  const artFiles = (name) => [`${name}.png`, `${name}_normal.png`, `${name}.glb`];
  const cliffManifestPath = path.join(bakeDir, 'cliffs.vcliff');
  const previousSquares = existsSync(cliffManifestPath) ? (await readJson(cliffManifestPath)).squares : [];
  // Read before the new files take their place.
  const rockManifestPath = path.join(bakeDir, 'rock.vrock');
  let previousPieces = [];
  if (existsSync(rockManifestPath)) {
    try {
      previousPieces = (await readJson(rockManifestPath)).pieces ?? [];
    } catch {
      previousPieces = [];
    }
  }
  let rockPieces = [];
  if (res.bakedFiles.length) {
    await mkdir(bakeDir, { recursive: true });
    for (const file of res.bakedFiles) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(file.name)) {
        throw new Error(`Unexpected baked filename "${file.name}".`);
      }
      await writeFile(path.join(bakeDir, file.name), Buffer.from(file.base64, 'base64'));
    }
  }
  const baked = (name) => res.bakedFiles.find((file) => file.name === name);
  const cliffManifest = baked('cliffs.vcliff');
  const squares = cliffManifest ? JSON.parse(Buffer.from(cliffManifest.base64, 'base64').toString('utf8')).squares : [];
  if (!cliffManifest) await deleteStale(['cliffs.vcliff']);
  await deleteStale(previousSquares.filter(({ name }) => !squares.some((square) => square.name === name))
    .flatMap(({ name }) => artFiles(name)));
  if (res.summary.hasRock) {
    const manifestFile = baked('rock.vrock');
    if (manifestFile) {
      rockPieces = JSON.parse(Buffer.from(manifestFile.base64, 'base64').toString('utf8')).pieces ?? [];
    }
    for (const oldName of previousPieces) {
      if (rockPieces.includes(oldName)) continue;
      await deleteStale(artFiles(oldName));
    }
  }

  return {
    ...res.summary,
    stem,
    mapPath,
    bakeDir: res.bakedFiles.length ? bakeDir : null,
    rockFileCount: res.bakedFiles.filter(({ name }) => !name.startsWith('cliff')).length,
    cliffSquares: squares.length,
    rockPieces,
    ...(deletedStaleFiles.length ? { deletedStaleFiles } : {}),
  };
}

async function renderMusic(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const unityRoot = path.resolve(APP_DIR, '../../..');
  const apolloDist = path.join(unityRoot, 'Tools', 'Apollo', 'dist', 'index.js');
  if (!existsSync(apolloDist)) {
    throw new Error(`Apollo is not built at ${apolloDist}. Run "npm run build" in Tools/Apollo.`);
  }
  const cueId = String(args.cueId || '').trim();
  if (!cueId) throw new Error('Expected namespaced "cueId" (e.g. "base:hades-descent").');
  if (args.midiPath && !args.soundFont) {
    throw new Error('Importing a new cue requires "soundFont" path.');
  }

  // Run Apollo in a child process so FluidSynth WASM's stdout noise cannot corrupt MCP JSON-RPC.
  const payload = JSON.stringify({
    apolloDist,
    project: { unityRoot, musicDir: path.join(projectDir, 'music') },
    cueId,
    midiPath: args.midiPath ? path.resolve(args.midiPath) : null,
    soundFont: args.soundFont ? path.resolve(args.soundFont) : null,
    tracks: Array.isArray(args.tracks) ? args.tracks : undefined,
  });
  const cliPath = path.join(APP_DIR, 'scripts', 'apollo-render-cli.mjs');
  const { stderr } = await execFileAsync(process.execPath, [cliPath], {
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, APOLLO_MCP_INPUT: payload },
  });
  const line = stderr.split(/\r?\n/).find((l) => l.startsWith('APOLLO_PATHS='));
  if (!line) throw new Error(`Apollo completed without reporting cue paths.\n${stderr}`);
  const paths = JSON.parse(line.slice('APOLLO_PATHS='.length));
  const manifest = await readJson(path.join(paths.unity, 'cue.apollocue'));
  return {
    cueId,
    sourceDir: paths.source,
    unityDir: paths.unity,
    bpm: manifest.bpm,
    loopBars: manifest.loopBars,
    stems: (manifest.stems ?? []).map((s) => s.id),
    presets: (manifest.presets ?? []).map((p) => p.id),
  };
}

const TOOLS = [
  {
    name: 'render_plant',
    description: 'Render an authored Vulcanus plant through the game camera. Returns a transparent sprite PNG and an integer-zoom preview.',
    inputSchema: {
      type: 'object',
      required: ['plantId'],
      properties: {
        plantId: { type: 'string', description: 'Namespaced plant ID, for example base:coastal-scrub.' },
        seed: { type: 'integer', minimum: 0, maximum: 2147483647, description: 'Override the authored seed for this render.' },
        bend: { type: 'integer', minimum: 0, maximum: 2, description: 'Optional whole-pixel gust pose up to the plant’s authored wind strength.' },
        scale: { type: 'integer', minimum: 1, maximum: 16, description: 'Integer preview zoom (default 8).' },
        project: { type: 'string', description: 'Optional Vulcanus project directory.' },
        out: { type: 'string', description: 'Optional PNG output directory.' },
      },
    },
  },
  {
    name: 'inspect_kit_assets',
    description: 'Inspect kits, materials (categories, tilePixels, borderPixels), geometry bounds, sprites, profiles, and modules in a Vulcanus project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        kitId: { type: 'string', description: 'Optional namespaced kit ID filter (e.g. "minoan:building_kit").' },
      },
    },
  },
  {
    name: 'validate_project',
    description: 'Validate materials (PNG sizes + borderPixels), kits (manifests, GLBs, appearance piece categories, rollProfile), and buildings (required fields, interior > exterior area, modules).',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
      },
    },
  },
  {
    name: 'render_building',
    description: 'Render a building headlessly using Vulcanus audit-buildings.mjs and return the PNG path, edge overlay path, and report metrics.',
    inputSchema: {
      type: 'object',
      required: ['house'],
      properties: {
        house: { type: 'string', description: 'Building file slug without .building.json (e.g. "minoan_sanctuary").' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        material: { type: 'string', description: 'Roof material override or "authored" (default).' },
        seed: { type: 'string', description: 'Adornment seed or "authored" (default).' },
        out: { type: 'string', description: 'Optional output directory for rendered PNGs and report.json.' },
      },
    },
  },
  {
    name: 'render_kit_part',
    description: 'Render a single GLB kit piece (painted or repeating material) headlessly in Three.js and return the PNG path.',
    inputSchema: {
      type: 'object',
      required: ['kitId', 'partId'],
      properties: {
        kitId: { type: 'string', description: 'Namespaced kit ID (e.g. "minoan:building_kit").' },
        partId: { type: 'string', description: 'Geometry ID in the kit manifest (e.g. "minoan_column").' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        size: { type: 'number', description: 'Square output image size in pixels (default 384).' },
        out: { type: 'string', description: 'Optional output directory.' },
      },
    },
  },
  {
    name: 'render_feature',
    description: 'Render a kit module/feature (composed of its GLB pieces at their offsets) headlessly and return the PNG path.',
    inputSchema: {
      type: 'object',
      required: ['kitId', 'featureId'],
      properties: {
        kitId: { type: 'string', description: 'Namespaced kit ID (e.g. "minoan:building_kit").' },
        featureId: { type: 'string', description: 'Module ID in kit.appearance.modules (e.g. "ruined-colonnade").' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        size: { type: 'number', description: 'Square output image size in pixels (default 448).' },
        out: { type: 'string', description: 'Optional output directory.' },
      },
    },
  },
  {
    name: 'render_cliff',
    description: 'Render a cliff/rock type using Vulcanus RockTypePreview bakeRock pipeline and return the PNG path.',
    inputSchema: {
      type: 'object',
      properties: {
        typeId: { type: 'string', description: 'Rock type ID (defaults to first rock type in project palette).' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        scale: { type: 'number', description: 'Pixel upscale factor (default 3).' },
        out: { type: 'string', description: 'Optional output directory.' },
      },
    },
  },
  {
    name: 'render_island',
    description: 'Generate an island archetype for a seed and render both a 2D schematic PNG and an outdoors 3D game-camera PNG (painted ground, cliffs, baked rock formations, vegetation and standalone rock pieces).',
    inputSchema: {
      type: 'object',
      required: ['archetypeId'],
      properties: {
        archetypeId: { type: 'string', description: 'Namespaced island archetype ID (e.g. "base:wilderness-island").' },
        seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'Generation seed (default 42).' },
        pixelsPerTile: { type: 'number', minimum: 4, maximum: 16, description: 'Outdoors render pixels per tile (default 10).' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        out: { type: 'string', description: 'Optional PNG output directory.' },
      },
    },
  },
  {
    name: 'bake_island',
    description: 'Generate an island archetype for a seed, bake it into a Unity-ready outdoor .vmap file, and export baked/<stem>/rock.vrock and cliffs.vcliff plus their GLB meshes and PNG textures.',
    inputSchema: {
      type: 'object',
      required: ['archetypeId'],
      properties: {
        archetypeId: { type: 'string', description: 'Namespaced island archetype ID (e.g. "base:hades-island").' },
        seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'Generation seed (default 42).' },
        mapId: { type: 'string', description: 'Optional namespaced map ID (e.g. "base:hades_test").' },
        mapName: { type: 'string', description: 'Optional display name for the baked map.' },
        stem: { type: 'string', description: 'Optional output filename stem without .vmap (defaults to mapId local part).' },
        overwrite: { type: 'boolean', description: 'Whether to overwrite an existing .vmap (default true).' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
        out: { type: 'string', description: 'Optional output directory (defaults to <project>/maps).' },
      },
    },
  },
  {
    name: 'render_music',
    description: 'Import a MIDI + SoundFont (when midiPath is provided) or re-render an existing Apollo cue into Assets/Content/Music/<namespace>/<cue>/cue.apollocue and shared stems.',
    inputSchema: {
      type: 'object',
      required: ['cueId'],
      properties: {
        cueId: { type: 'string', description: 'Namespaced cue ID (e.g. "base:hades-descent").' },
        midiPath: { type: 'string', description: 'Optional MIDI file to import as a new cue.' },
        soundFont: { type: 'string', description: 'SoundFont (.sf2/.sf3) path required when importing a new cue.' },
        tracks: { type: 'array', items: { type: 'integer' }, description: 'Optional note-bearing track indices to include on import.' },
        project: { type: 'string', description: 'Optional path to Vulcanus project directory.' },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'notifications/initialized') return;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'vulcanus-mcp', version: '0.1.0' },
      },
    });
    return;
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    try {
      let data;
      if (params.name === 'inspect_kit_assets') data = await inspectKitAssets(params.arguments ?? {});
      else if (params.name === 'validate_project') data = await validateProject(params.arguments ?? {});
      else if (params.name === 'render_building') data = await renderBuilding(params.arguments ?? {});
      else if (params.name === 'render_kit_part') data = await renderKitPart(params.arguments ?? {});
      else if (params.name === 'render_feature') data = await renderFeature(params.arguments ?? {});
      else if (params.name === 'render_cliff') data = await renderCliff(params.arguments ?? {});
      else if (params.name === 'render_plant') data = await renderPlant(params.arguments ?? {});
      else if (params.name === 'render_island') data = await renderIsland(params.arguments ?? {});
      else if (params.name === 'bake_island') data = await bakeIsland(params.arguments ?? {});
      else if (params.name === 'render_music') data = await renderMusic(params.arguments ?? {});
      else throw new Error(`Unknown tool: ${params.name}`);
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }] },
      });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
