import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('Декларации работают без установки Standard Schema и Zod', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'x-pipes-schema-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const pkg = join(cwd, 'node_modules', 'x-pipes');
  mkdirSync(pkg, { recursive: true });
  cpSync('dist', join(pkg, 'dist'), { recursive: true });
  copyFileSync('package.json', join(pkg, 'package.json'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ type: 'module' }));
  copyFileSync('clean.ts', join(cwd, 'clean.ts'));
  for (const [moduleKind, resolution] of [
    ['ESNext', 'bundler'],
    ['NodeNext', 'NodeNext'],
  ]) {
    for (const exact of ['false', 'true']) {
      execFileSync(
        process.execPath,
        [
          join(import.meta.dirname, 'node_modules/typescript/bin/tsc'),
          '--strict',
          '--target',
          'ES2022',
          '--module',
          moduleKind,
          '--moduleResolution',
          resolution,
          '--skipLibCheck',
          'false',
          '--noEmit',
          '--exactOptionalPropertyTypes',
          exact,
          'clean.ts',
        ],
        { cwd, stdio: 'inherit' },
      );
    }
  }
});
