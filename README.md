# permission-kit

**Authorization, simplified.** A lightweight, type-safe, framework-agnostic authorization toolkit
for modern applications. Define roles, permissions and policies once — enforce them everywhere.

MIT · TypeScript · zero runtime dependencies · no external services

```ts
import { createPermissions } from '@formriff/permission-kit';

export const permissions = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],
  roles: {
    admin: ['*'],
    manager: ['users:read', 'users:create', 'reports:read', 'reports:export'],
    viewer: ['users:read', 'reports:read'],
  },
  defaultPolicy: 'deny',
});

const access = permissions.for({ id: 'user-123', roles: ['manager'] });
access.can('users:read'); // true
access.can('users:delete'); // false
```

- **User guide:** [`packages/permission-kit/README.md`](packages/permission-kit/README.md)
- **Specification** (semantics, security guarantees, module boundaries, test strategy): [`SPECIFICATION.md`](SPECIFICATION.md)

## Architecture

```
Application configuration — roles · permissions · policies · features
                              │
              permission-kit (core, zero dependencies)
   role resolution · inheritance · permission evaluation · policy engine
  feature access · multi-tenancy · explainable decisions · access store
                              │
   ┌──────────────────────────┴───────────────────────────┐
 Frontend adapters                                Server adapters (no framework deps)
 react · vue · angular                            server · fetch · next · express
 (Svelte / Solid / Lit / vanilla:                 fastify · koa · hono · nest
  createAccessStore from the core)
 conditional rendering, route guards,             API authorization, resource ownership,
 navigation filtering                             tenant scoping, policy enforcement
```

| Import | Responsibility |
| --- | --- |
| `@formriff/permission-kit` | Core engine and `createAccessStore` (works with any framework) |
| `@formriff/permission-kit/react` | Provider, hooks, `<Can>`, `<PermissionGuard>` |
| `@formriff/permission-kit/vue` | Plugin, composables, `<Can>`, `<PermissionGuard>`, `v-can`, vue-router guard |
| `@formriff/permission-kit/angular` | `providePermissions`, signal-based `injectPermissions` / `injectCan`, functional route guards |
| `@formriff/permission-kit/next` | Route handlers, server actions, middleware path rules |
| `@formriff/permission-kit/fetch` | Web-standard `Request → Response` handlers (Remix, SvelteKit, Astro, Bun, Deno, Workers, ...) |
| `@formriff/permission-kit/express`, `/fastify`, `/koa`, `/hono` | Middleware / hooks |
| `@formriff/permission-kit/nest` | Guards and `@RequirePermissions()` decorators |
| `@formriff/permission-kit/server` | Framework-neutral authorizers for tRPC, GraphQL, queues, RPC |

One package, many entry points: React, Vue and Angular are optional peer dependencies, and the server
adapters are typed structurally, so consumers only install the framework they already use. See the
[framework support table](packages/permission-kit/README.md#framework-support).

## Repository layout

```
packages/permission-kit/   the published package (src/core + one folder per adapter)
apps/playground/           "Permission Playground" — Vite + React demo (platform → organization admin hierarchy, plans, tenants, backend snapshot)
apps/docs/                 documentation site — guides, API reference and live demos running the real engine
tests/                     tests per adapter (real frameworks) + compile-time type tests (tests/types)
scripts/smoke-test.mjs     packs the package and imports it like a consumer
scripts/security-audit.mjs fails on known vulnerabilities in dependencies, pnpm or Node.js
scripts/run-all.mjs        "pnpm all": audit before install, install, then every "pnpm check" step
SPECIFICATION.md           normative behavior
SECURITY.md                supply-chain protection and reporting
```

## Run and test locally

Requirements: Node.js 24.22.3+ (pnpm downloads it automatically for repository scripts through
`devEngines`) and pnpm 10.34.9 (`corepack enable` or `npm i -g pnpm@10.34.9`).

Everything in one shot (preflight → audit the lockfile *before* installing → frozen install →
security audit, typecheck, tests, build + publint, docs build, smoke), with a timed summary that stops at the
first failure and tells you how to re-run that step alone:

```sh
pnpm all              # or: node scripts/run-all.mjs
pnpm all --pack       # also writes artifacts/formriff-permission-kit-<version>.tgz to try in another app
pnpm all --dev        # and then starts the Permission Playground
pnpm all --docs       # and then starts the documentation site (combine: --dev --docs)
```

Individual commands:

```sh
pnpm install          # strict, supply-chain-protected install (see SECURITY.md)
pnpm dev              # Permission Playground at http://localhost:5173
pnpm docs:dev         # documentation site at http://localhost:5174
pnpm docs:build       # build the docs; fails on broken links, anchors or code blocks
pnpm test             # all tests once (core, store, React, Vue, Angular, server adapters)
pnpm test:watch       # watch mode
pnpm vitest run tests/vue    # one area: tests/{core,store,react,vue,angular,server,fetch,express,fastify,koa,hono,nest}
pnpm typecheck        # package, type tests (tests/types), playground and docs
pnpm audit:security   # known vulnerabilities in dependencies, pnpm and Node.js
pnpm build            # compile packages/permission-kit to dist/
pnpm smoke            # pack the build and import every entry point like a consumer would
pnpm check            # audit + typecheck + test + build + publint + docs build + smoke
```

Tests and the playground import the TypeScript sources directly through the
`@permission-kit/source` export condition, so no build step is needed during development.

### Try it in another app before publishing

```sh
pnpm build
cd packages/permission-kit && pnpm pack        # creates formriff-permission-kit-0.1.0.tgz
cd ~/code/my-app && pnpm add ~/Documents/permission-kit/packages/permission-kit/formriff-permission-kit-0.1.0.tgz
```

The tarball contains exactly what npm would publish. Re-run `pnpm build && pnpm pack` and reinstall
after changes. For a live link instead, use `pnpm add link:../permission-kit/packages/permission-kit`
(then run `pnpm --filter @formriff/permission-kit build --watch` here), but test the tarball before publishing.

Publishing is disabled: every `package.json` in this repository has `"private": true`, so
`npm publish` / `pnpm publish` refuse to run. Local tarballs (`pnpm pack`, `pnpm all --pack`) still work.
Remove the flag from `packages/permission-kit/package.json` only when you decide to release.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 — MVP | Type-safe config, RBAC, direct permissions, explicit deny, default deny, multiple roles, React adapter, server enforcement, unit tests | ✅ |
| 2 — Advanced authorization | Resource policies (ABAC / ownership), role inheritance, multi-tenancy, custom policies, feature entitlements | ✅ |
| 3 — Framework ecosystem | Vue, Angular, Next.js adapters ✅, Fastify, Koa, Hono, NestJS, Web-standard and framework-neutral server integrations ✅, interactive docs ✅ | ✅ |
| 4 — Enterprise | Decision explanations ✅, decision logging hook ✅, policy versioning, change auditing, policy testing utilities, dynamic policy providers | Partial |

## Out of scope

Authentication and login, JWT issuance and sessions, databases, mandatory external services,
UI styling and cloud infrastructure. permission-kit works with any identity provider,
authentication library or database.

## License

[MIT](LICENSE) © ZeroGravs
