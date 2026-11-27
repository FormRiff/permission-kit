import { describe, expect, it } from 'vitest';
import { createPermissions, PermissionKitError, type SnapshotOf } from '@formriff/permission-kit';

interface Patient {
  id: string;
  dietitianId: string;
  organizationId: string;
}

// The same configuration is shared by the server and the client.
const kit = createPermissions({
  permissions: ['patients:read', 'patients:update', 'reports:export', 'billing:manage'],
  roles: {
    sysadmin: [],
    owner: { inherits: ['dietitian'], permissions: ['billing:manage'] },
    dietitian: ['patients:read', 'patients:update', 'reports:export'],
  },
  features: { pro: ['reports:export'] },
  policies: {
    'patients:update': ({ subject, resource }: { subject: { id: string }; resource?: Patient }) =>
      resource?.dietitianId === subject.id,
  },
  tenancy: { resourceTenant: 'organizationId' },
  superAdmin: {
    roles: ['sysadmin'],
    when: (subject) => subject['isPlatformAdmin'] === true,
  },
});

/** What the client receives: the snapshot after an HTTP round trip. */
type Snapshot = SnapshotOf<typeof kit>;
const overTheWire = (snapshot: Snapshot): Snapshot => JSON.parse(JSON.stringify(snapshot));

const serverUser = {
  id: 'd1',
  email: 'dietitian@example.com',
  passwordHash: 'secret',
  roles: ['dietitian', 'ghost-role'],
  permissions: ['!billing:manage'],
  features: ['pro', 'unknown-feature'],
  tenantRoles: { 'org-1': ['owner'], 'org-2': ['dietitian'] },
  department: 'nutrition',
};

describe('access snapshots (backend → frontend)', () => {
  it('reproduces the server access on the client without leaking other subject data', () => {
    const server = kit.for(serverUser, { tenant: 'org-1' });
    const snapshot = server.toSnapshot();

    expect(snapshot).toEqual({
      version: 1,
      subject: {
        id: 'd1',
        roles: ['dietitian'],
        permissions: ['!billing:manage'],
        features: ['pro'],
        tenantRoles: { 'org-1': ['owner'] },
      },
      tenant: 'org-1',
      roles: server.roles,
      grantedPermissions: ['patients:read', 'patients:update', 'reports:export'],
      isSuperAdmin: false,
    });
    const json = JSON.stringify(snapshot);
    for (const leaked of ['secret', 'example.com', 'org-2', 'ghost-role', 'unknown-feature', 'nutrition']) {
      expect(json).not.toContain(leaked);
    }

    const client = kit.fromSnapshot(overTheWire(snapshot));
    expect(client.subject?.id).toBe('d1');
    expect(client.tenant).toBe('org-1');
    expect(client.roles).toEqual(server.roles);
    expect(client.grantedPermissions).toEqual(server.grantedPermissions);
    expect(client.hasRole('owner')).toBe(true);
    expect(client.explain('billing:manage').reason).toBe('explicit_deny');
    // Policies and tenancy run on the client with the shared configuration.
    const own: Patient = { id: 'p1', dietitianId: 'd1', organizationId: 'org-1' };
    expect(client.can('patients:update', { resource: own })).toBe(true);
    expect(client.can('patients:update', { resource: { ...own, dietitianId: 'd2' } })).toBe(false);
    expect(client.explain('patients:read', { resource: { ...own, organizationId: 'org-2' } }).reason).toBe('tenant_mismatch');
  });

  it('includes only the attributes you list, and validates them', () => {
    const access = kit.for(serverUser, { tenant: 'org-1' });
    expect(access.toSnapshot({ attributes: ['department', 'missing'] }).subject?.attributes).toEqual({ department: 'nutrition' });
    expect(kit.fromSnapshot(access.toSnapshot({ attributes: ['department'] })).subject).toMatchObject({ department: 'nutrition' });

    for (const reserved of ['roles', 'id', '__proto__', 'constructor']) {
      expect(() => access.toSnapshot({ attributes: [reserved] })).toThrow(PermissionKitError);
    }
    const odd = kit.for({ ...serverUser, joined: new Date(0), score: Number.NaN, nested: { ok: [1, 'a', null] } });
    expect(() => odd.toSnapshot({ attributes: ['joined'] })).toThrow(/not JSON-serializable/);
    expect(() => odd.toSnapshot({ attributes: ['score'] })).toThrow(/not JSON-serializable/);
    expect(odd.toSnapshot({ attributes: ['nested'] }).subject?.attributes).toEqual({ nested: { ok: [1, 'a', null] } });
  });

  it('keeps super admins consistent and requires the attributes `superAdmin.when` reads', () => {
    const sysadmin = kit.for({ id: 'root', roles: ['sysadmin'] });
    const client = kit.fromSnapshot(overTheWire(sysadmin.toSnapshot()));
    expect(client.isSuperAdmin).toBe(true);
    expect(client.explain('billing:manage').reason).toBe('super_admin');

    const platformAdmin = kit.for({ id: 'pa', isPlatformAdmin: true });
    expect(platformAdmin.isSuperAdmin).toBe(true);
    expect(() => platformAdmin.toSnapshot()).toThrow(/would not reproduce this access/);
    const snapshot = platformAdmin.toSnapshot({ attributes: ['isPlatformAdmin'] });
    expect(kit.fromSnapshot(overTheWire(snapshot)).isSuperAdmin).toBe(true);

    // A super admin role held only for a tenant stays a tenant role on the client too.
    const tenantSysadmin = kit.for({ id: 't', tenantRoles: { 'org-1': ['sysadmin'] } }, { tenant: 'org-1' });
    expect(kit.fromSnapshot(overTheWire(tenantSysadmin.toSnapshot())).isSuperAdmin).toBe(false);
  });

  it('handles anonymous and malformed subjects fail-closed', () => {
    const anonymous = kit.for(null).toSnapshot();
    expect(anonymous).toMatchObject({ subject: null, tenant: null, grantedPermissions: [], isSuperAdmin: false });
    expect(kit.fromSnapshot(anonymous).subject).toBeNull();
    expect(kit.fromSnapshot(null).subject).toBeNull();
    expect(kit.fromSnapshot(undefined).subject).toBeNull();

    // `roles` is not a list: the server denies everything, and so does the client.
    const malformed = kit.for({ id: 'm', roles: 'sysadmin' as never, isPlatformAdmin: false });
    const snapshot = malformed.toSnapshot();
    expect(snapshot.subject).toEqual({ id: 'm', roles: [], permissions: ['!*'], features: [] });
    const client = kit.fromSnapshot(overTheWire(snapshot));
    expect(client.grantedPermissions).toEqual([]);
    expect(client.isSuperAdmin).toBe(false);

    expect(() => kit.for({ id: Number.NaN } as never).toSnapshot()).toThrow(/subject.id/);
  });

  it('rejects invalid snapshots with a clear error', () => {
    const valid = kit.for(serverUser, { tenant: 'org-1' }).toSnapshot();
    const invalid: unknown[] = [
      'snapshot',
      [],
      { ...valid, version: 2 },
      { ...valid, version: undefined },
      { ...valid, tenant: 42 },
      { ...valid, subject: 'd1' },
      { ...valid, subject: { ...valid.subject, id: undefined } },
      { ...valid, subject: { ...valid.subject, attributes: [] } },
    ];
    for (const value of invalid) {
      expect(() => kit.fromSnapshot(value as Snapshot)).toThrow(PermissionKitError);
    }
    expect(() => kit.fromSnapshot({ ...valid, version: 2 } as never)).toThrow(/Unsupported access snapshot version 2/);

    // Malformed lists inside the subject deny everything instead of throwing.
    const tampered = kit.fromSnapshot({ ...valid, subject: { ...valid.subject!, roles: 'owner' as never } });
    expect(tampered.grantedPermissions).toEqual([]);
  });

  it('never lets attributes shadow authorization fields or prototypes', () => {
    const json =
      '{"version":1,"tenant":"__proto__","roles":[],"grantedPermissions":[],"isSuperAdmin":false,' +
      '"subject":{"id":"x","roles":[],"permissions":[],"features":[],"tenantRoles":{"__proto__":["owner"]},' +
      '"attributes":{"roles":["sysadmin"],"isPlatformAdmin":true,"__proto__":{"polluted":true}}}}';
    const access = kit.fromSnapshot(JSON.parse(json));
    expect(access.hasRole('owner')).toBe(true);
    expect(access.hasRole('sysadmin')).toBe(false);
    expect(access.isSuperAdmin).toBe(true); // `when` reads the listed attribute
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect((access.subject as unknown as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});
