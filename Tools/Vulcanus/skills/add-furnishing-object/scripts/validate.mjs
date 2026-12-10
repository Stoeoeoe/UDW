// Validates project files against the repository's schemas. Run from Tools/Vulcanus/app, which has Ajv:
// node <skill>/scripts/validate.mjs <schemas dir> <schema name> <file or folder>...
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Ajv comes from the app's dependencies, where this runs.
const Ajv = createRequire(path.join(process.cwd(), 'package.json'))('ajv');

const [schemas, schema, ...targets] = process.argv.slice(2);
const validate = new Ajv({ allErrors: true, strict: false })
  .compile(JSON.parse(readFileSync(path.join(schemas, `${schema}.schema.json`), 'utf8')));
const files = targets.flatMap((target) => statSync(target).isDirectory()
  ? readdirSync(target).filter((name) => /\.(json|vts|vmap)$/.test(name) && !name.endsWith('.meta')).map((name) => path.join(target, name))
  : [target]);
let invalid = 0;
for (const file of files)
  if (!validate(JSON.parse(readFileSync(file, 'utf8')))) {
    invalid++;
    console.log(file, JSON.stringify(validate.errors));
  }
console.log(`${files.length} files, ${invalid} invalid`);
process.exitCode = invalid ? 1 : 0;
