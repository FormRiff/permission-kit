# Multi-tenancy

In a multi-tenant product, users have different roles in different organizations, and must never touch another organization's data. permission-kit handles both with per-organization roles and tenant-scoped checks.

## Configure tenancy

Tell permission-kit where a resource stores its organization:

```ts
const permissions = createPermissions({
  // ...
  tenancy: { resourceTenant: 'organizationId' }, // or (resource) => resource.org.id
});
```

## Roles per organization

Assign organization roles through `tenantRoles`, and choose the active organization when you create the access object:

```ts
const user = {
  id: 'u1',
  roles: [], // global roles, valid everywhere
  tenantRoles: { 'org-1': ['owner'], 'org-2': ['member'] },
};

const access = permissions.for(user, { tenant: 'org-1' });
access.roles; // ['owner', …inherited roles]: only org-1's roles count
```

Effective roles are the global `roles` plus `tenantRoles[activeTenant]`. Roles for other organizations are ignored.

## Tenant-scoped resources

When tenancy is configured, every resource passed to a check must belong to the active organization:

```ts
access.can('patients:read', { resource: { organizationId: 'org-1' } }); // true
access.can('patients:read', { resource: { organizationId: 'org-2' } }); // false (tenant_mismatch)
```

The tenant check runs before policies, so a policy never even sees another organization's resource.

- Resources without an organization (`null` or `undefined`) are denied, unless you set `allowUnscopedResources: true`.
- Invalid organization ids (empty strings, `NaN`, objects, booleans) are always denied.
- Ids may be strings, finite numbers or bigints and are compared as strings, so `42` equals `'42'`.
- Without an active tenant, every scoped resource is denied.
- Checks without a resource are not tenant-checked; they answer "may this user do this in the active organization?".

## Choosing the active organization

The active organization usually comes from the URL (`/orgs/:org/...`), a header or a subdomain. On the server, pass it to the adapter:

```ts
router.get(
  '/orgs/:org/patients/:id',
  authenticate,
  authorize(permissions, 'patients:read', {
    tenant: (req) => req.params.org,
    resource: (req) => db.patients.findOne({ id: req.params.id, organizationId: req.params.org }),
  }),
  handler,
);
```

On the client, pass it to the provider or plugin (`tenant` prop in React, `tenant` ref in Vue, `tenant` signal in Angular).

> [!WARNING]
> A user can put any organization id in a URL. That is fine: `tenantRoles` only contains the organizations the user really belongs to, so a foreign id simply yields no roles. Never build `tenantRoles` from the request.

## Database per tenant

A single backend can use one Permission Kit configuration across clinics while storing each clinic's patient records in its own database. The backend verifies membership and selects the database. Permission Kit evaluates the user's tenant roles and resource policy against the record loaded by the backend.

In this Express example, `authenticate` sets `req.user` from a verified session. `tenantRegistry.findMembership(userId, slug)` looks up the requested clinic and the user's active membership in trusted server-side data. It returns the canonical `organizationId` and the user's roles for that clinic. `tenantDatabases.forTenant(id)` looks up the registered database and returns a handle with its own registered `organizationId`. These helpers belong to your application. Reject unknown database mappings.

```js
import { createPermissions } from '@formriff/permission-kit';
import { authorize, getAuthorization } from '@formriff/permission-kit/express';

const permissions = createPermissions({
  permissions: ['patients:read'],
  roles: { dietitian: ['patients:read'] },
  tenancy: { resourceTenant: 'organizationId' },
  policies: {
    'patients:read': ({ subject, resource }) => resource?.dietitianId === subject.id,
  },
});

router.get(
  '/orgs/:org/patients/:id',
  authenticate,
  async (req, res, next) => {
    try {
      const membership = await tenantRegistry.findMembership(req.user.id, req.params.org);
      if (!membership) {
        res.sendStatus(403);
        return;
      }
      req.tenantMembership = membership;
      next();
    } catch (error) {
      next(error);
    }
  },
  authorize(permissions, 'patients:read', {
    subject: (req) => ({
      id: req.user.id,
      tenantRoles: { [req.tenantMembership.organizationId]: req.tenantMembership.roles },
    }),
    tenant: (req) => req.tenantMembership.organizationId,
    resource: async (req) => {
      const database = await tenantDatabases.forTenant(req.tenantMembership.organizationId);
      const patient = await database.patients.findById(req.params.id);
      if (!patient) return null;
      return { ...patient, organizationId: database.organizationId };
    },
  }),
  (_req, res) => res.json(getAuthorization(res).resource),
);
```

The Express adapter loads the resource before it evaluates the permission, so the membership middleware runs first. The example assumes the patient table has no tenant column and uses the database handle's registered tenant identity for the resource check. If your rows already carry an `organizationId`, preserve it so the check can detect a mismatch. Use the verified tenant context for list queries and writes as well. Provisioning, connection pools, and migrations for the tenant databases belong to the application.

## Platform roles

Global `roles` apply in every organization. Use them for the platform team, and combine them with [`superAdmin`](/authorization/super-admin) and [`platformPermissions`](/authorization/admin-hierarchy) to build a platform → organization admin hierarchy.
