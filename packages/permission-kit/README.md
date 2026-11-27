# permission-kit

**Authorization, simplified.** A lightweight, type-safe, framework-agnostic authorization toolkit.
Define roles, permissions and policies once — enforce them everywhere.

- Zero runtime dependencies, no external services
- Permission, role and feature names inferred from your config (autocomplete + compile-time checks)
- RBAC, direct permissions (PBAC), explicit deny, role inheritance
- Resource-level policies (ABAC / ownership), multi-tenancy, feature entitlements
- Super admins and multi-level administration (platform → organization owner → organization admin)
- Ready-made backend → frontend handoff: JSON access snapshots rendered with the same config
- Adapters for React, Vue, Angular, Next.js, Express, Fastify, Koa, Hono and NestJS, plus a
  framework-neutral store and server helpers for everything else; the core runs anywhere
  (browser, Node, Bun, Deno, edge)
- Every decision is explainable (`explain()`), observable (`onDecision`) and fails closed

```sh
pnpm add @formriff/permission-kit
```

ESM-only. Requires Node.js 22+ (which supports `require()` of ESM) or any modern bundler.
Framework packages are optional peer dependencies: install only the framework you use.

## Framework support

| Framework | Import | What you get |
| --- | --- | --- |
| Any (vanilla JS, Svelte, Solid, Lit, Preact, Qwik, workers, CLIs) | `@formriff/permission-kit` | `permissions.for(user)` and an observable `createAccessStore()` |
| React 18+ (incl. Next.js App Router, Remix, Gatsby, React Native) | `@formriff/permission-kit/react` | Provider, hooks, `<Can>`, `<PermissionGuard>` |
| Vue 3.3+ (incl. Nuxt) | `@formriff/permission-kit/vue` | Plugin, composables, `<Can>`, `<PermissionGuard>`, `v-can`, vue-router guard |
| Angular 17+ | `@formriff/permission-kit/angular` | `providePermissions()`, signal-based `injectPermissions()`, functional route guards |
| Next.js | `@formriff/permission-kit/next` | Route handlers, server actions, middleware path rules |
| Web-standard servers (Remix, React Router, SvelteKit, Astro, SolidStart, Nuxt/h3, Bun, Deno, Workers) | `@formriff/permission-kit/fetch` | `withAuthorization()` for `Request → Response` handlers, `protectRoutes()` |
| Express 4/5 | `@formriff/permission-kit/express` | `authorize()` middleware |
| Fastify | `@formriff/permission-kit/fastify` | `authorize()` preHandler |
| Koa | `@formriff/permission-kit/koa` | `authorize()` middleware |
| Hono 4 | `@formriff/permission-kit/hono` | `authorize()` middleware (all Hono runtimes) |
| NestJS | `@formriff/permission-kit/nest` | Guards and `@RequirePermissions()` decorators |
| Anything else on the server (tRPC, GraphQL, queues, RPC) | `@formriff/permission-kit/server` | `createAuthorizer()`, `authorizeAction()`, `assertAuthorized()` |

Server adapters are typed structurally and import nothing from their framework, so they add no
dependencies. The test suite runs against React 19, Vue 3.5, Angular 22, Svelte 5, Express 5,
Fastify 5, Koa 3, Hono 4 and NestJS 12; Next.js is covered through the Web-standard `fetch` tests.

> **Frontend checks are for user experience, not a security boundary.** Always enforce
> authorization on the server with a trusted, authenticated identity.

## Define permissions

```ts
// permissions.ts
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
```

Typos are compile errors: `manager: ['users:raed']` → *Did you mean "users:read"?*

These names are only an example. Your application chooses every permission, role, feature and
super admin role (for example `patients:read`, `dietitian`, `systeembeheerder`); the package hardcodes
none of them, and the types are inferred from your configuration.

### Rules

| Rule             | Meaning                                                       |
| ---------------- | ------------------------------------------------------------- |
| `'users:read'`   | Grants one permission                                         |
| `'users:*'`      | Grants every permission starting with `users:` (multi-segment aware) |
| `'*'`            | Grants every declared permission                              |
| `'!users:delete'`| Explicitly denies — **denies always win**, across all roles   |

### Role inheritance

```ts
roles: {
  viewer: ['users:read', 'reports:read'],
  manager: { inherits: ['viewer'], permissions: ['users:create', 'reports:export'] },
}
```

Inherited denies stay authoritative. `hasRole('viewer')` is `true` for a manager.
Unknown roles, unknown permissions and inheritance cycles throw a `ConfigurationError` at startup.

## Check permissions anywhere

```ts
const access = permissions.for({ id: 'user-123', roles: ['manager'] });

access.can('users:read'); // true
access.can('users:delete'); // false
access.hasRole('manager'); // true
access.canAll(['users:read', 'reports:read']); // true
access.canAny(['users:delete', 'reports:export']); // true

access.explain('users:delete');
// { allowed: false, reason: 'no_grant', message: 'Denied "users:delete": no role or direct permission grants it.', ... }
```

| Member | Description |
| --- | --- |
| `can`, `cannot`, `canAll`, `canAny` | Synchronous checks; accept `{ resource, context }` |
| `explain(permission, options)` | Synchronous `Decision` with `reason`, `message` and matched `rule` |
| `check(permission, options)` | `Promise<Decision>`; supports async policies |
| `enforce(permission, options)` | Like `check`, rejects with `ForbiddenError` (status 403) |
| `hasRole`, `hasAnyRole`, `hasFeature` | Role (incl. inherited) and entitlement checks |
| `outranks(role \| roles)` | Whether the subject ranks above a role (see [Admin hierarchy](#admin-hierarchy-platform--organization)) |
| `filter(items, select?)` | Keeps items whose `permission` (or selected requirement) is granted |
| `roles`, `features`, `grantedPermissions` | Effective roles/features and permissions granted before policies |
| `isSuperAdmin` | Whether the subject is a super admin (see [Super admin](#super-admin-system-administrator)) |
| `toSnapshot({ attributes })` | JSON for your frontend (see [Access snapshots](#backend--frontend-access-snapshots)) |

Declarative requirements (`{ permission, allOf, anyOf, role, feature, resource, context }`, as used by
components, directives and guards) can be checked with `meetsRequirement(access, requirement)` (sync) or
`await checkRequirement(access, requirement)` (async policies). Empty or malformed requirements are never met.

Subjects may also carry direct grants and denies: `{ id, roles, permissions: ['reports:export', '!users:delete'] }`.
Pass `null` for signed-out users. Unknown roles from your database are ignored, never trusted. Malformed
direct grants are ignored, while anything that could hide a deny fails closed and denies everything: a
malformed direct deny (e.g. `'!users:read '`), or `roles`, `permissions` or the active tenant's
`tenantRoles` entry not being an array of strings.

## Resource policies (ABAC, ownership)

```ts
import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

export const permissions = createPermissions({
  permissions: ['patients:read'],
  roles: { dietitian: ['patients:read'] },
  policies: {
    'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
      resource !== undefined &&
      resource.dietitianId === subject.id &&
      resource.organizationId === subject.organizationId,
  },
});

access.can('patients:read', { resource: patient });
```

- Policies run only after a role or direct grant matched (or under `defaultPolicy: 'allow'`), and
  **always** run when defined — with `resource: undefined` when the check has no resource. Decide
  explicitly what that means (e.g. `resource === undefined ||` to allow showing a "Patients" menu item).
- Only a literal `true` allows. A policy that throws denies (`policy_error`).
- The context contains `subject`, `resource`, `context` (environment), `tenant`, `permission`, the
  subject's effective `roles` and `outranks(role)`.
- Annotating `PolicyContext<Subject, Resource>` types the `resource` option of `can()` and requires
  `permissions.for()` to receive a subject with those attributes. With `canAll`/`canAny`, the resource
  must satisfy the policy of every listed permission.
- Async policies (e.g. relationship lookups) work with `check()` / `enforce()`; synchronous checks
  deny them with reason `async_policy`.
- On the server, load resources from a trusted source (your database), never from the request body.

## Feature entitlements

```ts
createPermissions({
  // ...
  features: {
    pro: ['reports:export'],
    enterprise: ['reports:*', 'audit:read'],
  },
});

permissions.for({ id: 'u1', roles: ['admin'], features: ['pro'] }).can('reports:export'); // true
```

A gated permission requires the role/permission grant **and** at least one of its features.

## Multi-tenancy

```ts
const permissions = createPermissions({
  // ...
  tenancy: { resourceTenant: 'organizationId' }, // or (resource) => resource.org.id
});

const subject = { id: 'u1', tenantRoles: { 'org-1': ['owner'], 'org-2': ['member'] } };
const access = permissions.for(subject, { tenant: 'org-1' });

access.can('patients:read', { resource: { organizationId: 'org-2' } }); // false (tenant_mismatch)
```

- Effective roles = global `roles` + `tenantRoles[activeTenant]`.
- When tenancy is configured, every resource passed to a check must belong to the active tenant.
  Resources without a tenant (`null`/`undefined`) are denied unless `allowUnscopedResources: true`;
  invalid tenant ids (empty strings, `NaN`, objects, booleans) are always denied.
- Tenant ids may be strings, finite numbers or bigints and are compared as strings (`42` equals `'42'`).

## Super admin (system administrator)

A role such as `admin: ['*']` grants every permission, but policies, feature gates and tenant scoping
still apply to it. A **super admin** (system administrator / systeembeheerder) skips those as well:

```ts
const permissions = createPermissions({
  // ...
  roles: { sysadmin: [], dietitian: ['patients:read'] },
  superAdmin: ['sysadmin'],
});

const access = permissions.for({ id: 'u1', roles: ['sysadmin'] }, { tenant: 'org-1' });
access.isSuperAdmin;                                      // true
access.can('patients:read', { resource: otherOrgPatient }); // true: no policy, feature or tenant check
access.explain('reports:export').reason;                  // 'super_admin'
```

The object form makes it configurable:

```ts
superAdmin: {
  roles: ['sysadmin'],                                    // and/or:
  when: (subject) => subject.isSystemAdmin === true,     // e.g. a flag from your identity provider
  bypass: { policies: true, features: true, tenancy: false }, // each defaults to true
},
```

- Only **global** role assignments (`subject.roles`, including inherited roles) make someone a super
  admin. The same role in `tenantRoles` only grants its own rules, so an organization admin can never
  escape their organization.
- **Explicit denies still win**, so you can restrict a super admin: `permissions: ['!billing:*']`.
  Undeclared permissions and malformed subjects are still denied.
- `when` must return a literal `true`; errors and promises count as "not a super admin".
- Every super admin decision has the reason `super_admin`; log them with `onDecision` for auditing.
- As with any role, the super admin role or flag must come from your trusted backend, never from the client.
- Frameworks: `access.isSuperAdmin` (React `usePermissions()`, store, server `getAuthorization()`), and
  `isSuperAdmin()` in the Vue and Angular helpers.
- Need an organization-level "super admin" below the platform level? See [Admin hierarchy](#admin-hierarchy-platform--organization).

## Admin hierarchy (platform → organization)

Multi-tenant products usually need several admin levels: a platform level that creates organizations,
an owner who runs one organization, and admins below the owner. Model them with global roles,
per-organization roles, `platformPermissions` and `outranks`:

```ts
export const permissions = createPermissions({
  permissions: [
    'organizations:create', 'organizations:delete',
    'billing:manage', 'settings:manage',
    'members:read', 'members:invite', 'members:remove',
  ],
  roles: {
    platformAdmin: [],                                               // platform level
    owner: { inherits: ['admin'], permissions: ['*'] },              // organization super admin
    admin: { inherits: ['member'], permissions: ['members:*', 'settings:manage'] },
    member: ['members:read'],
  },
  superAdmin: ['platformAdmin'],            // every permission, in every organization
  platformPermissions: ['organizations:*'], // organization roles never grant these, not even with '*'
  tenancy: { resourceTenant: 'organizationId' },
  policies: {
    // Only manage members you outrank, and never yourself.
    'members:remove': ({ subject, resource, outranks }: PolicyContext<{ id: string }, Member>) =>
      resource !== undefined && resource.id !== subject.id && outranks(resource.role),
  },
});

// Platform roles are global (`roles`); organization roles are per organization (`tenantRoles`).
const platform = permissions.for({ id: 'nina', roles: ['platformAdmin'] });
const owner = permissions.for({ id: 'emma', tenantRoles: { acme: ['owner'] } }, { tenant: 'acme' });
const admin = permissions.for({ id: 'alex', tenantRoles: { acme: ['admin'] } }, { tenant: 'acme' });

platform.can('organizations:create'); // true  (super admin)
owner.can('organizations:create');    // false (platform permission)
owner.can('billing:manage');          // true
admin.can('billing:manage');          // false
owner.can('members:remove', { resource: { id: 'ruben', organizationId: 'acme', role: 'admin' } }); // true
admin.can('members:remove', { resource: { id: 'ruben', organizationId: 'acme', role: 'admin' } }); // false
admin.outranks('member');             // true
```

| Level | Assigned as | Can |
| --- | --- | --- |
| Platform super admin | `roles: ['platformAdmin']` + `superAdmin` | Everything, in every organization (explicit denies still apply) |
| Organization owner | `tenantRoles: { acme: ['owner'] }` | Everything inside Acme except platform permissions; manages admins |
| Organization admin | `tenantRoles: { acme: ['admin'] }` | Settings and members ranked below admin; no billing |

- **`platformPermissions`**: grants from roles assigned through `tenantRoles` are ignored for these
  permissions (reason `no_grant`). Only global roles, the subject's own `permissions` and super admins
  grant them; denies from tenant roles still apply. Assign organization roles through `tenantRoles`: a
  role in `subject.roles` is global and counts as platform level.
- **`outranks(role | roles)`**: role inheritance is the hierarchy. It is `true` when one of the subject's
  effective roles inherits every given role, so nobody outranks their own role. Unknown roles, empty lists,
  anonymous and malformed subjects return `false`. It is available in the policy context, on `access` and in
  the Vue/Angular helpers. It only looks at roles: super admins skip policies instead (by default).
- Show only assignable roles in a role picker with
  `orgRoles.filter((role) => access.isSuperAdmin || access.outranks(role))`.
- On the server, load the target member's role from your database, never from the request.
- All names are yours; `platformAdmin`, `owner` and `admin` are examples.

## Backend → frontend (access snapshots)

The backend owns the user's roles. Send the frontend a versioned, JSON-safe **access snapshot** and
render from it with the same `permissions.ts`:

```ts
// Server: GET /api/me/access (Express, Next.js, Nest, ...)
app.get('/api/me/access', authenticate, async (req, res) => {
  const user = await users.loadWithRoles(req.user.id); // trusted data from your database
  res.json(permissions.for(user, { tenant: req.get('x-organization') }).toSnapshot());
});
```

```tsx
// React (or a Next.js client component)
<PermissionProvider permissions={permissions} snapshot={snapshot}>
  <App />
</PermissionProvider>
```

```ts
createPermissionPlugin(permissions, { snapshot: snapshotRef });                    // Vue
providePermissions(permissions, { snapshot: () => inject(HttpClient).get<Snapshot>('/api/me/access') }); // Angular
accessStore.setSnapshot(snapshot);                                                 // Svelte, Solid, Lit, vanilla
const access = permissions.fromSnapshot(snapshot);                                 // anywhere
```

In the Next.js App Router, a server component can call `toSnapshot()` and pass the result to a client
component that renders `<PermissionProvider snapshot={snapshot}>`. Type it with `SnapshotOf<typeof permissions>`.

```json
{
  "version": 1,
  "subject": { "id": "u-1", "roles": [], "permissions": [], "features": ["pro"], "tenantRoles": { "acme": ["owner"] } },
  "tenant": "acme",
  "roles": ["owner", "admin", "manager", "viewer"],
  "grantedPermissions": ["members:read", "members:invite", "members:remove", "billing:manage"],
  "isSuperAdmin": false
}
```

- The client re-evaluates the minimal `subject` with your configuration, so `can()`, resource policies,
  tenancy, features and `outranks` behave exactly as on the server. `roles`, `grantedPermissions` and
  `isSuperAdmin` are included for debugging and non-JavaScript clients.
- Minimal by default: the id, known roles, direct permissions, known features and the active tenant's
  roles only. Names, emails, other organizations' roles and unknown roles or features are left out. Opt in
  to attributes your policies need with `toSnapshot({ attributes: ['organizationId'] })`; reserved names
  and values that are not JSON-safe throw.
- `toSnapshot()` replays the snapshot and throws when the client would get different roles, granted
  permissions or super admin status, e.g. when `superAdmin.when` reads an attribute you did not include.
- `fromSnapshot(null)` is signed out. Invalid snapshots and unknown versions throw a `PermissionKitError`
  (the store signs out first); malformed lists inside a snapshot deny everything.
- **Never accept a snapshot from a client as proof of access.** It is for rendering only: the server
  authorizes every request from its own data. Re-fetch the snapshot after role changes, and deploy the same
  `permissions.ts` to both sides.

## Decision logging

```ts
createPermissions({
  // ...
  onDecision: (decision, { subject, resource }) => audit.log(decision),
});
```

Errors thrown by `onDecision` and rejections from async observers are ignored (and not awaited),
so logging can never change an outcome or crash a request.

| Reason | Allowed | Meaning |
| --- | --- | --- |
| `granted` | ✅ | A role or direct grant matched (and policies passed) |
| `super_admin` | ✅ | The subject is a super admin (bypassed checks were skipped) |
| `default_allow` | ✅ | No rule matched and `defaultPolicy` is `'allow'` |
| `unknown_permission` | ❌ | Permission not declared |
| `explicit_deny` | ❌ | A `!` rule matched |
| `no_grant` | ❌ | Nothing grants it (default deny) |
| `missing_feature` | ❌ | Subject lacks a gating feature |
| `tenant_mismatch` | ❌ | Resource belongs to another (or no) tenant |
| `no_subject` | ❌ | A policy needs a subject but access is anonymous |
| `policy_denied` / `policy_error` / `async_policy` | ❌ | Policy returned non-`true`, threw, or is async in a sync check |

## React

```tsx
import { Can, PermissionGuard, PermissionProvider, usePermissions } from '@formriff/permission-kit/react';

<PermissionProvider permissions={permissions} subject={currentUser}>
  <App />
</PermissionProvider>

<Can permission="users:delete">
  <DeleteUserButton />
</Can>

<Can permission="reports:export" fallback={<UpgradeMessage />}>
  <ExportButton />
</Can>

<PermissionGuard permission="settings:manage" fallback={<AccessDenied />}>
  <SettingsPage />
</PermissionGuard>

function ExportReport() {
  const { can } = usePermissions();
  return <Button disabled={!can('reports:export')}>Export report</Button>;
}
```

`<Can>` / `<PermissionGuard>` accept `permission`, `allOf`, `anyOf`, `role`, `feature`, `resource`, `context`
and `fallback`; all given requirements must hold, and a `<Can>` without requirements (or with only an
empty `allOf`) renders the fallback.
Filter navigation with `usePermissions().filter(navItems)`. Components are marked `'use client'`.
Pass `snapshot={snapshot}` instead of `subject`/`tenant` to render a [backend snapshot](#backend--frontend-access-snapshots).

Register your kit once to type-check permission names in JSX and hooks:

```ts
declare module '@formriff/permission-kit' {
  interface Register {
    permissions: typeof permissions;
  }
}
```

## Express

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/express';

router.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), deleteUser);

router.get(
  '/orgs/:org/patients/:id',
  authenticate,
  authorize(permissions, 'patients:read', {
    tenant: (req) => req.params.org,
    resource: (req) => db.patients.findOne({ id: req.params.id, organizationId: req.params.org }), // trusted, tenant-scoped
  }),
  (req, res) => res.json(getAuthorization(res)?.resource),
);
```

- The subject defaults to `req.user` (override with `subject: (req) => ...`). Build it from your
  authentication layer — never from roles or permissions sent by the client.
- Responds `401 { error: 'Unauthorized' }` without a subject (anything that is not an object, e.g. `false`)
  and `403 { error: 'Forbidden' }` when denied. Denial reasons are not sent to clients; log them with `onDecision`.
- When the `resource` loader returns `null`/`undefined`, the handler never runs and the response is `403`,
  so missing resources and inaccessible ones (e.g. ids from other tenants) look the same. If your loader is
  scoped to the active tenant you can respond `404` from `onNotFound`, which is only called when the
  permissions are granted without a resource; calling `next()` there continues without a resource.
- Options: `subject`, `resource`, `tenant`, `context`, `mode: 'all' | 'any'`, `onDenied`, `onUnauthenticated`,
  `onNotFound`. Handlers may be async. Calling `next()` without an error from `onDenied`/`onUnauthenticated`
  forwards a 403/401 error to your error handler; it never continues to the route.
- Errors from resolvers and handlers are passed to `next(err)`, and `next` is called at most once. If a response
  was already started, the error (with `status`) is passed to `next` instead of writing a second response.
- `getAuthorization(res)` returns `{ access, resource, decisions }`.
- Works with Express 4 and 5 without depending on Express.

Any server can also use the core directly: `await permissions.for(user).enforce('users:delete')`
throws a `ForbiddenError` with `status`/`statusCode` 403.

## Vue

```ts
// main.ts
import { createPermissionPlugin, createRouteGuard } from '@formriff/permission-kit/vue';

const currentUser = ref<User | null>(null); // a ref, getter or Pinia state
const permissionPlugin = createPermissionPlugin(permissions, { subject: currentUser, tenant: () => org.value });
app.use(permissionPlugin);
router.beforeEach(createRouteGuard(permissionPlugin, { onDenied: () => '/forbidden', onUnauthenticated: () => '/login' }));
// routes: { path: '/settings', component: Settings, meta: { permission: 'settings:manage' } }
```

```vue
<script setup lang="ts">
import { Can, useCan, usePermissions } from '@formriff/permission-kit/vue';
const { can, hasRole } = usePermissions();
const canRead = useCan('patients:read', () => ({ resource: props.patient }));
</script>

<template>
  <Can permission="reports:export">
    <ExportButton />
    <template #fallback><UpgradeMessage /></template>
  </Can>
  <button v-can="'users:delete'">Delete</button>            <!-- hidden when denied -->
  <button v-can:disable="{ anyOf: ['reports:export'] }">Export</button>
  <button :disabled="!can('users:create')">Create</button>
</template>
```

- Everything is reactive: changing the subject or tenant ref updates components, `v-can` and guards.
  Use `{ snapshot: ref }` instead of `subject`/`tenant` to render a [backend snapshot](#backend--frontend-access-snapshots).
- `usePermissions()` returns `can`, `cannot`, `canAll`, `canAny`, `hasRole`, `hasAnyRole`, `outranks`,
  `hasFeature`, `isSuperAdmin`, `explain`, `meets(requirement)` and the `access` computed. `useCan()` returns a `ComputedRef<boolean>`.
- `createRouteGuard` checks `permission`/`allOf`/`anyOf`/`role`/`feature` in the `meta` of every matched
  route record; routes without requirements are allowed, so a misspelled key leaves a route public. Type
  the values with `declare module 'vue-router' { interface RouteMeta extends PermissionRouteMeta {} }`.
  `providePermissions()` scopes access to a subtree.
- `v-can` only hides (`display: none`) or disables elements; it is a UX helper, not a security boundary.
  It works alongside `:disabled`, `:style` and `v-show`, renders denied elements hidden/disabled during SSR,
  and always uses the plugin's access (use `<Can>` inside `providePermissions()` subtrees).
- Client-side checks are synchronous: async policies deny in `v-can`, `<Can>` and the route guard.

## Angular

```ts
// app.config.ts
import { providePermissions } from '@formriff/permission-kit/angular';

export const appConfig: ApplicationConfig = {
  providers: [providePermissions(permissions, { subject: () => inject(AuthService).user })], // signal or observable
};

// app.routes.ts
import { permissionGuard } from '@formriff/permission-kit/angular';

export const routes: Routes = [
  {
    path: 'settings',
    component: SettingsPage,
    canActivate: [permissionGuard('settings:manage', { onDenied: () => inject(Router).parseUrl('/forbidden') })],
  },
  { path: 'reports', canMatch: [permissionGuard()], data: { anyOf: ['reports:read'] }, loadChildren: () => import('./reports') },
];
```

```ts
@Component({
  template: `
    @if (permissions.can('users:delete')) { <button>Delete</button> }
    <button [disabled]="!canExport()">Export</button>
  `,
})
export class Toolbar {
  readonly permissions = injectPermissions();
  readonly canExport = injectCan('reports:export');
}
```

- Built on signals: templates, `computed()` and `effect()` update when the subject or tenant changes.
  Observables are supported; until one emits, and after it errors, the subject is treated as signed out.
  Use `{ snapshot }` (signal, observable or factory, e.g. `HttpClient`) instead of `subject`/`tenant` to render a
  [backend snapshot](#backend--frontend-access-snapshots).
- A subject factory may return a signal, an observable or a plain value; plain values are recomputed when
  the signals they read change (`() => inject(Auth).user()`). Promises are rejected: wrap them with `from()`.
- `permissionGuard()` works as `canActivate`, `canActivateChild` and `canMatch`. Without an argument it reads
  the requirement from the `data` of the route and of every ancestor route (all must pass, and a child cannot
  override a parent's requirement); a guarded route without any requirement is denied. Type route data with
  `data: { ... } satisfies PermissionRouteData`. Async policies deny in guards and templates. Resolve the
  current user before the first navigation (e.g. `provideAppInitializer`) so guards don't deny while it loads.
- The adapter only uses functional APIs (no decorators), so it works with standalone and NgModule apps.

## Svelte, Solid, Lit and vanilla JavaScript

`createAccessStore()` is an observable that implements the Svelte store contract:

```ts
// access.ts
import { createAccessStore } from '@formriff/permission-kit';
export const access = createAccessStore(permissions, null);
// after sign-in / sign-out: access.setSubject(user); access.setTenant(orgId);
// or from your backend: access.setSnapshot(await fetch('/api/me/access').then((r) => r.json()));
```

```svelte
<script lang="ts">
  import { access } from './access';
</script>

{#if $access.can('users:delete')}<button>Delete</button>{/if}
```

- Solid: `const access = from(store)`. Lit or vanilla: `store.subscribe((access) => render(access))`.
  `store.get()` returns the current access synchronously.

## Server-side integrations

All server adapters share the same pipeline and options as Express: `subject`, `resource`,
`tenant`, `context`, `mode`, and the default `401 { error: 'Unauthorized' }` / `403 { error: 'Forbidden' }`
responses without denial reasons. A missing resource denies with 403 unless you handle `onNotFound`.

### Next.js and Web-standard handlers

```ts
// app/api/patients/[id]/route.ts
import { withAuthorization } from '@formriff/permission-kit/next';

export const GET = withAuthorization(
  permissions,
  'patients:read',
  async (request, { resource }, ctx: { params: Promise<{ id: string }> }) => Response.json(resource),
  { subject: () => getCurrentUser(), resource: async (_request, { params }) => db.patient.find((await params).id) },
);

// app/actions.ts ('use server')
import { authorizeAction } from '@formriff/permission-kit/next';

export const deleteUser = authorizeAction(
  permissions,
  'users:delete',
  async ({ access }, id: string) => db.user.delete(id),
  { subject: () => getCurrentUser() },
);
```

- The handler/action comes before the options so its parameter types flow into the resolvers.
- `authorizeAction` throws `UnauthenticatedError` (401) / `ForbiddenError` (403); `withAuthorization` responds
  with JSON (customize with `onUnauthenticated`, `onDenied`, `onNotFound`).
- Annotate the request type (e.g. `request: NextRequest`) and extra parameters on the handler; the resolvers
  infer them. Unannotated extra parameters are typed `never`, so they cannot be used by accident.
- `protectRoutes(permissions, rules, { subject })` returns a `Response` for a denied request (or `undefined`)
  for coarse path rules in middleware. Paths are normalized (percent-decoding, duplicate slashes), string
  rules match case-insensitively (`caseSensitive: true` to opt out), paths with `.`/`..` segments or
  malformed encoding get `400`, async policies are awaited, and every matching rule must pass. With a
  Next.js `basePath` or i18n, pass `pathname: (request) => request.nextUrl.pathname`. **Middleware is not a security boundary** (see CVE-2025-29927): always also
  authorize in the route handler or server action.
- `@formriff/permission-kit/fetch` exports the same helpers for Remix / React Router, SvelteKit, Astro, SolidStart,
  Nuxt (h3 `toWebRequest`), Bun, Deno and Cloudflare Workers.

### Fastify, Koa, Hono

```ts
import { authorize as fastifyAuthorize } from '@formriff/permission-kit/fastify';
app.delete('/users/:id', { preHandler: fastifyAuthorize(permissions, 'users:delete') }, handler);
// subject defaults to request.user; read the result with getAuthorization(request)

import { authorize as koaAuthorize } from '@formriff/permission-kit/koa';
router.delete('/users/:id', koaAuthorize(permissions, 'users:delete'), deleteUser);
// subject defaults to ctx.state.user; result in getAuthorization(ctx)

import { authorize as honoAuthorize } from '@formriff/permission-kit/hono';
app.delete('/users/:id', honoAuthorize(permissions, 'users:delete'), (c) => c.json(deleted));
// subject defaults to c.get('user'); result in getAuthorization(c)
```

### NestJS

```ts
import { authorize, createPermissionsGuard, RequirePermissions, SkipPermissions } from '@formriff/permission-kit/nest';

// Per route: a guard instance (subject defaults to request.user)
@Delete(':id')
@UseGuards(AuthGuard('jwt'), authorize(permissions, 'users:delete'))
remove(@Param('id') id: string) {}

// Or globally, driven by decorators. The authentication guard must also be global (APP_GUARD)
// and registered first, so request.user is set when the permissions guard runs.
providers: [
  { provide: APP_GUARD, useClass: JwtAuthGuard },
  { provide: APP_GUARD, useValue: createPermissionsGuard(permissions, { undecorated: 'deny' }) },
];

@RequirePermissions('reports:read')
@Controller('reports')
export class ReportsController {
  @RequirePermissions('reports:export') @Get('export') export() {}
  @SkipPermissions() @Get('health') health() {}
}
```

- Without a subject the guard throws a 401 error; denials return `false`, which Nest turns into `403`.
- `undecorated: 'deny'` makes handlers without permission metadata fail closed. Class (including base
  controller classes) and handler requirements are combined; `@SkipPermissions()` on a handler overrides the
  class requirements, and on a subclass it overrides inherited ones.
- Works with HTTP and GraphQL (`getArgs()[2].req`); pass `request: (ctx) => ...` for other transports.

### tRPC, GraphQL, queues and other servers

```ts
import { assertAuthorized, createAuthorizer } from '@formriff/permission-kit/server';

const canReadPatient = createAuthorizer(permissions, 'patients:read', {
  subject: (ctx: Context, id: string) => ctx.user,
  resource: (ctx, id) => ctx.db.patient.find(id),
});

const outcome = await canReadPatient(ctx, input.id); // { status: 'allowed' | 'denied' | 'not_found' | 'unauthenticated', ... }
assertAuthorized(outcome); // throws UnauthenticatedError / ForbiddenError
return outcome.resource;
```

## Type utilities

`PermissionOf<typeof permissions>`, `RoleOf<…>`, `FeatureOf<…>`, `SubjectOf<…>`, `AccessOf<…>`, `SnapshotOf<…>`,
`PolicyContext<Subject, Resource>`, `ResourceOf<Policies, Permission>`, `ResourceFor<Policies, Permissions>`,
`Decision`, plus `permissions.isPermission(value)`,
`isRole(value)` and `isFeature(value)` type guards for untrusted input.

## License

MIT
