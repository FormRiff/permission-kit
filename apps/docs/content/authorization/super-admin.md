# Super admin

A super admin, system administrator or *systeembeheerder*, can do everything, in every organization. It is a separate, opt-in concept, because a role with `'*'` is not quite the same thing.

## `'*'` versus super admin

A role such as `admin: ['*']` grants every permission, but the other checks still apply to it: resource policies, feature gates and the tenant scope. An admin with `'*'` still cannot read a patient that belongs to another organization.

A **super admin** skips those checks too:

| Check | Role with `'*'` | Super admin |
| --- | --- | --- |
| Undeclared permission | Denied | Denied |
| Explicit deny (`!rule`) | Denied | **Denied** |
| Role grant | Granted by `'*'` | Granted |
| Feature entitlement | Required | Skipped by default |
| Tenant scope | Required | Skipped by default |
| Resource policy | Required | Skipped by default |
| Decision reason | `granted` | `super_admin` |

## Configure a super admin role

Name the role anything you like, and list it in `superAdmin`:

```ts
const permissions = createPermissions({
  permissions: ['patients:read', 'reports:export', 'billing:manage'],
  roles: {
    sysadmin: [], // needs no rules: superAdmin grants everything
    dietitian: ['patients:read'],
  },
  superAdmin: ['sysadmin'],
});

const access = permissions.for({ id: 'u1', roles: ['sysadmin'] }, { tenant: 'org-1' });

access.isSuperAdmin; // true
access.can('patients:read', { resource: otherOrgPatient }); // true: no policy, feature or tenant check
access.explain('reports:export').reason; // 'super_admin'
```

## Fine-tune it

The object form accepts a flag from your identity provider and lets you keep some checks:

```ts
superAdmin: {
  roles: ['sysadmin'], // and/or:
  when: (subject) => subject.isSystemAdmin === true, // e.g. a claim from your identity provider
  bypass: { policies: true, features: true, tenancy: false }, // each defaults to true
},
```

- `when` must return a literal `true`. Errors, other values and promises mean "not a super admin".
- `bypass.tenancy: false` keeps super admins inside the active organization; `bypass.features: false` makes them respect the plan.

## Restrict a super admin

Explicit denies still win, so you can carve out exceptions:

```ts
roles: {
  sysadmin: ['!billing:*'], // everything except billing
},
superAdmin: ['sysadmin'],
```

Undeclared permissions and malformed subjects are denied as well, so super admin status never turns bad data into access.

## Only global roles count

Only **global** role assignments (`subject.roles`, including inherited roles) make someone a super admin. The same role assigned through `tenantRoles` only grants its own rules, so an organization admin can never escape their organization.

```ts
permissions.for({ id: 'u2', tenantRoles: { acme: ['sysadmin'] } }, { tenant: 'acme' }).isSuperAdmin; // false
```

Need an "organization super admin" below the platform level? That is an organization owner; see [Admin hierarchy](/authorization/admin-hierarchy).

## In the UI

`access.isSuperAdmin` is available everywhere: React `usePermissions()`, the store and the server's authorization result. The Vue and Angular helpers expose it as `isSuperAdmin()`. Use it for a badge or a "support mode" banner:

```tsx
const { isSuperAdmin } = usePermissions();
return isSuperAdmin ? <Badge tone="warning">System administrator</Badge> : null;
```

## Security checklist

> [!CAUTION]
> A super admin is the most powerful grant in your application.

- Assign the role or flag only from your trusted backend, never from the client.
- Keep the group small, and restrict it with explicit denies where possible.
- Log every decision with the reason `super_admin` through [`onDecision`](/authorization/decision-logging).
