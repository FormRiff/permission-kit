# Core concepts

Four building blocks describe every access rule: permissions, roles, rules and subjects. This page explains each one and lets you experiment with them.

## Permissions

A permission is a name for one action, declared once in `permissions`. The convention is `resource:action`, but any `:`-separated name works, including deeper ones such as `reports:finance:export`.

```ts
permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],
```

- Segments must be non-empty and may not contain whitespace, `*`, `!` or `:`.
- Every permission used anywhere else (roles, features, policies, checks) must be declared here. Checking an undeclared permission is denied with the reason `unknown_permission`.

## Roles

A role is a named list of rules. A user can hold several roles; their rules are combined.

```ts
roles: {
  admin: ['*'],
  manager: ['users:read', 'users:create', 'reports:read', 'reports:export'],
  viewer: ['users:read', 'reports:read'],
},
```

Role names are yours: `dietitian`, `teamLead`, `systeembeheerder`. Roles in a user record that your configuration does not know are ignored, so stale data in your database can never grant anything.

## Rules

| Rule | Meaning |
| --- | --- |
| `'users:read'` | Grants one permission |
| `'users:*'` | Grants every permission that starts with `users:`, at any depth |
| `'*'` | Grants every declared permission |
| `'!users:delete'` | Explicitly denies one permission |
| `'!users:*'`, `'!*'` | Explicitly denies a group, or everything |

> [!IMPORTANT]
> **Denies always win.** An explicit deny from any of the user's roles, inherited roles or direct permissions beats every grant, including `'*'` and super admin status.

A wildcard must match at least one declared permission, so a typo such as `'user:*'` is caught at startup.

## Role inheritance

A role can inherit other roles. It receives all their rules, including their denies:

```ts
roles: {
  viewer: ['users:read', 'reports:read'],
  manager: { inherits: ['viewer'], permissions: ['users:create', 'reports:export'] },
  admin: { inherits: ['manager'], permissions: ['users:delete', 'settings:manage'] },
},
```

`hasRole('viewer')` is `true` for a manager. Inheritance also defines rank: an admin *outranks* a manager, which is what [admin hierarchies](/authorization/admin-hierarchy) build on. Cycles and unknown parent roles throw a `ConfigurationError`.

## Subjects

The subject is the user (or API client) you are checking. It is a plain object, usually built from your session or token:

```ts
permissions.for({
  id: 'user-123',
  roles: ['manager'], // global roles
  permissions: ['reports:export', '!users:delete'], // direct grants and denies (optional)
  features: ['pro'], // entitlements, e.g. from the subscription (optional)
  tenantRoles: { acme: ['owner'] }, // roles per organization (optional)
  organizationId: 'acme', // any extra attributes your policies need
});
```

- Pass `null` or `undefined` for a signed-out visitor: no roles, no grants.
- Unknown roles and features are ignored, never trusted.
- Anything that could hide a deny fails closed and denies everything: a malformed direct deny such as `'!users:read '`, or `roles`, `permissions` or the active organization's `tenantRoles` not being an array of strings.

## Try it

Change the rules of each role below. The table is computed by the real engine: each cell is `permissions.for({ roles: [role] }).can(permission)`. The highlighted row is a user holding every checked role at once.

<div data-demo="rule-tester"></div>

## Configuration validation

`createPermissions()` validates the configuration once and throws a `ConfigurationError` with a precise message for:

- empty, duplicate or invalid permission names;
- rules that reference undeclared permissions, or wildcards that match nothing;
- unknown inherited roles and inheritance cycles (the message shows the cycle);
- policies for unknown permissions, or policies that are not functions;
- invalid feature rules (features can only grant), invalid tenancy settings;
- `superAdmin` and `platformPermissions` mistakes.

The resulting kit is frozen. Role lookups use `Map` and `Object.hasOwn`, so names such as `__proto__` or `constructor` can never resolve to inherited object properties.

## Default policy

`defaultPolicy` decides what happens when no rule matches a declared permission:

- `'deny'` (the default): denied with the reason `no_grant`. Recommended for nearly every application.
- `'allow'`: allowed with the reason `default_allow`, unless an explicit deny, a feature gate, the tenant scope or a policy says otherwise.

> [!WARNING]
> With `defaultPolicy: 'allow'`, every newly declared permission is granted to everyone until you deny it. Use it only for applications that are open by default and restrict a few actions with `!` rules.
