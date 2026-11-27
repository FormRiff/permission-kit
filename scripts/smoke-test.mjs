// Packs the built package and imports it like a consumer would (ESM, require(esm), subpaths).
// Usage: pnpm build && node scripts/smoke-test.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const packageDir = resolve(import.meta.dirname, '../packages/permission-kit');
const packageName = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).name;
const work = mkdtempSync(join(tmpdir(), 'permission-kit-smoke-'));

const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

try {
  run('pnpm', ['pack', '--pack-destination', work], packageDir);
  const tarball = readdirSync(work).find((file) => file.endsWith('.tgz'));
  if (!tarball) throw new Error('pnpm pack did not produce a tarball');

  const installed = join(work, 'node_modules', ...packageName.split('/'));
  mkdirSync(installed, { recursive: true });
  run('tar', ['-xzf', join(work, tarball), '-C', installed, '--strip-components=1'], work);
  writeFileSync(join(work, 'package.json'), JSON.stringify({ type: 'module' }));

  for (const file of ['dist/react/index.js', 'dist/react/components.js']) {
    if (!readFileSync(join(installed, file), 'utf8').startsWith("'use client'")) {
      throw new Error(`${file} lost its 'use client' directive`);
    }
  }

  // Framework adapters may only import their own (optional peer) framework.
  const allowedBareImports = { vue: ['vue'], angular: ['@angular/core'], react: ['react', 'react/jsx-runtime'] };
  for (const [adapter, allowed] of Object.entries(allowedBareImports)) {
    for (const file of readdirSync(join(installed, 'dist', adapter)).filter((name) => name.endsWith('.js'))) {
      const source = readFileSync(join(installed, 'dist', adapter, file), 'utf8');
      for (const [, specifier] of source.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) {
        if (!specifier.startsWith('.') && !allowed.includes(specifier)) {
          throw new Error(`dist/${adapter}/${file} imports "${specifier}", which is not an allowed peer`);
        }
      }
    }
  }

  writeFileSync(
    join(work, 'esm.js'),
    `import assert from 'node:assert/strict';
import { createPermissions, ForbiddenError } from '@formriff/permission-kit';
import { authorize, getAuthorization } from '@formriff/permission-kit/express';
const kit = createPermissions({ permissions: ['users:read', 'users:delete'], roles: { viewer: ['users:read'] } });
const access = kit.for({ id: 1, roles: ['viewer'] });
assert.equal(access.can('users:read'), true);
assert.equal(access.can('users:delete'), false);
await assert.rejects(access.enforce('users:delete'), ForbiddenError);
assert.equal(typeof authorize(kit, 'users:read'), 'function');
assert.equal(typeof getAuthorization, 'function');

// Server adapters are structural: none of them needs its framework installed.
for (const name of ['server', 'fetch', 'next', 'fastify', 'koa', 'hono', 'nest']) {
  const adapter = await import('@formriff/permission-kit/' + name);
  assert.ok(Object.keys(adapter).length > 0, name);
}
const { withAuthorization } = await import('@formriff/permission-kit/next');
const { authorizeAction } = await import('@formriff/permission-kit/server');
const viewer = { id: 2, roles: ['viewer'] };
const GET = withAuthorization(kit, 'users:read', () => new Response('ok'), { subject: () => viewer });
assert.equal((await GET(new Request('https://app.test/users'))).status, 200);
const DELETE = withAuthorization(kit, 'users:delete', () => new Response('ok'), { subject: () => viewer });
assert.equal((await DELETE(new Request('https://app.test/users/1'))).status, 403);
await assert.rejects(authorizeAction(kit, 'users:delete', async () => 1, { subject: () => viewer })(), ForbiddenError);

const { createAccessStore } = await import('@formriff/permission-kit');
const store = createAccessStore(kit, viewer);
assert.equal(store.get().can('users:read'), true);
console.log('ESM import: ok');
`,
  );
  writeFileSync(
    join(work, 'cjs.cjs'),
    `const assert = require('node:assert/strict');
const { createPermissions } = require('@formriff/permission-kit');
const kit = createPermissions({ permissions: ['a:b'], roles: { r: ['a:b'] } });
assert.equal(kit.for({ id: 1, roles: ['r'] }).can('a:b'), true);
console.log('CommonJS require(esm): ok');
`,
  );
  process.stdout.write(run(process.execPath, ['esm.js'], work));
  process.stdout.write(run(process.execPath, ['cjs.cjs'], work));
  console.log(`Smoke test passed (${tarball}).`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
