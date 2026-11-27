# permission-kit — technical specification

Status: v0.1 (Phase 1 MVP + Phase 2 advanced authorization + Phase 4 foundations).
This document is normative for behavior; the README is the user guide.

## 1. Goals and non-goals

**Goals:** type-safe, framework-agnostic authorization; zero runtime dependencies; one configuration
evaluated identically in browsers and servers; fail-closed semantics; explainable decisions.

**Non-goals:** authentication, login, JWT/session management, databases, external services,
UI styling, cloud infrastructure. permission-kit consumes an already-authenticated *subject*.

## 2. Module boundaries

| Entry point | Contents | Dependencies |
| --- | --- | --- |
| `@formriff/permission-kit` | Core engine (`createPermissions`), `meetsRequirement`, `checkRequirement` (async), `createAccessStore`, errors, types | none |
| `@formriff/permission-kit/react` | `PermissionProvider`, `usePermissions`, `useCan`, `Can`, `PermissionGuard` | `react >=18` (optional peer) |
| `@formriff/permission-kit/vue` | `createPermissionPlugin`, `providePermissions`, `usePermissions`, `useCan`, `Can`, `PermissionGuard`, `v-can`, `createRouteGuard`, `PermissionRouteMeta` | `vue >=3.3` (optional peer) |
| `@formriff/permission-kit/angular` | `providePermissions`, `PERMISSIONS`, `injectPermissions`, `injectCan`, `permissionGuard`, `PermissionRouteData` | `@angular/core >=17` (optional peer) |
| `@formriff/permission-kit/server` | `createAuthorizer`, `authorizeAction`, `assertAuthorized`, `outcomeError` | none |
| `@formriff/permission-kit/fetch` | `withAuthorization`, `protectRoutes`, `jsonResponse` + server helpers | none (Web `Request`/`Response`) |
| `@formriff/permission-kit/next` | Re-exports `@formriff/permission-kit/fetch` | none |
| `@formriff/permission-kit/express` | `authorize`, `getAuthorization` | none (structural request/response types) |
| `@formriff/permission-kit/fastify`, `/koa`, `/hono` | `authorize`, `getAuthorization` | none (structural types) |
| `@formriff/permission-kit/nest` | `authorize`, `createPermissionsGuard`, `RequirePermissions`, `RequireAnyPermission`, `SkipPermissions`, `getAuthorization` | none (structural types) |

```
src/core/
  permissions/  rule parsing, wildcard matching, permission-name validation
  roles/        role compilation, inheritance closure, cycle detection
  policies/     policy validation
  engine/       createPermissions, access objects, features, tenancy, decisions
  types/        public types (inference, Register)
  errors/       PermissionKitError, ConfigurationError, ForbiddenError, UnauthenticatedError
  requirements/ meetsRequirement / checkRequirement (declarative requirements for components, directives, guards)
  store/        createAccessStore (observable access, Svelte store contract)
src/react/, src/vue/, src/angular/          frontend adapters
src/server/                                 shared server pipeline (authorizer.ts is internal)
src/fetch/, src/next/, src/express/, src/fastify/, src/koa/, src/hono/, src/nest/   server adapters
```

Adapters depend only on the core (and server adapters on `src/server`). The core must never import an
adapter or a framework. Frontend adapters import only their own framework; server adapters import
nothing from their framework and accept any object with the expected shape.
Package format: ESM-only, compiled with `tsc` (no bundler), `sideEffects: false`, Node.js 22+.
Development uses the `@permission-kit/source` export condition to resolve TypeScript sources.

## 3. Configuration

```ts
createPermissions({
  permissions: readonly string[];               // required, non-empty, unique
  roles: Record<Role, Rule[] | { inherits?: Role[]; permissions?: Rule[] }>;
  features?: Record<Feature, GrantRule[]>;
  policies?: Partial<Record<Permission, Policy>>;
  defaultPolicy?: 'deny' | 'allow';             // default 'deny'
  tenancy?: { resourceTenant: string | ((resource) => TenantId | null | undefined); allowUnscopedResources?: boolean };
  superAdmin?: Role[] | { roles?: Role[]; when?: (subject) => boolean; bypass?: { policies?: boolean; features?: boolean; tenancy?: boolean } };
  platformPermissions?: GrantRule[];            // never granted by roles assigned through tenantRoles
  onDecision?: (decision, details) => void;
})
```

- **Permission names:** one or more `:`-separated segments; segments must be non-empty and must not
  contain whitespace, `*`, `!` or `:`.
- **Rules:** `perm`, `prefix:*`, `*`, and deny forms `!perm`, `!prefix:*`, `!*`. `prefix:*` matches
  permissions whose name starts with `prefix:` (any depth). Wildcards must match at least one declared permission.
- **Features** map to grant rules only (denies are rejected).
- **Validation** happens once at creation and throws `ConfigurationError` for: empty/duplicate/invalid
  permissions, unknown permissions in rules, unknown inherited roles, inheritance cycles (with path),
  unknown policy keys, non-function policies, invalid feature rules, invalid tenancy, and a `superAdmin`
  with unknown roles or keys, no role and no `when`, a non-function `when` or non-boolean bypass flags,
  and `platformPermissions` that is not an array or contains deny rules, unknown permissions or
  wildcards matching nothing.
- The returned kit and its config are frozen. Role closures are precomputed; lookups use `Map`/`Object.hasOwn`
  so keys such as `__proto__` or `constructor` never resolve to inherited properties.

## 4. Subject

```ts
{ id: string | number; roles?: string[]; permissions?: Rule[]; features?: string[]; tenantRoles?: Record<string, string[]>; ...attributes }
```

- `null`/`undefined` subject = anonymous: no roles, no grants.
- Unknown roles, unknown features and malformed direct grants are ignored (never trusted, never thrown),
  so subjects loaded from storage cannot crash or widen authorization. Anything that could hide a deny
  fails closed and adds a deny-all rule: a malformed direct deny (a string starting with `!` that does not
  parse), or `roles`, `permissions` or the active tenant's `tenantRoles` entry (or `tenantRoles` itself)
  being present but not an array of strings (respectively an object).
- `for(subject, { tenant })`: effective roles = `roles` ∪ `tenantRoles[tenant]` (own keys only), expanded
  through inheritance.
- **Super admin:** a non-null, well-formed subject whose *global* roles (expanded through inheritance,
  excluding `tenantRoles`) include a `superAdmin` role, or for which `superAdmin.when(subject)` returns a
  literal `true` (throws, other values and thenables ⇒ not a super admin). Exposed as `access.isSuperAdmin`. Role/feature lists are snapshotted at `for()` time; policies receive the live subject.

## 5. Evaluation order

Each check produces a frozen `Decision { allowed, permission, reason, message, rule?, subjectId?, tenant?, error? }`.
Steps run in order; the first failing step decides.

1. **Unknown permission** → deny `unknown_permission`.
2. **Explicit deny:** any deny rule from any effective role (including inherited) or from
   `subject.permissions` that matches → deny `explicit_deny`. Denies always win over grants.
   - **Super admin branch:** for a super admin, steps 3–4 are replaced by "allowed with reason
     `super_admin`", except that `bypass.features: false` still denies a missing gating feature
     (`missing_feature`). Step 5 is skipped unless `bypass.tenancy` is `false`, and step 6 unless
     `bypass.policies` is `false`. A policy that runs and passes keeps the reason `super_admin`.
3. **Grant:** a matching grant from a role or `subject.permissions`. For a permission covered by
   `platformPermissions`, grants from *tenant-only* roles (effective roles not in the inheritance closure
   of the global `roles`) are skipped; their denies still count in step 2. None →
   `defaultPolicy: 'deny'` ⇒ deny `no_grant`; `'allow'` ⇒ continue (allowed reason `default_allow`).
4. **Features:** if one or more features gate the permission, the subject must hold at least one → else `missing_feature`.
5. **Tenancy** (only when configured and a non-null resource is supplied): resolve the resource tenant.
   Tenant ids are strings, finite numbers or bigints, compared by their string form. `null`/`undefined`
   means unscoped; any other value (empty string, `NaN`, objects, booleans) is invalid. Denied
   (`tenant_mismatch`) when the tenant differs, is invalid, when no tenant is active, when the resolver
   throws, or when the resource is unscoped and `allowUnscopedResources` is not `true`. An invalid
   *active* tenant is treated as no active tenant.
6. **Policy** (if defined for the permission): anonymous subject → `no_subject` (policy not invoked).
   Otherwise always invoked with `{ subject, resource, context, tenant, permission, roles, outranks }`
   (`resource` may be `undefined`; `roles` are the effective roles). Only a literal `true` allows; any other value → `policy_denied`; throw → `policy_error`.
   In synchronous APIs a thenable result → `async_policy` (its rejection is handled). `check`/`enforce` await it.
7. **Allow** with `granted` (rule recorded) or `default_allow`.

Derived APIs: `can = explain().allowed`; `cannot = !can`; `canAll([])` is `true`, `canAny([])` is `false`;
`filter` keeps items without a requirement and requires every listed permission for array requirements;
`enforce` rejects with `ForbiddenError` (`status`/`statusCode` 403, message never includes the reason);
`grantedPermissions` reflects steps 1–4 only (no resource, no policies).
`outranks(role | roles)` is `true` when, for every given (known) role, some effective role other than it
has it in its inheritance closure; empty lists, unknown roles, anonymous and malformed subjects ⇒ `false`.
It ignores super admin status.

**Snapshots.** `access.toSnapshot({ attributes? })` returns
`{ version: 1, subject, tenant, roles, grantedPermissions, isSuperAdmin }`, where `subject` is `null` or
`{ id, roles, permissions, features, tenantRoles?, attributes? }` with only known global roles, the
subject's `permissions` as given, known features and the active tenant's known roles. A malformed subject
becomes `{ id, roles: [], permissions: ['!*'], features: [] }`. `attributes` lists extra subject keys:
reserved keys (`id`, `roles`, `permissions`, `features`, `tenantRoles`, `__proto__`, `constructor`,
`prototype`) and values that are not JSON-safe (plain objects, arrays, strings, finite numbers, booleans,
`null`; depth ≤ 32) throw; missing keys are skipped. The id must be a string or finite number. Before
returning, the snapshot is JSON round-tripped and re-evaluated; differing `isSuperAdmin`, `roles` or
`grantedPermissions` throw. `kit.fromSnapshot(value)`: `null`/`undefined` ⇒ anonymous; a non-plain
object, `version !== 1`, non-string `tenant`, non-object `subject`/`attributes` or invalid id ⇒
`PermissionKitError`. Attributes are defined as own properties first and never override the core fields;
malformed lists are left to the engine (deny all). The store's `setSnapshot` signs out before rethrowing.

`onDecision(decision, details)` is called for every decision; exceptions it throws and rejections of
promises it returns are swallowed, and returned promises are not awaited.

## 6. Security guarantees

- **Fail closed:** unknown permissions, malformed denies or subject lists, invalid or missing tenants,
  throwing or non-boolean policies and async policies in sync checks all deny.
- **Deny precedence** is global across roles, inheritance and direct permissions, and also applies to
  super admins.
- **Super admin is opt-in and scoped:** nothing is a super admin unless `superAdmin` is configured. Only
  global roles (never `tenantRoles`) or a `when` returning literal `true` confer it. Malformed subjects
  are never super admins, and every decision it causes carries the auditable reason `super_admin`.
- **No privilege from untrusted shape:** unknown roles/features are ignored; prototype keys never resolve.
- **Platform permissions stay on the platform level:** roles assigned only through `tenantRoles` never
  grant a `platformPermissions` entry, not even with `*`.
- **Snapshots are minimal and faithful:** only authorization data (plus listed attributes) is included,
  and `toSnapshot()` refuses to produce a snapshot that would not reproduce the server's access.
  Snapshots are for rendering; servers must never accept them as proof of access.
- **Frontend checks are UX only.** The React adapter hides UI; enforcement belongs on the server.
- **Server adapters** must evaluate a subject from trusted authentication (default `req.user`), load
  resources from trusted storage, respond 401 without a subject and 403 with a generic body, and route
  resolver errors to the framework's error handler. Denial reasons are never sent to clients.
- **Logging is observational:** `onDecision` cannot change outcomes.

## 7. Type system

- `const` type parameter infers the permission union; `NoInfer` makes role, feature and policy keys
  validate against it (autocomplete + "did you mean" errors).
- Rule types: `P | PrefixWildcard<P> | '*'` and their `!` forms.
- `PolicyContext<Subject, Resource>` annotations type `can(perm, { resource })` per permission and make
  `for()` require the annotated subject attributes (`RequiredSubject`). For several permissions at once
  (`canAll`, `canAny`, `<Can allOf/anyOf>`, `authorize([...])`) the resource type is the intersection
  of their policy resource types (`ResourceFor`).
- Subject role/permission/feature fields accept `string` (`LooseString`) for data loaded at runtime.
- `interface Register { permissions: typeof kit }` (module augmentation) types the React adapter globally.
- Helpers: `PermissionOf`, `RoleOf`, `FeatureOf`, `SubjectOf`, `AccessOf`, `SnapshotOf`, `isPermission`, `isRole`, `isFeature`.

## 8. Adapters

**React:** `PermissionProvider { permissions, subject, tenant? }` memoizes `permissions.for()`;
`{ permissions, snapshot }` memoizes `permissions.fromSnapshot()` (a nullish snapshot falls back to
`subject`; passing both throws).
`<Can>`/`<PermissionGuard>` props: `permission | allOf | anyOf | role | feature`, `resource`, `context`,
`fallback`; all supplied requirements must hold; no requirement (an empty `allOf` does not count) ⇒
fallback (fail closed). Hooks throw outside the provider. Files are marked `'use client'`.

**Express:** `authorize(kit, permission | permission[], { subject, resource, tenant, context, mode, onDenied, onUnauthenticated, onNotFound })`.
Uses async `check()`; stores a frozen `{ access, resource, decisions }` in `res.locals.permissionKit` (`getAuthorization`).
Outcomes: non-object subject ⇒ 401; denied ⇒ 403; resource loader returned `null`/`undefined` ⇒ the handler
is skipped and the response is 403, so missing and inaccessible resources are indistinguishable (`onNotFound`
may respond 404 for tenant-scoped loaders; it runs only when the permissions pass without a resource). Handlers may be
async; errors go to `next(err)`; `next` is invoked at most once; when headers were already sent the
default responses are replaced by `next(error)` with a matching `status`. A bare `next()` from `onDenied`
or `onUnauthenticated` forwards the matching 403/401 error, so it can never reach the protected handler.

**Vue:** `createPermissionPlugin(kit, { subject, tenant? } | { snapshot })` (refs, getters or values) provides a
`ComputedRef` of the access object and registers `v-can`. Composables and components throw without the
plugin or `providePermissions()`. `<Can>`/`<PermissionGuard>` follow the React semantics with a `fallback`
slot. `v-can` accepts a permission or a requirement, hides the element (`display: none`) or, with
`v-can:disable`, sets `disabled`/`aria-disabled`. It combines with the template's own `disabled`, `style`
and `v-show` (re-applied after every patch, so a denied element stays hidden/disabled), re-evaluates
reactively, fails closed on invalid values, renders denied elements hidden/disabled during SSR
(`getSSRProps`) and uses the plugin's access (not `providePermissions()` scopes). `createRouteGuard`
requires every matched record's own `meta` requirement; records without requirements are allowed, so a
misspelled key leaves a route public (type `meta` with `PermissionRouteMeta`); signed-out subjects use
`onUnauthenticated`. Client guards and `v-can` are synchronous: async policies deny.

**Angular:** `providePermissions(kit, { subject, tenant? } | { snapshot })` accepts a signal, or a factory run in an
injection context returning a signal, observable or value. Observables are treated as signed out until
they emit and after they error, and are unsubscribed when the injector is destroyed. Factories returning
a plain value are re-run reactively (so `() => auth.user()` is tracked); returning a Promise throws.
`permissionGuard` works for `canActivate`, `canActivateChild` and `canMatch`; it uses the given
requirement, or the own route-config `data` of the route and every ancestor (all must be met, so a child
cannot override a parent's requirement through Angular's data inheritance), and denies routes without
any requirement. Async policies deny. No decorators are used, so plain `tsc` output works with
every Angular compiler mode.

**Server pipeline (all server adapters):** resolve the subject (non-object ⇒ `unauthenticated`), then
the tenant, the resource and the context (in that order), then evaluate with async `check()`. A missing resource after the permissions pass
⇒ `not_found` (403 unless the adapter's `onNotFound` handles it). Defaults: 401 `{ error: 'Unauthorized' }`,
403 `{ error: 'Forbidden' }`; reasons are never sent. Fastify/Koa/Hono default subjects: `request.user`,
`ctx.state.user`, `c.get('user')`. Nest: a guard throws `UnauthenticatedError` (401) and returns `false`
on denial (403); `createPermissionsGuard` requires an explicit `undecorated: 'allow' | 'deny'`, combines
requirements from the handler, the controller and its base classes (a `@SkipPermissions()` class stops
the walk), and keeps decorator metadata in a `Symbol.for` registry shared by duplicate package copies.
`withAuthorization`/`authorizeAction` take the handler before the options so handler parameter types
(including `Request` subclasses such as `NextRequest`) are inferred into the resolvers; unannotated extra
parameters are typed `never`, never `any`. `protectRoutes` normalizes paths (percent-decoding, backslashes,
duplicate and trailing slashes), answers 400 for paths it cannot match reliably (malformed encoding, `.`/`..`
segments, control characters), matches string rules case-insensitively by default, validates rule paths
eagerly, accepts a `pathname` resolver (Next.js `basePath`/i18n), awaits async policies, requires every
matching rule and denies rules without requirements; it complements, never replaces, handler-level checks.

**Store:** `createAccessStore` commits the new access before notifying subscribers; `setSnapshot` loads a snapshot. An invalid subject
resets it to anonymous access and throws; a throwing subscriber does not stop the others (the first error
is rethrown afterwards).

## 9. Test strategy

| Layer | Tooling | Coverage |
| --- | --- | --- |
| Core semantics | Vitest | RBAC, wildcards, denies, PBAC, default allow, inheritance, cycles, config validation, policies (sync/async/throw/non-boolean/hostile thenables), features, tenancy (incl. invalid ids), malformed denies, decision logging (incl. async observers), super admin (bypass flags, `when`, explicit denies, tenant roles, malformed subjects), platform → organization hierarchy (`platformPermissions`, `outranks`, policy `roles`), snapshots (round trip, minimal data, attributes, super admin replay, invalid input, prototype safety) |
| React | Vitest + jsdom + Testing Library | Provider (subject or snapshot), hooks, `Can`, `PermissionGuard`, fallbacks, resources |
| Express | Vitest + real Express 5 + supertest | 401/403/200, missing resources, resource loaders, tenants, `mode`, custom (async) handlers, single `next`, `headersSent`, error propagation |
| Vue | Vitest + jsdom + real Vue 3 (render functions, SSR) | Plugin reactivity, composables, components, `v-can` (hide/disable/updates/invalid values, `:disabled`/`style`/`v-show` re-renders, SSR), subtree providers, router guard |
| Angular | Vitest + jsdom + TestBed (JIT, zoneless) + real Router | Signals, value factories and observables, teardown, tenants, templates, `canActivate`/`canActivateChild`/`canMatch` redirects, parent/child data overrides |
| Server adapters | Vitest + real Fastify 5, Koa 3, Hono 4, NestJS 12, Web `Request` | Shared pipeline outcomes, custom handlers (incl. bare `next()`), path normalization and traversal, async policies in middleware, decorators, controller inheritance and global guards |
| Store | Vitest + `svelte/store` | Subscriptions, tenants, invalid subjects, throwing subscribers, Svelte store contract |
| Types | `tsc --noEmit` with `@ts-expect-error` | Inference, typos, resource typing (single and multi-permission), required subject, `Register`, adapter inference (handlers, resolvers, guards, decorators) |
| Package | `publint`, `scripts/smoke-test.mjs` (`pnpm smoke`) | Exports map, packed tarball, ESM + `require(esm)`, `'use client'` preserved, server adapters import without frameworks, frontend adapters import only their peer |
| Supply chain | `scripts/security-audit.mjs` (`pnpm audit:security`) | Known vulnerabilities in dependencies, pnpm and Node.js (see SECURITY.md) |

## 10. Roadmap

- **Phase 3 (remaining):** optional Angular structural directive
  (`*pkCan`) in a separately compiled package if template sugar beyond `@if` is needed.
  The interactive documentation site is done (`apps/docs`).
- **Phase 4:** policy versioning, permission change auditing, policy testing utilities,
  dynamic policy providers (building on `explain()` and `onDecision`).
