import { describe, expect, it, vi } from 'vitest';
import { ConfigurationError, createPermissions, ForbiddenError, type Decision, type PolicyContext, type SuperAdminConfig } from '@formriff/permission-kit';
import type { Dietitian, Patient } from '../fixtures.js';

const patient: Patient = { id: 'p1', dietitianId: 'd1', organizationId: 'org-1' };

function createClinic(onDecision?: (decision: Decision) => void) {
  return createPermissions({
    permissions: ['patients:read', 'patients:update', 'reports:export', 'audit:read'],
    roles: {
      dietitian: ['patients:read', 'patients:update'],
      admin: ['*'],
    },
    features: {
      pro: ['reports:export'],
      enterprise: ['reports:*', 'audit:read'],
    },
    policies: {
      'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
        resource === undefined ||
        (resource.dietitianId === subject.id && resource.organizationId === subject.organizationId),
      'patients:update': async ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
        resource?.dietitianId === subject.id,
    },
    ...(onDecision && { onDecision }),
  });
}

const dietitian: Dietitian = { id: 'd1', organizationId: 'org-1', roles: ['dietitian'] };

describe('policies (ABAC / ownership)', () => {
  const clinic = createClinic();

  it('allows the assigned dietitian and denies others', () => {
    expect(clinic.for(dietitian).can('patients:read', { resource: patient })).toBe(true);
    const other = clinic.for({ ...dietitian, id: 'd2' });
    expect(other.explain('patients:read', { resource: patient })).toMatchObject({ allowed: false, reason: 'policy_denied' });
  });

  it('passes undefined to the policy when no resource is given', () => {
    expect(clinic.for(dietitian).can('patients:read')).toBe(true);
  });

  it('does not run policies when no grant matched', () => {
    const policy = vi.fn(() => true);
    const kit = createPermissions({ permissions: ['a:read'], roles: { r: ['a:read'] }, policies: { 'a:read': policy } });
    expect(kit.for({ id: 1 }).can('a:read')).toBe(false);
    expect(policy).not.toHaveBeenCalled();
  });

  it('only treats a literal true as allow', () => {
    const kit = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      policies: { 'a:read': () => 'yes' as unknown as boolean },
    });
    expect(kit.for({ id: 1, roles: ['r'] }).explain('a:read').reason).toBe('policy_denied');
  });

  it('fails closed when a policy throws', () => {
    const error = new Error('boom');
    const kit = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      policies: {
        'a:read': () => {
          throw error;
        },
      },
    });
    expect(kit.for({ id: 1, roles: ['r'] }).explain('a:read')).toMatchObject({ allowed: false, reason: 'policy_error', error });
  });

  it('passes environment context to policies', () => {
    const kit = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      policies: { 'a:read': ({ context }) => context.mfa === true },
    });
    const access = kit.for({ id: 1, roles: ['r'] });
    expect(access.can('a:read')).toBe(false);
    expect(access.can('a:read', { context: { mfa: true } })).toBe(true);
  });

  it('denies async policies in synchronous checks without unhandled rejections', async () => {
    const kit = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      policies: { 'a:read': async () => Promise.reject(new Error('db down')) },
    });
    expect(kit.for({ id: 1, roles: ['r'] }).explain('a:read').reason).toBe('async_policy');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('evaluates async policies with check()', async () => {
    const access = clinic.for(dietitian);
    expect(access.explain('patients:update', { resource: patient }).reason).toBe('async_policy');
    await expect(access.check('patients:update', { resource: patient })).resolves.toMatchObject({ allowed: true });
    await expect(access.check('patients:update', { resource: { ...patient, dietitianId: 'x' } })).resolves.toMatchObject({
      allowed: false,
      reason: 'policy_denied',
    });
  });

  it('turns async policy rejections into policy_error', async () => {
    const kit = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      policies: { 'a:read': async () => Promise.reject(new Error('db down')) },
    });
    await expect(kit.for({ id: 1, roles: ['r'] }).check('a:read')).resolves.toMatchObject({ reason: 'policy_error' });
  });

  it('enforce() throws a 403 ForbiddenError', async () => {
    const access = clinic.for({ ...dietitian, id: 'd2' });
    const error = await access.enforce('patients:read', { resource: patient }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({ status: 403, statusCode: 403, message: 'Access denied for permission "patients:read"' });
    expect((error as ForbiddenError).decision.reason).toBe('policy_denied');
    await expect(clinic.for(dietitian).enforce('patients:read', { resource: patient })).resolves.toMatchObject({ allowed: true });
  });

  it('does not run policies for anonymous subjects', () => {
    const policy = vi.fn(() => true);
    const kit = createPermissions({ permissions: ['a:read'], roles: {}, defaultPolicy: 'allow', policies: { 'a:read': policy } });
    expect(kit.for(null).explain('a:read').reason).toBe('no_subject');
    expect(policy).not.toHaveBeenCalled();
  });
});

describe('feature entitlements', () => {
  const clinic = createClinic();
  const admin = { id: 'a', organizationId: 'org-1', roles: ['admin'] };

  it('requires one of the gating features', () => {
    expect(clinic.for(admin).explain('reports:export')).toMatchObject({
      allowed: false,
      reason: 'missing_feature',
      message: 'Denied "reports:export": requires feature "pro" or "enterprise".',
    });
    expect(clinic.for({ ...admin, features: ['pro'] }).can('reports:export')).toBe(true);
    expect(clinic.for({ ...admin, features: ['enterprise'] }).canAll(['reports:export', 'audit:read'])).toBe(true);
    expect(clinic.for({ ...admin, features: ['pro'] }).can('audit:read')).toBe(false);
  });

  it('leaves ungated permissions alone and reports features', () => {
    const access = clinic.for({ ...admin, features: ['pro', 'unknown'] });
    expect(access.can('patients:read')).toBe(true);
    expect(access.features).toEqual(['pro']);
    expect(access.hasFeature('pro')).toBe(true);
    expect(access.hasFeature('enterprise')).toBe(false);
  });
});

describe('multi-tenancy', () => {
  const kit = createPermissions({
    permissions: ['patients:read', 'patients:delete'],
    roles: { member: ['patients:read'], owner: { inherits: ['member'], permissions: ['patients:delete'] } },
    tenancy: { resourceTenant: 'organizationId' },
  });
  const subject = { id: 'u1', tenantRoles: { 'org-1': ['owner'], 'org-2': ['member'] } };

  it('applies tenant roles only for the active tenant', () => {
    expect(kit.for(subject).roles).toEqual([]);
    expect(kit.for(subject, { tenant: 'org-1' }).can('patients:delete')).toBe(true);
    expect(kit.for(subject, { tenant: 'org-2' }).can('patients:delete')).toBe(false);
    expect(kit.for(subject, { tenant: 'org-3' }).can('patients:read')).toBe(false);
  });

  it('denies resources owned by another tenant', () => {
    const access = kit.for(subject, { tenant: 'org-2' });
    expect(access.can('patients:read', { resource: { organizationId: 'org-2' } })).toBe(true);
    expect(access.explain('patients:read', { resource: { organizationId: 'org-1' } })).toMatchObject({
      allowed: false,
      reason: 'tenant_mismatch',
      tenant: 'org-2',
    });
  });

  it('denies tenant resources when no tenant is active, even for global roles', () => {
    const access = kit.for({ id: 'u', roles: ['owner'] });
    expect(access.can('patients:read')).toBe(true);
    expect(access.can('patients:read', { resource: { organizationId: 'org-1' } })).toBe(false);
  });

  it('denies unscoped resources unless explicitly allowed', () => {
    expect(kit.for(subject, { tenant: 'org-1' }).explain('patients:read', { resource: {} }).message).toMatch(/no tenant/);
    const lenient = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      tenancy: { resourceTenant: (resource: { org?: { id: number } }) => resource.org?.id, allowUnscopedResources: true },
    });
    const access = lenient.for({ id: 1, roles: ['r'] }, { tenant: 7 });
    expect(access.tenant).toBe('7');
    expect(access.can('a:read', { resource: {} })).toBe(true);
    expect(access.can('a:read', { resource: { org: { id: 7 } } })).toBe(true);
    expect(access.can('a:read', { resource: { org: { id: 8 } } })).toBe(false);
  });

  it('ignores prototype keys in tenant role maps', () => {
    expect(kit.for(subject, { tenant: 'constructor' }).roles).toEqual([]);
  });

  it('never treats invalid tenant ids as unscoped or equal', () => {
    const lenient = createPermissions({
      permissions: ['a:read'],
      roles: { r: ['a:read'] },
      tenancy: { resourceTenant: 'orgId', allowUnscopedResources: true },
    });
    const access = lenient.for({ id: 1, roles: ['r'] }, { tenant: 'org-1' });
    for (const orgId of [{ id: 'org-2' }, '', true, Number.NaN]) {
      expect(access.explain('a:read', { resource: { orgId } }).reason).toBe('tenant_mismatch');
    }
    const nanTenant = lenient.for({ id: 1, roles: ['r'] }, { tenant: Number.NaN });
    expect(nanTenant.tenant).toBeUndefined();
    expect(nanTenant.can('a:read', { resource: { orgId: Number.NaN } })).toBe(false);
    expect(lenient.for({ id: 1, roles: ['r'] }, { tenant: '42' }).can('a:read', { resource: { orgId: 42n } })).toBe(true);
    expect(lenient.for({ id: 1, roles: ['r'] }, { tenant: 42 }).can('a:read', { resource: { orgId: '42' } })).toBe(true);
  });
});

describe('fail-closed edge cases', () => {
  const kit = createPermissions({
    permissions: ['users:read', 'users:delete', 'docs:edit'],
    roles: { editor: ['users:*', 'docs:edit'] },
    policies: {
      // A hostile thenable whose `then` getter throws.
      'docs:edit': () => ({ get then(): never { throw new Error('boom'); } }) as unknown as boolean,
    },
  });

  it('treats a malformed direct deny as "deny all"', () => {
    const access = kit.for({ id: 'u', roles: ['editor'], permissions: ['!users:read '] });
    expect(access.explain('users:read')).toMatchObject({ allowed: false, reason: 'explicit_deny' });
    expect(access.can('users:delete')).toBe(false);
    expect(kit.for({ id: 'u', roles: ['editor'], permissions: ['users:read '] }).can('users:delete')).toBe(true);
  });

  it('denies everything when subject lists are structurally malformed', () => {
    const malformed: unknown[] = [
      { roles: ['editor'], permissions: '!users:delete' },
      { roles: ['editor'], permissions: '["!users:delete"]' },
      { roles: ['editor'], permissions: [{ rule: '!users:delete' }] },
      { roles: 'editor' },
      { roles: ['editor', 7] },
      { roles: ['editor'], tenantRoles: 'restricted' },
      { roles: ['editor'], tenantRoles: { t1: 'restricted' } },
    ];
    for (const fields of malformed) {
      const access = kit.for({ id: 'u', ...(fields as object) } as never, { tenant: 't1' });
      expect(access.explain('users:read')).toMatchObject({ allowed: false, reason: 'explicit_deny' });
    }
    expect(kit.for({ id: 'u', roles: ['editor', 'unknown-role'], tenantRoles: { t2: 'x' } } as never, { tenant: 't1' }).can('users:read')).toBe(true);
  });

  it('reports policy_error instead of throwing for hostile thenables', () => {
    expect(kit.for({ id: 'u', roles: ['editor'] }).explain('docs:edit').reason).toBe('policy_error');
  });
});

describe('decision observer', () => {
  it('reports every decision and ignores observer errors', () => {
    const decisions: Decision[] = [];
    const clinic = createClinic((decision) => {
      decisions.push(decision);
      throw new Error('logger down');
    });
    const access = clinic.for(dietitian);
    expect(access.can('patients:read', { resource: patient })).toBe(true);
    expect(access.can('audit:read')).toBe(false);
    expect(decisions.map((d) => [d.permission, d.reason])).toEqual([
      ['patients:read', 'granted'],
      ['audit:read', 'no_grant'],
    ]);
  });

  it('ignores rejected promises from async observers', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const kit = createPermissions({
        permissions: ['a:read'],
        roles: { r: ['a:read'] },
        onDecision: async () => {
          throw new Error('audit down');
        },
      });
      expect(kit.for({ id: 1, roles: ['r'] }).can('a:read')).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('super admin (system administrator)', () => {
  type PlatformRole = 'dietitian' | 'sysadmin' | 'owner';
  const createPlatform = (superAdmin: readonly PlatformRole[] | SuperAdminConfig<PlatformRole>, onDecision?: (d: Decision) => void) =>
    createPermissions({
      permissions: ['patients:read', 'patients:update', 'reports:export', 'audit:read'],
      roles: { dietitian: ['patients:read'], sysadmin: [], owner: { inherits: ['sysadmin'] } },
      features: { pro: ['reports:export'] },
      policies: {
        'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) => resource?.dietitianId === subject.id,
        'patients:update': async () => false,
      },
      tenancy: { resourceTenant: 'organizationId' },
      superAdmin,
      ...(onDecision && { onDecision }),
    });
  const admin: Dietitian = { id: 'a1', organizationId: 'org-1', roles: ['sysadmin'] };
  const otherTenantPatient: Patient = { id: 'p9', dietitianId: 'd9', organizationId: 'org-2' };

  it('grants everything and skips policies, features and tenancy', () => {
    const decisions: Decision[] = [];
    const access = createPlatform(['sysadmin'], (d) => decisions.push(d)).for(admin, { tenant: 'org-1' });
    expect(access.isSuperAdmin).toBe(true);
    expect(access.grantedPermissions).toEqual(['patients:read', 'patients:update', 'reports:export', 'audit:read']);
    expect(access.can('patients:read', { resource: otherTenantPatient })).toBe(true);
    expect(access.can('patients:update', { resource: otherTenantPatient })).toBe(true); // async policy skipped
    expect(access.can('reports:export')).toBe(true);
    expect(access.explain('audit:read')).toMatchObject({
      allowed: true,
      reason: 'super_admin',
      message: 'Allowed "audit:read": the subject is a super admin (role "sysadmin").',
      subjectId: 'a1',
    });
    expect(decisions.every((d) => d.reason === 'super_admin')).toBe(true);
  });

  it('still applies explicit denies and unknown permissions', async () => {
    const access = createPlatform(['sysadmin']).for({ ...admin, permissions: ['!audit:read'] } as Dietitian);
    expect(access.explain('audit:read')).toMatchObject({ allowed: false, reason: 'explicit_deny' });
    expect(access.can('nope:read' as 'audit:read')).toBe(false);
    await expect(access.enforce('audit:read')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('counts inherited global roles but never tenant roles', () => {
    const kit = createPlatform(['sysadmin']);
    expect(kit.for({ ...admin, roles: ['owner'] }).isSuperAdmin).toBe(true);
    const tenantAdmin = kit.for({ ...admin, roles: [], tenantRoles: { 'org-1': ['sysadmin'] } }, { tenant: 'org-1' });
    expect(tenantAdmin.isSuperAdmin).toBe(false);
    expect(tenantAdmin.explain('patients:read', { resource: otherTenantPatient }).allowed).toBe(false);
    expect(kit.for(null).isSuperAdmin).toBe(false);
  });

  it('supports a `when` check that only accepts a literal true', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const kit = createPlatform({ when: (subject) => subject.isSystemAdmin === true ? true : subject.isSystemAdmin });
      const as = (isSystemAdmin: unknown) => kit.for({ id: 'u', organizationId: 'org-1', roles: [], isSystemAdmin } as Dietitian);
      expect(as(true).explain('audit:read').message).toContain('(superAdmin.when)');
      expect(as('yes').isSuperAdmin).toBe(false);
      expect(as(Promise.reject(new Error('lookup failed'))).isSuperAdmin).toBe(false);
      const throwing = createPlatform({ when: () => { throw new Error('boom'); } });
      expect(throwing.for(admin).isSuperAdmin).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('keeps enforcing the checks that are not bypassed', () => {
    const strict = createPlatform({ roles: ['sysadmin'], bypass: { policies: false, features: false, tenancy: false } });
    const access = strict.for(admin, { tenant: 'org-1' });
    expect(access.isSuperAdmin).toBe(true);
    expect(access.explain('patients:read', { resource: otherTenantPatient }).reason).toBe('tenant_mismatch');
    expect(access.explain('patients:read', { resource: { ...otherTenantPatient, organizationId: 'org-1' } }).reason).toBe('policy_denied');
    expect(access.explain('patients:read', { resource: { id: 'p1', dietitianId: 'a1', organizationId: 'org-1' } }).reason).toBe('super_admin');
    expect(access.explain('reports:export')).toMatchObject({ allowed: false, reason: 'missing_feature' });
    expect(strict.for({ ...admin, features: ['pro'] }).can('reports:export')).toBe(true);
    expect(createPlatform({ roles: ['sysadmin'], bypass: { tenancy: false } }).for(admin, { tenant: 'org-1' })
      .explain('patients:read', { resource: otherTenantPatient }).reason).toBe('tenant_mismatch');
  });

  it('never treats a malformed subject as a super admin', () => {
    const access = createPlatform(['sysadmin']).for({ ...admin, permissions: 'audit:read' } as never);
    expect(access.isSuperAdmin).toBe(false);
    expect(access.can('audit:read')).toBe(false);
  });

  it('validates the configuration', () => {
    const invalid: [unknown, RegExp][] = [
      [['nope'], /unknown role "nope"/],
      [[], /at least one role or a `when` function/],
      [{}, /at least one role or a `when` function/],
      ['sysadmin', /array of role names or an object/],
      [{ roles: 'sysadmin' }, /must be an array of role names/],
      [{ role: ['sysadmin'] }, /Unknown `superAdmin` option "role"/],
      [{ when: true }, /`superAdmin.when` must be a function/],
      [{ roles: ['sysadmin'], bypass: { policy: true } }, /Unknown `superAdmin.bypass` option "policy"/],
      [{ roles: ['sysadmin'], bypass: { tenancy: 'yes' } }, /`superAdmin.bypass.tenancy` must be a boolean/],
      [{ roles: ['sysadmin'], bypass: [] }, /`superAdmin.bypass` must be an object/],
    ];
    for (const [superAdmin, message] of invalid) {
      expect(() => createPlatform(superAdmin as never)).toThrow(ConfigurationError);
      expect(() => createPlatform(superAdmin as never)).toThrow(message);
    }
  });
});
