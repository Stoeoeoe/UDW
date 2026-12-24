// From the repository, after rendering the four examples (see SKILL.md).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../', import.meta.url));
const app = path.resolve(skill, '../../app');
const repo = path.resolve(app, '../../..');
const project = path.join(repo, 'Assets/Vulcan/0204project');
const require = createRequire(path.join(app, 'package.json'));
const { buildSync } = require('esbuild');
const { zipSync } = require('fflate');
const Ajv = require('ajv');
const [audit, blender, output, aseprite] = process.argv.slice(2);
if (!aseprite) throw Error('Expected AUDIT_FOLDER BLENDER_EXECUTABLE OUTPUT.zip ASEPRITE_EXECUTABLE');
const temp = mkdtempSync(path.join(repo, 'Temp/kit-pack-'));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const projectFiles = readdirSync(project, { recursive: true });
// Resources may be in any folder of the project; the package keeps its own layout.
const resource = name => json(path.join(project, projectFiles.find(file => path.basename(file) === name)));
const files = {};
function put(name, data) {
  const dest = path.join(temp, name);
  mkdirSync(path.dirname(dest), { recursive: true });
  files['create-building-kit/' + name] = Buffer.from(data);
  writeFileSync(dest, data);
}
function copy(name, file) { put(name, readFileSync(file)); }
const save = (name, obj) => put(name, JSON.stringify(obj, null, 2) + '\n');
function example(name, doc, kind) {
  save('examples/' + name, { ...doc, $schema: '../../schemas/' + kind + '.schema.json' });
}
for (const name of ['SKILL.md', 'agents/openai.yaml', 'references/art.md', 'references/contract.md', 'HANDOFF.md'])
  copy(name, path.join(skill, name));
for (const schema of ['building-kit', 'building', 'material'])
  copy('schemas/' + schema + '.schema.json', path.join(repo, 'Schemas', schema + '.schema.json'));
for (const name of ['export_pieces.py', 'vulcanus_pieces.py'])
  copy('tools/' + name, path.join(app, 'resources/blender', name));
copy('tools/zod-LICENSE.txt', require.resolve('zod/package.json').replace(/package\.json$/, 'LICENSE'));
const options = { bundle: true, platform: 'node', format: 'cjs', write: false };
put('tools/check-kit.cjs', buildSync({ ...options, entryPoints: [path.join(skill, 'scripts/check-kit.mjs')] }).outputFiles[0].contents);
// Generate the portable structural schema from the editor's private Zod declaration.
// Refinements (material XOR texture, increasing spans) still run in the checker.
const dir = path.join(app, 'src/lib/buildings');
const source = readFileSync(path.join(dir, 'architectureKit.ts'), 'utf8');
const generator = buildSync({ ...options, stdin: { resolveDir: dir, loader: 'ts', contents:
  source + '\nconsole.log(JSON.stringify(z.toJSONSchema(manifestSchema, { target:"draft-7", io:"input" })))' } });
save('schemas/manifest.schema.json', JSON.parse(execFileSync(process.execPath, ['-'], { input: generator.outputFiles[0].contents })));
const validate = kind => new Ajv({ allErrors: true }).compile(json(path.join(temp, 'schemas', kind + '.schema.json')));
const kitCheck = validate('building-kit'), materialCheck = validate('material'), planCheck = validate('building');
function verify(check, doc) {
  if (!check(doc)) throw Error(doc.id + ': ' + JSON.stringify(check.errors));
}
const wanted = new Set();
function collect(doc) {
  for (const match of JSON.stringify(doc).matchAll(/"([a-z0-9_-]+:[a-z0-9_.-]+)"/g)) wanted.add(match[1]);
}
const cases = json(path.join(audit, 'report.json')).cases;
copy('previews/report.json', path.join(audit, 'report.json'));
for (const house of ['atlantean_hall', 'tide_archive', 'atlantean_temple', 'chapel']) {
  const item = cases.find(c => c.house === house && c.material === 'authored' && c.seed === 'authored');
  if (!item?.image) throw Error('Render missing: ' + house);
  for (const file of [item.image, item.overlay]) copy('previews/' + file, path.join(audit, file));
  const plan = 'buildings/' + house + '.building.json';
  const doc = resource(path.basename(plan));
  verify(planCheck, doc);
  collect(doc);
  example(plan, doc, 'building');
}
for (const slug of ['atlantean', 'mediterranean']) {
  const name = 'kits/' + slug + '.kit.json';
  const doc = resource(path.basename(name));
  verify(kitCheck, doc);
  collect(doc);
  example(name, doc, 'building-kit');
  const manifest = json(path.join(project, doc.source));
  const folder = path.dirname(doc.source);
  const root = path.join(temp, 'examples', folder);
  const asset = file => copy('examples/' + folder + '/' + file, path.join(project, folder, file));
  asset(manifest.blend);
  for (const piece of manifest.geometry) if (piece.texture) asset(piece.texture);
  for (const sprite of manifest.sprites) asset(sprite.file);
  mkdirSync(path.join(root, 'geometry'));
  const report = path.join(temp, slug + '.json');
  exportPieces(root, report);
  const exported = json(report);
  if (exported.problems.length) throw Error(exported.problems.join('\n'));
  for (const piece of manifest.geometry) {
    const baked = exported.pieces.find(g => g.id === piece.id);
    if (!baked) throw Error('Missing Blender piece ' + piece.id);
    for (const key of ['boxes','material','texture']) delete piece[key];
    Object.assign(piece, baked);
    copy('examples/' + folder + '/' + piece.file, path.join(root, piece.file));
  }
  manifest.profiles = exported.profiles;
  delete manifest.notes;
  delete manifest.geometryCatalog;
  collect(manifest);
  save('examples/' + doc.source, manifest);
}
function exportPieces(root, report) {
  const request = report + '.request.json';
  writeFileSync(request, JSON.stringify({ root, geometryFolder: 'geometry', report }));
  execFileSync(blender, ['--background', '--factory-startup', '--disable-autoexec', path.join(root, 'blender~/pieces.blend'),
    '--python-exit-code', '1', '--python', path.join(temp, 'tools/export_pieces.py'), '--', request], { stdio: 'pipe' });
}
const materials = new Map();
for (const file of projectFiles.filter(n => n.endsWith('.material.json'))) {
  const doc = json(path.join(project, file));
  materials.set(doc.id, { doc, name: path.basename(file) });
}
for (const id of wanted) {
  if (!materials.has(id)) continue;
  const { doc, name } = materials.get(id);
  verify(materialCheck, doc);
  if (doc.ridgeCap) wanted.add(doc.ridgeCap);
  // The package keeps the library in `materials/`, wherever the project keeps each material.
  const packed = file => {
    const name = 'materials/' + path.basename(file);
    copy('examples/' + name, path.join(project, file));
    return name;
  };
  const seasons = doc.seasons && Object.fromEntries(Object.entries(doc.seasons).map(([season, file]) => [season, packed(file)]));
  example('materials/' + name, { ...doc, texture: packed(doc.texture), ...(seasons && { seasons }) }, 'material');
}
const swatches = path.join(temp, 'previews/materials');
mkdirSync(swatches);
const textures = path.join(temp, 'examples/materials');
const sources = readdirSync(textures).filter(n => /\.(aseprite|ase)$/i.test(n));
execFileSync(aseprite, ['-b', ...sources.map(n => path.join(textures, n)), '--save-as',
  path.join(swatches, '{title}.png')], { windowsHide: true, stdio: 'pipe' });
for (const source of sources) {
  const png = path.parse(source).name + '.png';
  copy('previews/materials/' + png, path.join(swatches, png));
}
for (const slug of ['atlantean', 'mediterranean'])
  execFileSync(process.execPath, ['tools/check-kit.cjs', 'examples', 'kits/' + slug + '.kit.json'], { cwd: temp, stdio: 'inherit' });
writeFileSync(output, zipSync(files));
console.log(output, Object.keys(files).length, 'files staged at', temp);
