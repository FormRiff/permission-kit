# Checking access

`permissions.for(subject)` resolves a user's roles once and returns an access object. Every check on it is a fast, synchronous function call that returns the same answer in the browser and on the server.

## The access object

```ts
const access = permissions.for(user); // user from your auth layer, or null
const scoped = permissions.for(user, { tenant: 'acme' }); // with an active organization
```

Create it once per request on the server, or once per user change on the client; the frontend adapters do this for you.

| Member | Returns |
| --- | --- |
| `can(permission, options?)`, `cannot(…)` | `boolean` |
| `canAll(permissions, options?)`, `canAny(…)` | `boolean` |
| `explain(permission, options?)` | `Decision` with `reason` and `message` |
| `check(permission, options?)` | `Promise<Decision>`, supports async policies |
| `enforce(permission, options?)` | Like `check`, rejects with `ForbiddenError` |
| `hasRole(role)`, `hasAnyRole(roles)`, `hasFeature(feature)` | `boolean` |
| `outranks(role \| roles)` | `boolean`, see [Admin hierarchy](/authorization/admin-hierarchy) |
| `isSuperAdmin` | `boolean`, see [Super admin](/authorization/super-admin) |
| `filter(items, select?)` | The items the user may see |
| `roles`, `features`, `grantedPermissions` | Effective roles, features, and permissions granted before policies |
| `toSnapshot(options?)` | JSON for your frontend, see [Access snapshots](/authorization/snapshots) |

## Permission checks

```ts
access.can('users:read');
access.cannot('users:delete');
access.canAll(['users:read', 'reports:read']); // every one
access.canAny(['users:delete', 'reports:export']); // at least one
```

`canAll([])` is `true` and `canAny([])` is `false`, as in mathematics. Every check accepts `{ resource, context }` options for [resource policies](/authorization/policies):

```ts
access.can('patients:read', { resource: patient });
access.can('reports:export', { context: { ip: request.ip, now: new Date() } });
```

## Roles and features

```ts
access.hasRole('viewer'); // true for a manager that inherits viewer
access.hasAnyRole(['admin', 'owner']);
access.hasFeature('pro');
access.roles; // ['manager', 'viewer']: assigned and inherited
```

Prefer permission checks over role checks in application code. `can('reports:export')` keeps working when you add a new role; `hasRole('manager')` has to be updated everywhere.

## Explaining decisions

`explain()` returns the full decision instead of a boolean:

```ts
access.explain('users:delete');
// {
//   allowed: false,
//   permission: 'users:delete',
//   reason: 'no_grant',
//   message: 'Denied "users:delete": no role or direct permission grants it.',
//   subjectId: 'user-123',
// }
```

| Field | Meaning |
| --- | --- |
| `allowed` | The outcome |
| `reason` | Why: `granted`, `super_admin`, `explicit_deny`, `no_grant`, … ([all reasons](/authorization/decision-logging#decision-reasons)) |
| `message` | A human-readable explanation for logs and debugging |
| `rule` | The rule that decided, e.g. `{ rule: '!users:delete', source: { type: 'role', role: 'support' } }` |
| `subjectId`, `tenant` | Who was checked, and in which organization |

## Explore a decision

Pick a user, a permission and a resource. The pipeline shows which step allowed or denied the request; the order is described in [Evaluation order](/reference/evaluation).

<div data-demo="decision-explorer"></div>

## Async checks

Synchronous checks cannot wait for a database. When a policy returns a promise (for example a relationship lookup), use `check()` or `enforce()`:

```ts
const decision = await access.check('documents:edit', { resource: document });

// Throws ForbiddenError (status 403) when denied; the message never contains the reason.
await access.enforce('documents:edit', { resource: document });
```

In `can()` and the other synchronous APIs an async policy denies with the reason `async_policy`, so a forgotten `await` can never allow something by accident.

## Filtering lists

`filter()` keeps the items a user may see. Items without a requirement are kept; an array requires every listed permission.

```ts
const navigation = [
  { label: 'Users', href: '/users', permission: 'users:read' },
  { label: 'Reports', href: '/reports', permission: 'reports:read' },
  { label: 'Settings', href: '/settings', permission: 'settings:manage' },
  { label: 'Help', href: '/help' }, // always visible
];

access.filter(navigation);
access.filter(tabs, (tab) => tab.requires); // read the requirement from another field
```

## Declarative requirements

Components, directives and guards describe access as an object. You can evaluate the same objects yourself:

```ts
import { checkRequirement, meetsRequirement } from '@formriff/permission-kit';

meetsRequirement(access, { anyOf: ['reports:read', 'reports:export'], feature: 'pro' }); // sync
await checkRequirement(access, { permission: 'documents:edit', resource: document }); // awaits async policies
```

A requirement can combine `permission`, `allOf`, `anyOf`, `role`, `feature`, `resource` and `context`; all given parts must hold. An empty or malformed requirement is never met.
