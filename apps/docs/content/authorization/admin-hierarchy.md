# Admin hierarchy

Multi-tenant products usually need several admin levels: a platform team that creates organizations, an owner who runs one organization, and admins below the owner. This page builds that hierarchy with one configuration.

## The levels

| Level | Assigned as | Can |
| --- | --- | --- |
| Platform super admin | `roles: ['platformAdmin']` (global) | Everything in every organization, including creating organizations |
| Organization owner | `tenantRoles: { acme: ['owner'] }` | Everything inside Acme except platform permissions; manages admins |
| Organization admin | `tenantRoles: { acme: ['admin'] }` | Settings and the members ranked below admin; no billing |
| Manager, viewer | `tenantRoles: { acme: ['manager'] }` | Day-to-day work inside the organization |

The names are examples. Call them `systeembeheerder`, `eigenaar` and `beheerder` if that matches your product.

## The configuration

```ts [permissions.ts]
import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

interface Member {
  id: string;
  organizationId: string;
  role: 'owner' | 'admin' | 'manager' | 'viewer';
}

export const permissions = createPermissions({
  permissions: [
    'organizations:create', 'organizations:delete',
    'members:read', 'members:invite', 'members:remove',
    'reports:read', 'reports:export',
    'settings:manage', 'billing:manage',
  ],
  roles: {
    platformAdmin: [], // platform level
    owner: { inherits: ['admin'], permissions: ['*'] }, // organization super admin
    admin: { inherits: ['manager'], permissions: ['members:*', 'settings:manage'] },
    manager: { inherits: ['viewer'], permissions: ['members:invite', 'reports:export'] },
    viewer: ['members:read', 'reports:read'],
  },
  features: { pro: ['reports:export'] },
  superAdmin: ['platformAdmin'], // every permission, in every organization
  platformPermissions: ['organizations:*'], // organization roles never grant these, not even with '*'
  tenancy: { resourceTenant: 'organizationId' },
  policies: {
    // Manage members you outrank, and never yourself. Without a resource: show the action.
    'members:remove': ({ subject, resource, outranks }: PolicyContext<{ id: string }, Member>) =>
      resource === undefined || (resource.id !== subject.id && outranks(resource.role)),
  },
});
```

Three mechanisms make the levels work:

1. **Global vs organization roles.** `platformAdmin` is assigned in `roles` and applies everywhere. `owner`, `admin` and the rest are assigned per organization in `tenantRoles`.
2. **`superAdmin`** turns the global `platformAdmin` role into a [super admin](/authorization/super-admin).
3. **`platformPermissions`** keeps platform actions on the platform level: roles assigned through `tenantRoles` never grant them, not even `owner` with `'*'`.

## See it work

Every cell is a real `explain()` call against the configuration above (Acme is on the Pro plan, except in the last row).

<div data-demo="admin-hierarchy"></div>

## Platform permissions

```ts
platformPermissions: ['organizations:*'],
```

For these permissions, grants from organization roles are ignored and the decision is `no_grant`. Only global roles, the user's own direct `permissions` and super admins grant them. Denies from organization roles still apply.

> [!IMPORTANT]
> Assign organization roles through `tenantRoles`. A role placed in `subject.roles` is global and counts as platform level, also for `platformPermissions`.

## Ranking with `outranks`

Role inheritance is the hierarchy: `owner` inherits `admin`, which inherits `manager`. `outranks(role)` is `true` when one of the user's roles inherits the given role, so nobody outranks their own role.

```ts
owner.outranks('admin'); // true
admin.outranks('admin'); // false: equal rank
admin.outranks(['manager', 'viewer']); // true: every listed role
```

It is available in the policy context, on the access object and in the Vue and Angular helpers. Unknown roles, empty lists, anonymous and malformed users return `false`. Super admins skip policies (by default) instead of outranking everyone.

## A role picker

Show only the roles the current user may assign:

```ts
const organizationRoles = ['owner', 'admin', 'manager', 'viewer'] as const;

const assignable = organizationRoles.filter((role) => access.isSuperAdmin || access.outranks(role));
// owner: ['admin', 'manager', 'viewer'], admin: ['manager', 'viewer']
```

## On the server

Load the member being managed from your database, so its role and organization are trustworthy:

```ts
router.delete(
  '/orgs/:org/members/:id',
  authenticate,
  authorize(permissions, 'members:remove', {
    tenant: (req) => req.params.org,
    resource: (req) => db.members.findOne({ id: req.params.id, organizationId: req.params.org }),
  }),
  removeMember,
);
```

Creating an organization is a platform action, so the route needs no tenant at all:

```ts
router.post('/organizations', authenticate, authorize(permissions, 'organizations:create'), createOrganization);
```
