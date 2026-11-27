/**
 * Compile-time tests. Checked by `tsc -p tests/tsconfig.json`; every `@ts-expect-error`
 * must correspond to a real type error or compilation fails.
 */
import express from 'express';
import { createPermissions, type AccessSnapshot, type Decision, type PermissionOf, type PolicyContext, type RoleOf, type SnapshotOf } from '@formriff/permission-kit';
import { authorize } from '@formriff/permission-kit/express';
import type { Dietitian, Patient } from '../fixtures.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T => true as T;

const permissions = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],
  roles: {
    admin: ['*'],
    manager: ['users:*', '!users:delete', 'reports:read', 'reports:export'],
    viewer: { inherits: [], permissions: ['users:read', 'reports:read'] },
    auditor: { inherits: ['viewer'] },
  },
  features: { pro: ['reports:export'] },
  defaultPolicy: 'deny',
});

assert<Equal<PermissionOf<typeof permissions>, 'users:read' | 'users:create' | 'users:delete' | 'reports:read' | 'reports:export' | 'settings:manage'>>();
assert<Equal<RoleOf<typeof permissions>, 'admin' | 'manager' | 'viewer' | 'auditor'>>();

const access = permissions.for({ id: 'user-123', roles: ['manager'] });
access.can('users:read');
access.canAll(['users:read', 'reports:read']);
access.hasRole('manager');
access.hasFeature('pro');
const decision = access.explain('users:delete');
assert<Equal<typeof decision, Decision<'users:delete'>>>();

// @ts-expect-error unknown permission
access.can('users:remove');
// @ts-expect-error unknown permission in a list
access.canAny(['users:read', 'reports:delete']);
// @ts-expect-error unknown role
access.hasRole('owner');
// @ts-expect-error unknown feature
access.hasFeature('enterprise');

// Subjects loaded at runtime (e.g. from a database) are accepted.
interface DbUser {
  id: number;
  email: string;
  roles: string[];
}
declare const dbUser: DbUser;
permissions.for(dbUser);

createPermissions({
  permissions: ['users:read'],
  // @ts-expect-error typo in a role rule
  roles: { viewer: ['users:raed'] },
});

createPermissions({
  permissions: ['users:read'],
  // @ts-expect-error wildcard for an unknown resource
  roles: { viewer: ['posts:*'] },
});

createPermissions({
  permissions: ['users:read'],
  // @ts-expect-error inheriting an unknown role
  roles: { viewer: { inherits: ['guest'] } },
});

createPermissions({
  permissions: ['users:read'],
  roles: {},
  // @ts-expect-error feature gating an unknown permission
  features: { pro: ['users:write'] },
});

createPermissions({
  permissions: ['users:read'],
  roles: {},
  // @ts-expect-error policy for an unknown permission
  policies: { 'users:write': () => true },
});

// The u-diet example compiles without annotations.
const unannotated = createPermissions({
  permissions: ['patients:read'],
  roles: { dietitian: ['patients:read'] },
  policies: {
    'patients:read': ({ subject, resource }) =>
      resource.dietitianId === subject.id && resource.organizationId === subject.organizationId,
  },
});
unannotated.for({ id: 'd1', roles: ['dietitian'] }).can('patients:read', { resource: { dietitianId: 'd1' } });

// Annotated policies type resources and required subject attributes.
const clinic = createPermissions({
  permissions: ['patients:read', 'reports:read'],
  roles: { dietitian: ['patients:read', 'reports:read'] },
  policies: {
    'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
      resource?.dietitianId === subject.id && resource.organizationId === subject.organizationId,
  },
});
declare const dietitian: Dietitian;
declare const patient: Patient;
const clinicAccess = clinic.for(dietitian);
clinicAccess.can('patients:read', { resource: patient });
clinicAccess.can('reports:read', { resource: 'anything' });
clinicAccess.canAll(['patients:read', 'reports:read'], { resource: patient });
// @ts-expect-error resource does not match the policy's resource type
clinicAccess.can('patients:read', { resource: { id: 'p1' } });
// @ts-expect-error a resource checked against several permissions must satisfy every policy
clinicAccess.canAll(['patients:read', 'reports:read'], { resource: 'anything' });
// @ts-expect-error same for canAny
clinicAccess.canAny(['reports:read', 'patients:read'], { resource: { id: 'p1' } });
// @ts-expect-error subject lacks organizationId required by the policy
clinic.for({ id: 'd1', roles: ['dietitian'] });

// Express adapter: permission names are checked and handlers fit Express' types.
const router = express.Router();
router.delete('/users/:id', authorize(permissions, 'users:delete'), (_req, res) => {
  res.sendStatus(204);
});
router.get('/patients/:id', authorize(clinic, 'patients:read', { subject: (req) => req.user as Dietitian, resource: () => patient }));
// @ts-expect-error unknown permission
authorize(permissions, 'users:destroy');
// @ts-expect-error resource loader returns the wrong type
authorize(clinic, 'patients:read', { resource: () => ({ id: 1 }) });

// Super admin: role names are checked, `when` sees subject attributes, `isSuperAdmin` is a boolean.
const platform = createPermissions({
  permissions: ['users:read', 'billing:manage'],
  roles: { sysadmin: [], member: ['users:read'] },
  superAdmin: { roles: ['sysadmin'], when: (subject) => subject.isSystemAdmin === true, bypass: { tenancy: false } },
});
assert<Equal<ReturnType<typeof platform.for>['isSuperAdmin'], boolean>>();
createPermissions({ permissions: ['users:read'], roles: { sysadmin: [] }, superAdmin: ['sysadmin'] });
// @ts-expect-error unknown super admin role
createPermissions({ permissions: ['users:read'], roles: { sysadmin: [] }, superAdmin: ['sysadmn'] });
// @ts-expect-error unknown super admin role in the object form
createPermissions({ permissions: ['users:read'], roles: { sysadmin: [] }, superAdmin: { roles: ['root'] } });
// @ts-expect-error bypass flags are booleans
createPermissions({ permissions: ['users:read'], roles: { sysadmin: [] }, superAdmin: { roles: ['sysadmin'], bypass: { policies: 'yes' } } });

// Snapshots: typed with the kit's names, accepted by `fromSnapshot`, `attributes` suggests subject fields.
type Snapshot = SnapshotOf<typeof permissions>;
assert<Equal<Snapshot, AccessSnapshot<PermissionOf<typeof permissions>, RoleOf<typeof permissions>, 'pro'>>>();
const snapshot: Snapshot = permissions.for({ id: 'u', roles: ['viewer'] }).toSnapshot();
assert<Equal<(typeof snapshot)['grantedPermissions'][number], PermissionOf<typeof permissions>>>();
permissions.fromSnapshot(snapshot).can('users:read');
permissions.fromSnapshot(null);
platform.for({ id: 'pa', isSystemAdmin: true }).toSnapshot({ attributes: ['isSystemAdmin'] });
// @ts-expect-error snapshot of another kit
platform.fromSnapshot(snapshot);

// Hierarchy: `outranks` takes role names; `platformPermissions` takes grants of declared permissions.
const orgs = createPermissions({
  permissions: ['organizations:create', 'members:remove'],
  roles: { owner: { inherits: ['admin'], permissions: ['*'] }, admin: ['members:remove'] },
  platformPermissions: ['organizations:*'],
  policies: { 'members:remove': ({ outranks, resource }: PolicyContext<{ id: string }, { role: string }>) => outranks(resource?.role ?? []) },
});
orgs.for({ id: 'o' }).outranks(['admin', 'owner']);
// @ts-expect-error unknown role
orgs.for({ id: 'o' }).outranks('root');
// @ts-expect-error unknown platform permission
createPermissions({ permissions: ['organizations:create'], roles: { a: [] }, platformPermissions: ['organizations:delete'] });
// @ts-expect-error platform permissions cannot be denies
createPermissions({ permissions: ['organizations:create'], roles: { a: [] }, platformPermissions: ['!organizations:create'] });
