import { describe, expect, it } from 'vitest';
import { ConfigurationError, createPermissions } from '@formriff/permission-kit';
import { appPermissions } from '../fixtures.js';

describe('RBAC basics', () => {
  const access = appPermissions.for({ id: 'user-123', roles: ['manager'] });

  it('evaluates the documented example', () => {
    expect(access.can('users:read')).toBe(true);
    expect(access.can('users:delete')).toBe(false);
    expect(access.cannot('users:delete')).toBe(true);
    expect(access.hasRole('manager')).toBe(true);
    expect(access.hasRole('admin')).toBe(false);
    expect(access.canAll(['users:read', 'reports:read'])).toBe(true);
    expect(access.canAll(['users:read', 'users:delete'])).toBe(false);
    expect(access.canAny(['users:delete', 'reports:export'])).toBe(true);
    expect(access.canAny(['users:delete', 'settings:manage'])).toBe(false);
  });

  it('grants everything to the "*" role', () => {
    const admin = appPermissions.for({ id: 'a', roles: ['admin'] });
    expect(appPermissions.permissions.every((permission) => admin.can(permission))).toBe(true);
  });

  it('unions permissions across multiple roles', () => {
    const multi = createPermissions({
      permissions: ['a:read', 'b:read'],
      roles: { a: ['a:read'], b: ['b:read'] },
    }).for({ id: 1, roles: ['a', 'b'] });
    expect(multi.canAll(['a:read', 'b:read'])).toBe(true);
  });

  it('denies by default and for anonymous subjects', () => {
    expect(appPermissions.for({ id: 'x' }).explain('users:read').reason).toBe('no_grant');
    expect(appPermissions.for(null).can('users:read')).toBe(false);
    expect(appPermissions.for(undefined).grantedPermissions).toEqual([]);
  });

  it('denies undeclared permissions supplied at runtime', () => {
    const admin = appPermissions.for({ id: 'a', roles: ['admin'] });
    const decision = admin.explain('users:fly' as 'users:read');
    expect(decision).toMatchObject({ allowed: false, reason: 'unknown_permission' });
  });

  it('ignores unknown and prototype-like role names', () => {
    const access = appPermissions.for({ id: 'x', roles: ['superuser', 'constructor', '__proto__', 'toString'] });
    expect(access.roles).toEqual([]);
    expect(access.grantedPermissions).toEqual([]);
  });

  it('denies everything for structurally malformed subject data', () => {
    const access = appPermissions.for({ id: 'x', roles: 'admin' as unknown as string[], permissions: [42 as unknown as string] });
    expect(access.grantedPermissions).toEqual([]);
  });

  it('snapshots roles when access is created', () => {
    const subject = { id: 'x', roles: ['viewer'] };
    const access = appPermissions.for(subject);
    subject.roles.push('admin');
    expect(access.can('settings:manage')).toBe(false);
  });

  it('rejects non-object subjects', () => {
    expect(() => appPermissions.for('user' as never)).toThrow(/subject must be an object/);
  });
});

describe('wildcards, direct permissions and explicit deny', () => {
  const kit = createPermissions({
    permissions: ['org:users:read', 'org:users:delete', 'org:billing:read', 'reports:read', 'reports:export'],
    roles: {
      orgAdmin: ['org:*'],
      userManager: ['org:users:*', '!org:users:delete'],
      auditor: ['!reports:*'],
      reporter: ['reports:*'],
    },
  });

  it('matches multi-segment prefix wildcards', () => {
    const access = kit.for({ id: 1, roles: ['orgAdmin'] });
    expect(access.canAll(['org:users:read', 'org:users:delete', 'org:billing:read'])).toBe(true);
    expect(access.can('reports:read')).toBe(false);
  });

  it('lets explicit deny win within a role', () => {
    const access = kit.for({ id: 1, roles: ['userManager'] });
    expect(access.can('org:users:read')).toBe(true);
    expect(access.explain('org:users:delete')).toMatchObject({
      allowed: false,
      reason: 'explicit_deny',
      rule: { rule: '!org:users:delete', source: { type: 'role', role: 'userManager' } },
    });
  });

  it('lets a deny from one role override a grant from another role', () => {
    const access = kit.for({ id: 1, roles: ['reporter', 'auditor'] });
    expect(access.can('reports:read')).toBe(false);
  });

  it('supports direct grants and denies on the subject (PBAC)', () => {
    const access = kit.for({ id: 1, roles: ['orgAdmin'], permissions: ['reports:read', '!org:billing:read'] });
    expect(access.explain('reports:read').rule).toEqual({ rule: 'reports:read', source: { type: 'subject' } });
    expect(access.explain('org:billing:read').reason).toBe('explicit_deny');
  });

  it('supports defaultPolicy "allow" while still honoring denies', () => {
    const open = createPermissions({
      permissions: ['docs:read', 'docs:delete'],
      roles: { guest: ['!docs:delete'] },
      defaultPolicy: 'allow',
    });
    const guest = open.for({ id: 1, roles: ['guest'] });
    expect(guest.explain('docs:read')).toMatchObject({ allowed: true, reason: 'default_allow' });
    expect(guest.can('docs:delete')).toBe(false);
    expect(open.for(null).can('docs:read')).toBe(true);
  });
});

describe('role inheritance', () => {
  const kit = createPermissions({
    permissions: ['posts:read', 'posts:write', 'posts:publish', 'posts:delete'],
    roles: {
      reader: ['posts:read'],
      writer: { inherits: ['reader'], permissions: ['posts:write'] },
      editor: { inherits: ['writer'], permissions: ['posts:publish', '!posts:delete'] },
      chief: { inherits: ['editor'], permissions: ['posts:delete'] },
    },
  });

  it('inherits permissions transitively', () => {
    const editor = kit.for({ id: 1, roles: ['editor'] });
    expect(editor.canAll(['posts:read', 'posts:write', 'posts:publish'])).toBe(true);
    expect(editor.roles).toEqual(['editor', 'writer', 'reader']);
    expect(editor.hasRole('reader')).toBe(true);
    expect(editor.hasAnyRole(['chief', 'writer'])).toBe(true);
  });

  it('keeps inherited denies authoritative', () => {
    expect(kit.for({ id: 1, roles: ['chief'] }).explain('posts:delete')).toMatchObject({
      allowed: false,
      reason: 'explicit_deny',
      rule: { source: { type: 'role', role: 'editor' } },
    });
  });
});

describe('configuration validation', () => {
  const base = { permissions: ['a:read', 'a:write'] } as const;
  const cases: [string, () => unknown, RegExp][] = [
    ['empty permissions', () => createPermissions({ permissions: [], roles: {} }), /non-empty array/],
    ['invalid name', () => createPermissions({ permissions: ['a read'], roles: {} }), /Invalid permission name/],
    ['wildcard name', () => createPermissions({ permissions: ['a:*'], roles: {} }), /Invalid permission name/],
    ['duplicate', () => createPermissions({ permissions: ['a:read', 'a:read'], roles: {} }), /Duplicate/],
    ['unknown permission in role', () => createPermissions({ ...base, roles: { r: ['a:delete' as 'a:read'] } }), /Unknown permission "a:delete"/],
    ['unmatched wildcard', () => createPermissions({ ...base, roles: { r: ['b:*' as 'a:*'] } }), /does not match/],
    ['malformed rule', () => createPermissions({ ...base, roles: { r: ['!!a:read' as 'a:read'] } }), /Invalid permission rule/],
    ['unknown inherited role', () => createPermissions({ ...base, roles: { r: { inherits: ['nope' as 'r'] } } }), /unknown role "nope"/],
    [
      'inheritance cycle',
      () => createPermissions({ ...base, roles: { a: { inherits: ['b'] }, b: { inherits: ['c'] }, c: { inherits: ['a'] } } }),
      /Circular role inheritance: a -> b -> c -> a/,
    ],
    ['self inheritance', () => createPermissions({ ...base, roles: { a: { inherits: ['a'] } } }), /Circular/],
    ['unknown role key', () => createPermissions({ ...base, roles: { r: { inherit: ['x'] } as never } }), /Unknown key "inherit"/],
    ['policy for unknown permission', () => createPermissions({ ...base, roles: {}, policies: { 'a:nope': () => true } as never }), /unknown permission/],
    ['non-function policy', () => createPermissions({ ...base, roles: {}, policies: { 'a:read': true as never } }), /must be a function/],
    ['deny rule in feature', () => createPermissions({ ...base, roles: {}, features: { pro: ['!a:read' as 'a:read'] } }), /cannot contain deny/],
    ['invalid defaultPolicy', () => createPermissions({ ...base, roles: {}, defaultPolicy: 'maybe' as 'deny' }), /defaultPolicy/],
    ['invalid tenancy', () => createPermissions({ ...base, roles: {}, tenancy: { resourceTenant: 5 as never } }), /resourceTenant/],
  ];

  it.each(cases)('rejects %s', (_name, create, message) => {
    expect(create).toThrow(ConfigurationError);
    expect(create).toThrow(message);
  });

  it('copies configuration so later mutation has no effect', () => {
    const roles = { viewer: ['a:read'] as ('a:read' | 'a:write')[] };
    const kit = createPermissions({ ...base, roles });
    roles.viewer.push('a:write');
    expect(kit.for({ id: 1, roles: ['viewer'] }).can('a:write')).toBe(false);
  });

  it('exposes type guards', () => {
    expect(appPermissions.isPermission('users:read')).toBe(true);
    expect(appPermissions.isPermission('users:fly')).toBe(false);
    expect(appPermissions.isRole('viewer')).toBe(true);
    expect(appPermissions.isRole('constructor')).toBe(false);
    expect(appPermissions.isFeature('anything')).toBe(false);
  });
});

describe('helpers', () => {
  const viewer = appPermissions.for({ id: 'v', roles: ['viewer'] });

  it('lists granted permissions', () => {
    expect(viewer.grantedPermissions).toEqual(['users:read', 'reports:read']);
  });

  it('filters navigation items', () => {
    const items = [
      { label: 'Home' },
      { label: 'Users', permission: 'users:read' as const },
      { label: 'Settings', permission: 'settings:manage' as const },
      { label: 'Reports', permission: ['reports:read', 'reports:export'] as const },
    ];
    expect(viewer.filter(items).map((item) => item.label)).toEqual(['Home', 'Users']);
    expect(viewer.filter(['users:read', 'users:delete'] as const, (item) => item)).toEqual(['users:read']);
  });

  it('explains decisions with readable messages', () => {
    expect(viewer.explain('users:read')).toMatchObject({
      allowed: true,
      reason: 'granted',
      subjectId: 'v',
      message: 'Allowed "users:read": granted by "users:read" from role "viewer".',
    });
    expect(viewer.explain('users:delete').message).toBe('Denied "users:delete": no role or direct permission grants it.');
    expect(Object.isFrozen(viewer.explain('users:read'))).toBe(true);
  });
});
