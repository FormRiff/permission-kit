import { describe, expect, it } from 'vitest';
import { ConfigurationError, createPermissions, type PolicyContext } from '@formriff/permission-kit';

interface Member {
  id: string;
  organizationId: string;
  /** The member's role in that organization (loaded from your database on the server). */
  role: string;
}

/** Changing or removing a member requires ranking above their role; nobody manages themselves. */
const manageMember = ({ subject, resource, outranks }: PolicyContext<{ id: string }, Member>) =>
  resource !== undefined && resource.id !== subject.id && outranks(resource.role);

// Platform super admin  →  organization owner ("org super admin")  →  organization admin  →  member
const kit = createPermissions({
  permissions: [
    'organizations:create',
    'organizations:delete',
    'organization:settings',
    'organization:billing',
    'members:read',
    'members:invite',
    'members:remove',
    'members:change-role',
    'reports:read',
  ],
  roles: {
    platformAdmin: [],
    owner: { inherits: ['admin'], permissions: ['*'] },
    admin: { inherits: ['member'], permissions: ['members:*'] },
    member: ['members:read', 'reports:read'],
  },
  platformPermissions: ['organizations:*'],
  superAdmin: ['platformAdmin'],
  tenancy: { resourceTenant: 'organizationId' },
  policies: {
    'members:remove': manageMember,
    'members:change-role': manageMember,
  },
});

const platformAdmin = { id: 'pa', roles: ['platformAdmin'] };
const owner = { id: 'o1', tenantRoles: { acme: ['owner'] } };
const admin = { id: 'a1', tenantRoles: { acme: ['admin'] } };
const otherAdmin: Member = { id: 'a2', organizationId: 'acme', role: 'admin' };
const acmeOwner: Member = { id: 'o1', organizationId: 'acme', role: 'owner' };
const acmeMember: Member = { id: 'm1', organizationId: 'acme', role: 'member' };
const globexMember: Member = { id: 'm2', organizationId: 'globex', role: 'member' };

describe('platform → organization admin hierarchy', () => {
  it('separates platform administration from organization administration', () => {
    const platform = kit.for(platformAdmin, { tenant: 'acme' });
    const acmeOwnerAccess = kit.for(owner, { tenant: 'acme' });
    const acmeAdmin = kit.for(admin, { tenant: 'acme' });

    // Only the platform level creates organizations, even though the owner holds "*".
    expect(platform.can('organizations:create')).toBe(true);
    expect(acmeOwnerAccess.explain('organizations:create')).toMatchObject({ allowed: false, reason: 'no_grant' });
    expect(acmeOwnerAccess.explain('organizations:create').message).toMatch(/platform permission/);
    expect(acmeOwnerAccess.grantedPermissions).not.toContain('organizations:delete');

    // The owner runs the organization; the admin does not manage settings or billing.
    expect(acmeOwnerAccess.canAll(['organization:settings', 'organization:billing'])).toBe(true);
    expect(acmeAdmin.canAny(['organization:settings', 'organization:billing'])).toBe(false);

    // Owners manage admins; admins manage members but not other admins or the owner.
    expect(acmeOwnerAccess.can('members:remove', { resource: otherAdmin })).toBe(true);
    expect(acmeOwnerAccess.can('members:remove', { resource: acmeOwner })).toBe(false);
    expect(acmeAdmin.can('members:remove', { resource: acmeMember })).toBe(true);
    expect(acmeAdmin.explain('members:change-role', { resource: otherAdmin }).reason).toBe('policy_denied');
    expect(acmeAdmin.can('members:remove', { resource: acmeOwner })).toBe(false);

    // Organization roles stay inside their organization; the platform level reaches every one.
    expect(acmeOwnerAccess.explain('members:read', { resource: globexMember }).reason).toBe('tenant_mismatch');
    expect(kit.for(owner, { tenant: 'globex' }).grantedPermissions).toEqual([]);
    expect(platform.can('members:remove', { resource: globexMember })).toBe(true);
  });

  it('lets global roles and direct permissions grant platform permissions, and keeps tenant denies', () => {
    const globalOwner = kit.for({ id: 'g', roles: ['owner'] });
    expect(globalOwner.can('organizations:create')).toBe(true);

    const support = kit.for({ id: 's', permissions: ['organizations:create'], tenantRoles: { acme: ['owner'] } }, { tenant: 'acme' });
    expect(support.explain('organizations:create').rule?.source).toEqual({ type: 'subject' });
    expect(support.can('organizations:delete')).toBe(false);

    const restricted = createPermissions({
      permissions: ['organizations:create', 'reports:read'],
      roles: { creator: ['organizations:create'], blocked: ['!organizations:*', 'reports:read'] },
      platformPermissions: ['organizations:create'],
    });
    const access = restricted.for({ id: 'x', roles: ['creator'], tenantRoles: { acme: ['blocked'] } }, { tenant: 'acme' });
    expect(access.explain('organizations:create').reason).toBe('explicit_deny');
  });

  it('derives rank from role inheritance', () => {
    const acmeOwnerAccess = kit.for(owner, { tenant: 'acme' });
    const acmeAdmin = kit.for(admin, { tenant: 'acme' });

    expect(acmeOwnerAccess.outranks('admin')).toBe(true);
    expect(acmeOwnerAccess.outranks(['admin', 'member'])).toBe(true);
    expect(acmeOwnerAccess.outranks('owner')).toBe(false);
    expect(acmeAdmin.outranks('member')).toBe(true);
    expect(acmeAdmin.outranks(['member', 'admin'])).toBe(false);
    expect(acmeAdmin.outranks([])).toBe(false);
    expect(acmeAdmin.outranks('ghost' as never)).toBe(false);
    // Outside the organization the tenant roles do not count.
    expect(kit.for(admin, { tenant: 'globex' }).outranks('member')).toBe(false);
    // Purely role-based: the platform admin skips policies instead.
    expect(kit.for(platformAdmin).outranks('member')).toBe(false);
    expect(kit.for({ id: 'bad', roles: 'owner' as never, tenantRoles: { acme: ['owner'] } }, { tenant: 'acme' }).outranks('member')).toBe(false);
    expect(kit.for(null).outranks('member')).toBe(false);
  });

  it('gives policies the effective roles', () => {
    let seen: readonly string[] = [];
    const spy = createPermissions({
      permissions: ['docs:read'],
      roles: { editor: { inherits: ['reader'] }, reader: ['docs:read'] },
      policies: {
        'docs:read': ({ roles }) => {
          seen = roles;
          return true;
        },
      },
    });
    spy.for({ id: 'e', tenantRoles: { acme: ['editor'] } }, { tenant: 'acme' }).can('docs:read');
    expect(seen).toEqual(['editor', 'reader']);
  });

  it('keeps the hierarchy on the client through snapshots', () => {
    const snapshot = JSON.parse(JSON.stringify(kit.for(admin, { tenant: 'acme' }).toSnapshot()));
    const client = kit.fromSnapshot(snapshot);
    expect(client.can('organizations:create')).toBe(false);
    expect(client.can('members:remove', { resource: acmeMember })).toBe(true);
    expect(client.can('members:remove', { resource: otherAdmin })).toBe(false);
  });

  it('validates platformPermissions', () => {
    const base = { permissions: ['organizations:create'], roles: { a: [] } } as const;
    expect(() => createPermissions({ ...base, platformPermissions: 'organizations:create' as never })).toThrow(ConfigurationError);
    expect(() => createPermissions({ ...base, platformPermissions: ['!organizations:create' as never] })).toThrow(/deny rules/);
    expect(() => createPermissions({ ...base, platformPermissions: ['organizations:delete' as never] })).toThrow(/Unknown permission/);
    expect(() => createPermissions({ ...base, platformPermissions: ['billing:*' as never] })).toThrow(/does not match/);
  });
});
