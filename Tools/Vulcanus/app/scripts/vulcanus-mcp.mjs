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
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import readline from 'node:readline';
import { build as esbuild } from 'esbuild';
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

async function listJsonFiles(dir, suffix) {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((name) => name.endsWith(suffix)).sort();
}

async function inspectKitAssets(args) {
  const projectDir = path.resolve(args.project || DEFAULT_PROJECT);
  const kitFilter = args.kitId || null;

  const materials = [];
  for (const name of await listJsonFiles(path.join(projectDir, 'materials'), '.material.json')) {
    const m = await readJson(path.join(projectDir, 'materials', name));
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
  for (const name of await listJsonFiles(path.join(projectDir, 'kits'), '.kit.json')) {
    const k = await readJson(path.join(projectDir, 'kits', name));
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

  for (const name of await listJsonFiles(path.join(projectDir, 'materials'), '.material.json')) {
    const full = path.join(projectDir, 'materials', name);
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
  for (const name of await listJsonFiles(path.join(projectDir, 'kits'), '.kit.json')) {
    const k = await readJson(path.join(projectDir, 'kits', name));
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
  for (const name of await listJsonFiles(path.join(projectDir, 'buildings'), '.building.json')) {
    buildingCount++;
    const b = await readJson(path.join(projectDir, 'buildings', name));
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
      if (url.origin !== 'http://mcp.local') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>MCP Render</title>' });
      const file = path.resolve(projectDir, '.' + decodeURIComponent(url.pathname.slice('/project'.length)));
      if (!url.pathname.startsWith('/project/') || !file.startsWith(projectDir + path.sep)) return route.abort();
      try { await route.fulfill({ body: await readFile(file) }); }
      catch { await route.fulfill({ status: 404, body: 'Missing asset' }); }
    });
    await page.goto('http://mcp.local/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    return await fn(page);
  } finally {
    await browser.close();
  }
}

async function loadKitBundle(projectDir, kitId) {
  const materialsById = {};
  for (const name of await listJsonFiles(path.join(projectDir, 'materials'), '.material.json')) {
    const m = await readJson(path.join(projectDir, 'materials', name));
    materialsById[m.id] = m;
  }
  for (const name of await listJsonFiles(path.join(projectDir, 'kits'), '.kit.json')) {
    const k = await readJson(path.join(projectDir, 'kits', name));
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
  const projFiles = await listJsonFiles(projectDir, '.vproj');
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
    for (const name of await listJsonFiles(terrainDir, '.rocktype.json')) {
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
  const projectFiles = await listJsonFiles(projectDir, '.vproj');
  if (projectFiles.length !== 1) throw new Error(`Expected one .vproj in ${projectDir}.`);
  const project = await readJson(path.join(projectDir, projectFiles[0]));
  const plantsDir = path.join(projectDir, 'plants');
  const plants = await Promise.all((await listJsonFiles(plantsDir, '.plant.json'))
    .map(file => readJson(path.join(plantsDir, file))));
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
  const elementsDir = path.join(projectDir, 'plant-elements');
  const elements = await Promise.all((await listJsonFiles(elementsDir, '.plant-element.json'))
    .map(file => readJson(path.join(elementsDir, file))));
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
