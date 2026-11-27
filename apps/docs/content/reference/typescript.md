# TypeScript

permission-kit infers its types from your configuration. You write no type declarations for permission names, roles or features, and typos fail to compile.

## Inferred names

```ts
const permissions = createPermissions({
  permissions: ['users:read', 'users:delete', 'reports:export'],
  roles: {
    admin: ['*'],
    viewer: ['users:read', 'user:delete'],
    //                     ~~~~~~~~~~~~~ compile error: not a declared permission
  },
});

const access = permissions.for(user);
access.can('users:delete'); // ✓ autocompleted
access.can('users:remove'); // ✗ compile error
access.hasRole('editor'); // ✗ compile error: not a role
```

Rules are typed too: `'users:*'` is only accepted when there are permissions starting with `users:`, and `'!users:delete'` only for declared permissions. Inference relies on `const` type parameters and `NoInfer`, available since TypeScript 5.4.

## Subjects loaded at runtime

Roles and permissions on a subject usually come from a database as plain `string`s. Subjects accept any string there, so you don't need casts; unknown values are ignored at runtime.

```ts
const row = await db.users.find(id); // { id: string; roles: string[] }
permissions.for(row); // ✓
```

## Typed policies

Annotate a policy with `PolicyContext<Subject, Resource>`:

```ts
policies: {
  'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
    resource !== undefined && resource.dietitianId === subject.id,
},
```

This types the rest of your code:

- `access.can('patients:read', { resource })` accepts only a `Patient`;
- `permissions.for(user)` requires a user with the attributes of `Dietitian`;
- `canAll`, `canAny`, `<Can allOf>` and `authorize([...])` require a resource that satisfies the policy of every listed permission;
- server adapters type their `resource` loader, and `getAuthorization()` returns the loaded resource with its type.

## Register your configuration

Framework components cannot see your configuration, so register it once to type them:

```ts [permissions.ts]
export const permissions = createPermissions({ /* … */ });

declare module '@formriff/permission-kit' {
  interface Register {
    permissions: typeof permissions;
  }
}
```

This types `<Can>`, `<PermissionGuard>`, `usePermissions()` and `useCan()` in React, `usePermissions()` and `useCan()` in Vue, `injectPermissions()` and `injectCan()` in Angular, and the NestJS decorators. Vue templates and route `meta` are checked at runtime; type route requirements with `PermissionRouteMeta`.

## Type utilities

| Type | Result |
| --- | --- |
| `PermissionOf<typeof permissions>` | Union of permission names |
| `RoleOf<…>`, `FeatureOf<…>` | Union of role names, feature names |
| `SubjectOf<…>` | The subject type `for()` accepts |
| `AccessOf<…>` | The access object type |
| `SnapshotOf<…>` | The [access snapshot](/authorization/snapshots) type |
| `PolicyContext<Subject, Resource>` | The argument of a policy |
| `ResourceOf<Policies, Permission>` | The resource type of one permission's policy |
| `ResourceFor<Policies, Permissions>` | The resource type that satisfies several policies |
| `Decision`, `DecisionReason` | The result of `explain()` and its reasons |
| `PermissionRouteMeta` (Vue), `PermissionRouteData` (Angular) | Typed route requirements |

```ts
import type { PermissionOf, RoleOf } from '@formriff/permission-kit';

type Permission = PermissionOf<typeof permissions>; // 'users:read' | 'users:delete' | 'reports:export'
type Role = RoleOf<typeof permissions>; // 'admin' | 'viewer'
```

## Type guards for untrusted input

Values from URLs, forms or databases are plain strings. Narrow them before use:

```ts
const requested: string = req.query.permission;

if (permissions.isPermission(requested)) {
  access.can(requested); // requested: Permission
}

permissions.isRole(value); // value is Role
permissions.isFeature(value); // value is Feature
```

## In the playground

The [rule tester](/guide/core-concepts#try-it) shows the runtime side of the same checks: every typo that TypeScript reports also throws a `ConfigurationError` when you create the configuration.
