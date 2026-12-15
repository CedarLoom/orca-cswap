// Fails when a tracked tsconfig misses the TypeScript standard: strict with no strict flag turned off, plus three checks.
// It reads each tracked *tsconfig*.json as the pinned tsc resolves it, extends chain included, and skips solution files
// (only references), whose referenced configs are tracked tsconfigs themselves.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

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

const failures = [];
for (const file of execFileSync('git', ['ls-files', '*tsconfig*.json'], { encoding: 'utf8' }).split('\n').filter(Boolean)) {
  const config = JSON.parse(execFileSync(process.execPath, [tsc, '-p', file, '--showConfig'], { encoding: 'utf8' }));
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
