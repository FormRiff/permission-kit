# Configuration

Everything `createPermissions()` accepts. The configuration is validated once, when it is created, and frozen afterwards.

## Overview

```ts
createPermissions({
  permissions: ['users:read', /* … */], // required
  roles: { admin: ['*'], /* … */ }, // required
  features: { pro: ['reports:export'] },
  policies: { 'patients:read': (ctx) => /* … */ true },
  defaultPolicy: 'deny',
  tenancy: { resourceTenant: 'organizationId', allowUnscopedResources: false },
  superAdmin: ['sysadmin'],
  platformPermissions: ['organizations:*'],
  onDecision: (decision, details) => {},
});
```

| Option | Type | Default | Guide |
| --- | --- | --- | --- |
| `permissions` | `string[]` | required | [Core concepts](/guide/core-concepts#permissions) |
| `roles` | `Record<Role, Rule[] \| { inherits?, permissions? }>` | required | [Roles](/guide/core-concepts#roles) |
| `features` | `Record<Feature, GrantRule[]>` | none | [Feature entitlements](/authorization/features) |
| `policies` | `Partial<Record<Permission, Policy>>` | none | [Resource policies](/authorization/policies) |
| `defaultPolicy` | `'deny' \| 'allow'` | `'deny'` | [Default policy](/guide/core-concepts#default-policy) |
| `tenancy` | `{ resourceTenant, allowUnscopedResources? }` | none | [Multi-tenancy](/authorization/multi-tenancy) |
| `superAdmin` | `Role[] \| { roles?, when?, bypass? }` | none | [Super admin](/authorization/super-admin) |
| `platformPermissions` | `GrantRule[]` | none | [Admin hierarchy](/authorization/admin-hierarchy#platform-permissions) |
| `onDecision` | `(decision, details) => void` | none | [Decision logging](/authorization/decision-logging) |

## Permission names

A permission is one or more segments separated by `:`, such as `users:read` or `billing:invoices:refund`. Segments must not be empty and must not contain whitespace, `*`, `!` or `:`.

## Rules

| Rule | Matches |
| --- | --- |
| `'users:read'` | That permission |
| `'users:*'` | Every permission that starts with `users:`, at any depth |
| `'*'` | Every permission |
| `'!users:delete'`, `'!users:*'`, `'!*'` | The same, as an explicit deny |

Roles and the subject's direct `permissions` accept all rules. `features` and `platformPermissions` accept grant rules only. Wildcards must match at least one declared permission.

## The subject

```ts
interface Subject {
  id: string | number;
  roles?: string[]; // global roles
  permissions?: string[]; // direct grants and denies
  features?: string[];
  tenantRoles?: Record<string, string[]>; // roles per organization
  [attribute: string]: unknown; // anything your policies need
}
```

Subjects usually come from a database or token, so permission-kit never throws on them:

- unknown roles, unknown features and malformed direct grants are ignored;
- anything that could hide a deny fails closed and denies everything: a malformed `!` rule, or `roles`, `permissions` or `tenantRoles` that are present but not arrays of strings (respectively an object);
- `null` and `undefined` mean signed out.

## The kit

`createPermissions()` returns a frozen kit:

| Member | Purpose |
| --- | --- |
| `for(subject, { tenant? })` | The [access object](/guide/checking-access#the-access-object) for a user |
| `fromSnapshot(snapshot)` | The access object for an [access snapshot](/authorization/snapshots) |
| `permissions`, `roles`, `features`, `defaultPolicy` | The configuration, for building admin screens and role pickers |
| `isPermission(value)`, `isRole(value)`, `isFeature(value)` | Type guards for untrusted input |

## Validation

Invalid configurations throw a `ConfigurationError` at startup, with a message that points at the problem:

- an empty permission list, duplicate or invalid permission names;
- rules that reference unknown permissions, or wildcards that match nothing;
- unknown inherited roles, and inheritance cycles (the message shows the path, e.g. `a -> b -> a`);
- policies for unknown permissions, and policies that are not functions;
- deny rules or unknown permissions in `features` or `platformPermissions`;
- an invalid `tenancy` configuration;
- a `superAdmin` with unknown roles or keys, without roles and without `when`, a `when` that is not a function, or `bypass` flags that are not booleans.

```ts
createPermissions({
  permissions: ['users:read'],
  roles: { viewer: ['user:read'] },
});
// ConfigurationError: Unknown permission "user:read" in role "viewer".
```

TypeScript catches most of these mistakes before you run the code; see [TypeScript](/reference/typescript).
