// Fails when a tsconfig misses the TypeScript standard: strict with no strict flag turned off, plus three checks.
// It reads each tracked *tsconfig*.json, and each config a project reference names, as the pinned tsc resolves it,
// extends chain included; a solution file (only references) is checked through the configs it references.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const typescript = require.resolve('typescript/package.json');
const tsc = join(dirname(typescript), require(typescript).bin.tsc);

const required = ['strict', 'noUncheckedIndexedAccess', 'noImplicitOverride', 'noFallthroughCasesInSwitch'];
const strictFlags = [
  'alwaysStrict',
  'noImplicitAny',
  'noImplicitThis',
  'strictBindCallApply',
  'strictBuiltinIteratorReturn',
  'strictFunctionTypes',
  'strictNullChecks',
  'strictPropertyInitialization',
  'useUnknownInCatchVariables',
];

// A reference names a config file or a folder holding a tsconfig.json, relative to the config that names it.
const referenced = (file, path) => {
  const target = resolve(dirname(file), path);
  return relative('.', statSync(target).isDirectory() ? join(target, 'tsconfig.json') : target);
};

const files = execFileSync('git', ['ls-files', '-z', '*tsconfig*.json'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const checked = new Set();
const failures = [];
for (const file of files) {
  if (checked.has(file)) continue;
  checked.add(file);
  const config = JSON.parse(execFileSync(process.execPath, [tsc, '-p', file, '--showConfig'], { encoding: 'utf8' }));
  files.push(...(config.references ?? []).map(({ path }) => referenced(file, path)));
  if (config.references && !config.files && !config.include) continue;
  const options = config.compilerOptions;
  failures.push(
    ...required.filter((flag) => options[flag] !== true).map((flag) => `${file}: ${flag} is not true`),
    ...strictFlags.filter((flag) => options[flag] === false).map((flag) => `${file}: ${flag} is false`),
  );
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
