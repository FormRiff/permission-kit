import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

/** Roles a user can hold inside an organization (assigned per organization through `tenantRoles`). */
export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'viewer';

/** A member of an organization, used as the resource of member checks. */
export interface Member {
  id: string;
  name: string;
  organizationId: string;
  /** The member's role in that organization (loaded from your database on the server). */
  role: OrganizationRole;
}

/** Members are managed by someone who outranks their role, and never by themselves. */
const manageMember = ({ subject, resource, outranks }: PolicyContext<{ id: string }, Member>) =>
  resource !== undefined && resource.id !== subject.id && outranks(resource.role);

export const permissions = createPermissions({
  permissions: [
    'organizations:read',
    'organizations:create',
    'organizations:delete',
    'members:read',
    'members:invite',
    'members:remove',
    'members:change-role',
    'reports:read',
    'reports:export',
    'settings:manage',
    'billing:manage',
  ],
  roles: {
    // Platform level, assigned globally: runs the platform and creates organizations (see `superAdmin`).
    platformAdmin: [],
    // Organization level, assigned per organization. Inheritance is the hierarchy: owner > admin > manager > viewer.
    owner: { inherits: ['admin'], permissions: ['*'] },
    admin: { inherits: ['manager'], permissions: ['members:*', 'settings:manage'] },
    manager: { inherits: ['viewer'], permissions: ['members:invite', 'reports:export'] },
    viewer: ['members:read', 'reports:read'],
  },
  // Organization roles never grant these, not even the owner's '*'.
  platformPermissions: ['organizations:*'],
  // Exporting reports requires the "pro" plan.
  features: { pro: ['reports:export'] },
  policies: {
    'members:remove': manageMember,
    'members:change-role': manageMember,
  },
  // Every member belongs to an organization; checks are limited to the active one.
  tenancy: { resourceTenant: 'organizationId' },
  // Platform super admins skip policies, features and tenancy (explicit denies would still apply).
  superAdmin: ['platformAdmin'],
  defaultPolicy: 'deny',
});

declare module '@formriff/permission-kit' {
  interface Register {
    permissions: typeof permissions;
  }
}
