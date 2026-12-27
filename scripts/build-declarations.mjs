import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
const standard = new URL(
  '../node_modules/@standard-schema/spec/',
  import.meta.url,
);

copyFileSync(
  new URL('dist/index.d.ts', standard),
  new URL('standard.d.ts', dist),
);
copyFileSync(new URL('LICENSE', standard), new URL('standard.LICENSE', dist));

const types = new URL('types.d.ts', dist);
const declarations = readFileSync(types, 'utf8');
writeFileSync(
  types,
  declarations.replace("from '@standard-schema/spec'", "from './standard.js'"),
);
