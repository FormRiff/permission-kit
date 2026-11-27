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

## Platform roles

Global `roles` apply in every organization. Use them for the platform team, and combine them with [`superAdmin`](/authorization/super-admin) and [`platformPermissions`](/authorization/admin-hierarchy) to build a platform → organization admin hierarchy.
