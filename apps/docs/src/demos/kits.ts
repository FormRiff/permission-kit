import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

/** The example from the README: three global roles. */
export const basicPermissions = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],
  roles: {
    admin: ['*'],
    manager: ['users:read', 'users:create', 'reports:read', 'reports:export'],
    viewer: ['users:read', 'reports:read'],
  },
  defaultPolicy: 'deny',
});

export const basicRoles = ['admin', 'manager', 'viewer'] as const;
export type BasicRole = (typeof basicRoles)[number];

export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'viewer';

export interface Member {
  readonly id: string;
  readonly name: string;
  readonly organizationId: string;
  readonly role: OrganizationRole;
}

/** Manage members you outrank, and never yourself. Without a resource: show the action at all. */
const manageMember = ({ subject, resource, outranks }: PolicyContext<{ id: string }, Member>) =>
  resource === undefined || (resource.id !== subject.id && outranks(resource.role));

/** Feature entitlements (exported so the decision explorer can show which permissions are gated). */
export const orgFeatures = { pro: ['reports:export'] } as const;

export const orgPolicies = { 'members:remove': manageMember };

/** A multi-tenant SaaS: platform super admin → organization owner → admin → manager → viewer. */
export const orgPermissions = createPermissions({
  permissions: [
    'organizations:create',
    'organizations:delete',
    'members:read',
    'members:invite',
    'members:remove',
    'reports:read',
    'reports:export',
    'settings:manage',
    'billing:manage',
  ],
  roles: {
    platformAdmin: [],
    owner: { inherits: ['admin'], permissions: ['*'] },
    admin: { inherits: ['manager'], permissions: ['members:*', 'settings:manage'] },
    manager: { inherits: ['viewer'], permissions: ['members:invite', 'reports:export'] },
    viewer: ['members:read', 'reports:read'],
  },
  features: orgFeatures,
  superAdmin: ['platformAdmin'],
  platformPermissions: ['organizations:*'],
  tenancy: { resourceTenant: 'organizationId' },
  policies: orgPolicies,
});

export type OrgPermission = (typeof orgPermissions.permissions)[number];

export const orgPermissionList: readonly OrgPermission[] = orgPermissions.permissions;

export interface Persona {
  readonly key: string;
  readonly name: string;
  readonly label: string;
  /** `null` = signed out. */
  readonly subject: { id: string; roles?: string[]; tenantRoles?: Record<string, string[]> } | null;
}

export const personas: readonly Persona[] = [
  { key: 'nina', name: 'Nina', label: 'Platform super admin', subject: { id: 'nina', roles: ['platformAdmin'] } },
  { key: 'emma', name: 'Emma', label: 'Org owner', subject: { id: 'emma', tenantRoles: { acme: ['owner'], globex: ['viewer'] } } },
  { key: 'alex', name: 'Alex', label: 'Org admin', subject: { id: 'alex', tenantRoles: { acme: ['admin'] } } },
  { key: 'sarah', name: 'Sarah', label: 'Manager', subject: { id: 'sarah', tenantRoles: { acme: ['manager'] } } },
  { key: 'daniel', name: 'Daniel', label: 'Viewer', subject: { id: 'daniel', tenantRoles: { acme: ['viewer'] } } },
  { key: 'anonymous', name: 'Signed out', label: 'Anonymous', subject: null },
];

export const members: readonly Member[] = [
  { id: 'emma', name: 'Emma', organizationId: 'acme', role: 'owner' },
  { id: 'alex', name: 'Alex', organizationId: 'acme', role: 'admin' },
  { id: 'ruben', name: 'Ruben', organizationId: 'acme', role: 'admin' },
  { id: 'sarah', name: 'Sarah', organizationId: 'acme', role: 'manager' },
  { id: 'daniel', name: 'Daniel', organizationId: 'acme', role: 'viewer' },
  { id: 'lisa', name: 'Lisa', organizationId: 'globex', role: 'admin' },
];

export function member(id: string): Member {
  const found = members.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Unknown member ${id}`);
  return found;
}

/** The subject for a persona in an organization with the given plan (features come from the plan). */
export function subjectFor(persona: Persona, pro: boolean) {
  return persona.subject ? { ...persona.subject, features: pro ? ['pro'] : [] } : null;
}
