# Local development

How to run, test and try permission-kit from this repository. Everything runs locally; no external service is needed.

## Requirements

- **Node.js 24.22.3** or newer. Repository scripts download the pinned version automatically through `devEngines`.
- **pnpm 10.34.9**: `corepack enable`, or `npm install -g pnpm@10.34.9`.

## Everything in one shot

```sh
pnpm all
```

`pnpm all` (or `node scripts/run-all.mjs`) runs every step in order and prints a timed summary. It stops at the first failure and tells you how to re-run that step alone.

1. **Preflight**: checks that Node.js 22+ and pnpm are available.
2. **Lockfile audit**: checks the locked versions for known vulnerabilities **before** anything is downloaded.
3. **Install**: `pnpm install --frozen-lockfile`.
4. **Security audit**: installed packages, pnpm and Node.js.
5. **Typecheck**: the package, the type tests, the playground and this documentation.
6. **Tests**: core, store, React, Vue, Angular and every server adapter.
7. **Build and publint**: compiles the package and checks how it would be published.
8. **Docs build**: compiles this site and validates every link, anchor and code block.
9. **Smoke test**: packs the package and imports every entry point like a consumer would.

| Flag | Effect |
| --- | --- |
| `--pack` | Also writes `artifacts/formriff-permission-kit-<version>.tgz` to try in another app |
| `--dev` | Afterwards, starts the Permission Playground |
| `--docs` | Afterwards, starts this documentation site |

## Individual commands

| Command | Purpose |
| --- | --- |
| `pnpm install` | Strict, supply-chain-protected install |
| `pnpm dev` | Permission Playground at http://localhost:5173 |
| `pnpm docs:dev` | This documentation at http://localhost:5174 |
| `pnpm docs:build` | Build the documentation and validate links |
| `pnpm test` | All tests once |
| `pnpm test:watch` | Tests in watch mode |
| `pnpm vitest run tests/vue` | One area: `core`, `store`, `react`, `vue`, `angular`, `server`, `fetch`, `express`, `fastify`, `koa`, `hono`, `nest` |
| `pnpm typecheck` | Package, type tests, playground and documentation |
| `pnpm audit:security` | Known vulnerabilities in dependencies, pnpm and Node.js |
| `pnpm build` | Compile `packages/permission-kit` to `dist/` |
| `pnpm smoke` | Pack the build and import every entry point |
| `pnpm check` | Everything above that `pnpm all` runs after installing; run it before publishing |

Tests, the playground and this site import the TypeScript sources directly (through the `@permission-kit/source` export condition), so no build step is needed during development. Edit the package and the playground and documentation update immediately.

## Repository layout

```text
packages/permission-kit/   the published package (src/core + one folder per adapter)
apps/playground/           Permission Playground: Vite + React demo
apps/docs/                 this documentation: Vite + React, Markdown in content/
tests/                     tests per adapter (real frameworks) and compile-time type tests
scripts/                   run-all, security audit and smoke test
SPECIFICATION.md           normative behavior
SECURITY.md                supply-chain protection and reporting
```

## Try it in another app before publishing

```sh
pnpm build
cd packages/permission-kit && pnpm pack   # creates formriff-permission-kit-0.1.0.tgz
cd ~/code/my-app && pnpm add ~/Documents/permission-kit/packages/permission-kit/formriff-permission-kit-0.1.0.tgz
```

Or run `pnpm all --pack` and install `artifacts/formriff-permission-kit-<version>.tgz`. The tarball contains exactly what npm would publish; rebuild, re-pack and reinstall after changes.

For a live link while developing, use `pnpm add link:../permission-kit/packages/permission-kit` in your app and run `pnpm --filter @formriff/permission-kit build --watch` here. Test the tarball before publishing.

> [!IMPORTANT]
> Publishing is disabled. Every `package.json` in the repository has `"private": true`, so `npm publish` and `pnpm publish` refuse to run. Local tarballs (`pnpm pack`, `pnpm all --pack`) still work. Remove the flag from `packages/permission-kit/package.json` only when you decide to release.

## Writing documentation

Pages are Markdown files in `apps/docs/content/`, listed in `apps/docs/site.ts`. The build fails on mistakes, so broken docs never ship:

- every page needs exactly one `#` title and must be in the sidebar;
- internal links and `#anchors` must exist;
- code blocks need a known language, and `::: code-group` blocks need titled tabs;
- live demos are React components in `apps/docs/src/demos/`, embedded with `<div data-demo="name"></div>`.

GitHub-style alerts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, …) render as callouts.

## Security

Never add a dependency without running `pnpm audit:security`. Versions younger than 24 hours are not installed, and the audit must report zero vulnerabilities. See [Security](/reference/security#supply-chain).
