# Security

permission-kit is an authorization library, so both its behavior and its supply chain are
security-relevant.

## Reporting a vulnerability

Please report vulnerabilities privately (GitHub security advisory on the repository, or email the
maintainers) rather than in a public issue. Include a reproduction and the affected version.

## Authorization guarantees

The normative guarantees (fail closed, explicit deny wins, default deny, no prototype pollution,
generic error responses, ...) are listed in [SPECIFICATION.md §6](SPECIFICATION.md#6-security-guarantees).
When using the package:

- **Frontend checks are UX only.** `<Can>`, `v-can`, `injectPermissions()` and route guards can be
  bypassed by the user; always enforce authorization on the server. A misspelled requirement key in
  vue-router `meta` leaves a route unguarded; type it with `PermissionRouteMeta`.
- **Never trust client-supplied roles or permissions.** Build the subject from your authentication
  layer (session, verified token) and load resources from a trusted source.
- **Middleware is not a security boundary.** Next.js middleware can be bypassed (e.g.
  [CVE-2025-29927](https://nvd.nist.gov/vuln/detail/CVE-2025-29927)); authorize again in the route
  handler or server action (`withAuthorization`, `authorizeAction`).
- Denial reasons are never sent to clients by the adapters; log them with `onDecision`.
- **Super admin is the most powerful grant.** Assign the `superAdmin` role or flag only from your
  trusted backend, keep the group small, restrict it with explicit denies where needed
  (`'!billing:*'`), and audit decisions with reason `super_admin` through `onDecision`.
- **Assign organization roles through `tenantRoles`** and list platform-level permissions (such as
  creating organizations) in `platformPermissions`, so no organization role can grant them. Load the
  role of a member being managed (for `outranks`) from your database, never from the request.
- **Access snapshots are for rendering only.** Never accept a snapshot (or its `roles`,
  `grantedPermissions` or `isSuperAdmin`) from a client as proof of access, and only list attributes in
  `toSnapshot({ attributes })` that the user may see.

## Supply-chain protection

The published package has **zero runtime dependencies**; React, Vue and Angular are optional peer
dependencies supplied by the consuming application. Development dependencies are protected as follows:

| Control | Where | Effect |
| --- | --- | --- |
| Pinned pnpm (with checksum) | `package.json` → `packageManager` | Everyone installs with the same, verified pnpm |
| Pinned Node.js | `package.json` → `devEngines.runtime` | Repository scripts run on a patched Node.js (downloaded automatically) |
| `minimumReleaseAge: 1440` | `pnpm-workspace.yaml` | Versions younger than 24 hours are not installed (most compromised releases are pulled within hours) |
| `trustPolicy: no-downgrade` | `pnpm-workspace.yaml` | Rejects versions published with weaker trust (provenance) than earlier ones |
| `blockExoticSubdeps: true` | `pnpm-workspace.yaml` | Transitive dependencies must come from the registry (no git URLs or tarballs) |
| `strictDepBuilds: true` | `pnpm-workspace.yaml` | Install scripts only run for explicitly allowed packages |
| Lockfile | `pnpm-lock.yaml` | Exact, integrity-checked versions |
| `pnpm audit:security` | `scripts/security-audit.mjs` | Fails on any known vulnerability (GitHub Advisory Database via `pnpm audit`, OSV.dev) in installed packages, the pinned pnpm, or the Node.js runtime |

`pnpm check` runs the security audit first, so a vulnerable dependency fails the build. `pnpm all`
goes further: it audits the locked versions *before* running `pnpm install --frozen-lockfile`, so a
known-vulnerable package is never downloaded. Run
`pnpm audit:security` before releases and whenever dependencies change. When it reports an issue,
upgrade to a fixed version (or remove the dependency) — do not add audit ignores.

For your own machine, keep the global toolchain patched as well (e.g. `nvm install 24.22.3` and
`npm i -g pnpm@10.34.9`, or newer patched releases).
