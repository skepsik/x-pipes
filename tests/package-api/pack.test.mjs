import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const fixture = import.meta.dirname;

function validateRootExports(cwd) {
  const ts = createRequire(join(cwd, 'package.json'))('typescript');
  const program = ts.createProgram([join(cwd, 'clean.ts')], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
  });
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(
    join(cwd, 'node_modules/x-pipes/dist/index.d.ts'),
  );
  assert.ok(entry);
  const symbol = checker.getSymbolAtLocation(entry);
  assert.ok(symbol);
  assert.deepEqual(
    checker
      .getExportsOfModule(symbol)
      .map((exported) => exported.getName())
      .sort(),
    [
      'ActionOptions',
      'CheckResult',
      'Machine',
      'Node',
      'Pipe',
      'PipeEngineError',
      'PipeError',
      'PipeFailure',
      'PipeRoutingError',
      'PipeValidationError',
      'Source',
      'pipe',
    ].sort(),
  );
}

test('Собранный пакет типизируется и выполняется в изолированных проектах', (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'x-pipes-pack-'));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));

  const [packed] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', workspace], {
      cwd: root,
      encoding: 'utf8',
    }),
  );
  const archive = join(workspace, packed.filename);
  assert.ok(packed.files.some(({ path }) => path === 'dist/standard.LICENSE'));
  assert.ok(packed.files.some(({ path }) => path === 'dist/standard.d.ts'));

  for (const project of [
    {
      deps: ['@standard-schema/spec@1.1.0', 'zod@4.3.6'],
      module: 'ESNext',
      name: 'zod',
      resolution: 'bundler',
      types: 'public.ts',
    },
    {
      deps: [],
      module: 'NodeNext',
      name: 'clean',
      resolution: 'NodeNext',
      types: 'clean.ts',
    },
  ]) {
    const cwd = join(workspace, project.name);
    mkdirSync(cwd);
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ type: 'module' }),
    );
    execFileSync(
      'npm',
      [
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        archive,
        'typescript@5.9.3',
        ...project.deps,
      ],
      { cwd, stdio: 'inherit' },
    );
    if (project.name === 'clean') {
      assert.equal(
        existsSync(join(cwd, 'node_modules/@standard-schema/spec')),
        false,
      );
      assert.equal(existsSync(join(cwd, 'node_modules/zod')), false);
      const dist = join(cwd, 'node_modules/x-pipes/dist');
      assert.ok(existsSync(join(dist, 'standard.LICENSE')));
      assert.doesNotMatch(
        readFileSync(join(dist, 'types.d.ts'), 'utf8'),
        /@standard-schema\/spec/,
      );
    }

    copyFileSync(join(fixture, project.types), join(cwd, project.types));
    const schemaApi = join(
      fileURLToPath(root),
      'tests/schema-api',
      project.types,
    );
    copyFileSync(schemaApi, join(cwd, `schema-${project.types}`));
    if (project.name === 'clean') validateRootExports(cwd);
    for (const exact of ['false', 'true']) {
      for (const types of [project.types, `schema-${project.types}`]) {
        execFileSync(
          process.execPath,
          [
            'node_modules/typescript/bin/tsc',
            '--strict',
            '--target',
            'ES2022',
            '--module',
            project.module,
            '--moduleResolution',
            project.resolution,
            '--skipLibCheck',
            'false',
            '--noEmit',
            '--exactOptionalPropertyTypes',
            exact,
            types,
          ],
          { cwd, stdio: 'inherit' },
        );
      }
    }

    const runtime = `${project.name}.test.mjs`;
    copyFileSync(join(fixture, runtime), join(cwd, runtime));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--test', runtime], {
      cwd,
      env,
      stdio: 'inherit',
    });
  }
});
