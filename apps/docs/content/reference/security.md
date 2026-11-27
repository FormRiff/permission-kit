# Security

permission-kit is an authorization library, so both its behavior and its supply chain matter. This page lists what the library guarantees, what you are responsible for, and how the project protects its dependencies.

## Guarantees

- **Fail closed.** Unknown permissions, malformed denies or subject lists, invalid or missing organizations, throwing or non-boolean policies, and async policies in synchronous checks all deny.
- **Denies win** across roles, inheritance and direct permissions, also for super admins.
- **Default deny.** Nothing is allowed unless a rule grants it.
- **Super admin is opt-in and scoped.** Only global roles or a `when` returning a literal `true` confer it, malformed subjects never, and every decision it causes carries the reason `super_admin`.
- **Platform permissions stay on the platform level.** Organization roles never grant them, not even with `'*'`.
- **No privilege from untrusted shape.** Unknown roles and features are ignored, and keys such as `__proto__` never resolve to inherited properties.
- **Snapshots are minimal and faithful.** Only authorization data and listed attributes are included, and `toSnapshot()` refuses to produce a snapshot that would not reproduce the server's access.
- **Generic responses.** Server adapters respond `401` or `403` without denial reasons, and route resolver errors to your framework's error handler.
- **Observational logging.** `onDecision` cannot change an outcome.

The normative list is in the repository's `SPECIFICATION.md`, section 6.

## Your responsibilities

> [!IMPORTANT]
> **Frontend checks are UX only.** `<Can>`, `v-can`, `injectPermissions()` and route guards run on the user's device and can be bypassed. Enforce every action on the [server](/backend/overview).

- **Never trust client-supplied roles or permissions.** Build the subject from your authentication layer (a session or verified token) and your database.
- **Load resources from a trusted source,** scoped to the active organization, never from the request body.
- **Middleware is not a security boundary.** Next.js middleware could be bypassed ([CVE-2025-29927](https://nvd.nist.gov/vuln/detail/CVE-2025-29927)); authorize again in route handlers and server actions.
- **Treat super admin as the most powerful grant.** Assign it only from your backend, keep the group small, restrict it with denies (`'!billing:*'`) and audit `super_admin` decisions.
- **Assign organization roles through `tenantRoles`,** and list platform actions in `platformPermissions`.
- **Snapshots are for rendering.** Never accept one from a client as proof of access, and only list attributes in `toSnapshot({ attributes })` that the user may see.
- **Type route requirements.** A misspelled key in Vue Router `meta` leaves a route public; use `PermissionRouteMeta`.

## Supply chain

The published package has **zero runtime dependencies**. React, Vue and Angular are optional peer dependencies supplied by your application. The repository's development dependencies are protected as follows:

| Control | Where | Effect |
| --- | --- | --- |
| Pinned pnpm (with checksum) | `package.json` → `packageManager` | Everyone installs with the same, verified pnpm |
| Pinned Node.js | `package.json` → `devEngines.runtime` | Repository scripts run on a patched Node.js |
| `minimumReleaseAge: 1440` | `pnpm-workspace.yaml` | Versions younger than 24 hours are not installed |
| `trustPolicy: no-downgrade` | `pnpm-workspace.yaml` | Rejects versions published with weaker provenance than earlier ones |
| `blockExoticSubdeps: true` | `pnpm-workspace.yaml` | Transitive dependencies must come from the registry |
| `strictDepBuilds: true` | `pnpm-workspace.yaml` | Install scripts only run for explicitly allowed packages |
| Lockfile | `pnpm-lock.yaml` | Exact, integrity-checked versions |
| `pnpm audit:security` | `scripts/security-audit.mjs` | Fails on any known vulnerability in installed packages, the pinned pnpm or Node.js (GitHub Advisory Database and OSV.dev) |

`pnpm all` audits the locked versions **before** installing, so a known-vulnerable package is never downloaded, and `pnpm check` runs the audit first. When the audit reports an issue, upgrade to a fixed version or remove the dependency; never add audit ignores.

This documentation site follows the same rules: it is built with Vite and two build-time libraries (`marked`, `shiki`) that pass the audit.

## Reporting a vulnerability

Please report vulnerabilities privately, through a GitHub security advisory on the repository or by email to the maintainers, not in a public issue. Include a reproduction and the affected version.
