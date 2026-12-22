import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArchitectureKit } from '../../../app/src/lib/buildings/architectureKit';
import { appearanceSchema, appearanceProblems } from '../../../app/src/lib/buildings/kitAppearance';
import { buildingMaterialSchema, materialProblems, textureSizeProblem } from '../../../app/src/lib/buildings/buildingMaterial';
import { RESOURCE_ID_PATTERN } from '../../../app/src/lib/resourceIds';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function validate(root, file) {
  const base = realpathSync(root);
  function bytes(name) {
    const resolved = realpathSync(path.resolve(base, name));
    const rel = path.relative(base, resolved);
    check(!path.isAbsolute(rel) && !rel.split(path.sep).includes('..'), 'Outside project: ' + name);
    return readFileSync(resolved);
  }
  const json = name => JSON.parse(bytes(name).toString('utf8'));
  function dimensions(name) {
    const data = bytes(name);
    if (/\.png$/i.test(name)) {
      check(data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', 'Invalid PNG: ' + name);
      return [data.readUInt32BE(16), data.readUInt32BE(20)];
    }
    check(data.readUInt16LE(4) === 0xa5e0, 'Invalid Aseprite file: ' + name);
    return [data.readUInt16LE(8), data.readUInt16LE(10)];
  }
  const doc = json(file);
  check(doc.formatVersion === 1 && RESOURCE_ID_PATTERN.test(doc.id) && doc.name.trim() && /\.json$/i.test(doc.source), 'Invalid kit header: ' + file);
  const library = readdirSync(path.join(base, 'materials')).filter(f => f.endsWith('.material.json'))
    .map(f => buildingMaterialSchema.parse(json('materials/' + f)));
  check(new Set(library.map(m => m.id)).size === library.length, 'Duplicate material ID');
  for (const m of library) {
    const problems = materialProblems(m, library);
    check(!problems.length, problems.join('\n'));
    for (const name of [m.texture, ...Object.values(m.seasons ?? {})]) {
      const issue = textureSizeProblem(m, dimensions(name));
      check(!issue, name + ': ' + issue);
    }
  }
  const kit = parseArchitectureKit(doc.source, json(doc.source), library);
  const appearance = doc.appearance ? appearanceSchema.parse(doc.appearance) : kit.appearance;
  const problems = appearanceProblems(appearance, kit);
  check(!problems.length, problems.join('\n'));
  if (kit.blend) bytes(kit.blend);
  for (const id of ['floor_slab', 'exterior_wall'])
    check(kit.geometry.some(g => g.id === id), 'Missing structural piece: ' + id);
  for (const g of kit.geometry) {
    const buf = bytes(g.file);
    check(buf.toString('ascii', 0, 4) === 'glTF' && buf.readUInt32LE(4) === 2 && buf.readUInt32LE(8) === buf.length, 'Bad GLB: ' + g.file);
    const glb = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
    const positions = glb.meshes.flatMap(m => m.primitives.map(p => glb.accessors[p.attributes.POSITION]));
    for (let i = 0; i < 3; i++) {
      const lo = Math.min(...positions.map(a => a.min[i]));
      const hi = Math.max(...positions.map(a => a.max[i]));
      check(Math.abs(lo - g.bounds[0][i]) < 0.001 && Math.abs(hi - g.bounds[1][i]) < 0.001 &&
        Math.abs(hi - lo - g.sizeTiles[i]) < 0.001, 'Stale bounds: ' + g.file);
    }
    if (g.texture) {
      dimensions(g.texture);
      check(glb.meshes.every(m => m.primitives.every(p => p.attributes.TEXCOORD_0 !== undefined)), 'Missing painted UVs: ' + g.file);
    }
  }
  for (const s of kit.sprites)
    check(dimensions(s.file).every((n, i) => n === s.pixels[i] && n === s.sizeTiles[i] * 16), 'Sprite dimensions: ' + s.file);
  console.log(doc.id, kit.geometry.length, 'pieces,', kit.sprites.length, 'sprites,', library.length, 'library materials checked');
}

try {
  const [, , root, file] = process.argv;
  check(root && file, 'Usage: node check-kit.cjs PROJECT kits/slug.kit.json');
  validate(root, file);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
