import { describe, expect, it, vi } from 'vitest';
import { createPermissions, ForbiddenError, UnauthenticatedError, type PolicyContext } from '@formriff/permission-kit';
import { assertAuthorized, authorizeAction, createAuthorizer } from '@formriff/permission-kit/server';
import { appPermissions } from '../fixtures.js';

interface Doc {
  id: string;
  ownerId: string;
  orgId: string;
}

const docKit = createPermissions({
  permissions: ['docs:read', 'docs:edit'],
  roles: { member: ['docs:read', 'docs:edit'] },
  tenancy: { resourceTenant: 'orgId' },
  policies: {
    'docs:edit': async ({ subject, resource }: PolicyContext<{ id: string }, Doc>) => resource?.ownerId === subject.id,
  },
});

const docs: Record<string, Doc> = { d1: { id: 'd1', ownerId: 'u1', orgId: 'org-1' } };
const member = { id: 'u1', roles: ['member'] };

interface Ctx {
  user?: { id: string; roles: string[] } | null;
  docId?: string;
}

describe('createAuthorizer()', () => {
  it('reports unauthenticated for missing or non-object subjects', async () => {
    const check = createAuthorizer(appPermissions, 'users:read', { subject: (ctx: Ctx) => ctx.user });
    expect(await check({})).toEqual({ status: 'unauthenticated' });
    expect(await check({ user: null })).toEqual({ status: 'unauthenticated' });
    const loose = createAuthorizer(appPermissions, 'users:read', { subject: () => 'admin' as never });
    expect((await loose()).status).toBe('unauthenticated');
  });

  it('allows, denies and exposes the denial decision', async () => {
    const check = createAuthorizer(appPermissions, 'users:delete', { subject: (ctx: Ctx) => ctx.user });
    const allowed = await check({ user: { id: 'a', roles: ['admin'] } });
    expect(allowed.status).toBe('allowed');
    const denied = await check({ user: { id: 'v', roles: ['viewer'] } });
    expect(denied).toMatchObject({ status: 'denied', denial: { reason: 'no_grant', permission: 'users:delete' } });
  });

  it('supports all/any modes and stops at the first decisive permission', async () => {
    const subject = () => ({ id: 'v', roles: ['viewer'] });
    const all = await createAuthorizer(appPermissions, ['users:read', 'users:delete', 'reports:read'], { subject })();
    expect(all.status).toBe('denied');
    if (all.status === 'denied') expect(all.decisions.map((d) => d.permission)).toEqual(['users:read', 'users:delete']);
    const any = await createAuthorizer(appPermissions, ['users:delete', 'reports:read'], { subject, mode: 'any' })();
    expect(any.status).toBe('allowed');
  });

  it('loads resources for async policies and tenancy', async () => {
    const check = createAuthorizer(docKit, 'docs:edit', {
      subject: (ctx: Ctx) => ctx.user,
      tenant: () => 'org-1',
      resource: (ctx: Ctx) => docs[ctx.docId ?? ''],
    });
    expect((await check({ user: member, docId: 'd1' })).status).toBe('allowed');
    const other = await check({ user: { id: 'u2', roles: ['member'] }, docId: 'd1' });
    expect(other).toMatchObject({ status: 'denied', denial: { reason: 'policy_denied' } });
    const read = createAuthorizer(docKit, 'docs:read', { subject: (ctx: Ctx) => ctx.user, resource: (ctx: Ctx) => docs[ctx.docId ?? ''] });
    const missing = await read({ user: member, docId: 'nope' });
    expect(missing).toMatchObject({ status: 'not_found', denial: { reason: 'resource_not_found', allowed: false } });
  });

  it('denies (not not_found) when permissions fail without a resource', async () => {
    const check = createAuthorizer(docKit, 'docs:read', { subject: () => ({ id: 'x', roles: [] }), resource: () => null });
    expect((await check()).status).toBe('denied');
  });

  it('propagates resolver errors instead of allowing', async () => {
    const check = createAuthorizer(appPermissions, 'users:read', {
      subject: () => {
        throw new Error('session store down');
      },
    });
    await expect(check()).rejects.toThrow('session store down');
  });

  it('validates its arguments eagerly', () => {
    const subject = () => null;
    expect(() => createAuthorizer(appPermissions, [], { subject })).toThrow(TypeError);
    expect(() => createAuthorizer(appPermissions, 'users:read', { subject, mode: 'some' as never })).toThrow(TypeError);
    expect(() => createAuthorizer(appPermissions, 'users:read', {} as never)).toThrow(/subject/);
    expect(() => createAuthorizer({} as typeof appPermissions, 'users:read', { subject })).toThrow(/createPermissions/);
  });
});

describe('assertAuthorized()', () => {
  it('throws 401/403 errors for non-allowed outcomes', async () => {
    const check = createAuthorizer(appPermissions, 'settings:manage', { subject: (user: Ctx['user']) => user });
    const anonymous = await check(undefined);
    expect(() => assertAuthorized(anonymous)).toThrow(UnauthenticatedError);
    const denied = await check({ id: 'v', roles: ['viewer'] });
    expect(() => assertAuthorized(denied)).toThrow(ForbiddenError);
    expect(() => assertAuthorized(denied)).toThrow(expect.objectContaining({ statusCode: 403, expose: true }));
  });
});

describe('authorizeAction()', () => {
  it('runs the action with the authorization when allowed', async () => {
    const remove = authorizeAction(
      docKit,
      'docs:edit',
      async ({ resource, access }, id: string) => `${access.subject?.id} edited ${resource?.id} (${id})`,
      // Resolver parameters are inferred from the action.
      { subject: () => member, tenant: () => 'org-1', resource: (id) => docs[id] },
    );
    await expect(remove('d1')).resolves.toBe('u1 edited d1 (d1)');
  });

  it('rejects a missing action (e.g. the options-first argument order)', () => {
    expect(() => authorizeAction(appPermissions, 'users:read', { subject: () => null } as never, (() => 1) as never)).toThrow(
      /requires an action function/,
    );
  });

  it('never runs the action when unauthenticated or denied', async () => {
    const action = vi.fn();
    let user: Ctx['user'];
    const guarded = authorizeAction(appPermissions, 'users:delete', action, { subject: () => user });
    await expect(guarded()).rejects.toBeInstanceOf(UnauthenticatedError);
    user = { id: 'v', roles: ['viewer'] };
    await expect(guarded()).rejects.toBeInstanceOf(ForbiddenError);
    expect(action).not.toHaveBeenCalled();
  });

  it('rejects with ForbiddenError when the resource is missing', async () => {
    const action = vi.fn();
    const guarded = authorizeAction(docKit, 'docs:read', action, { subject: () => member, resource: () => undefined });
    await expect(guarded()).rejects.toMatchObject({ statusCode: 403, decision: { reason: 'resource_not_found' } });
    expect(action).not.toHaveBeenCalled();
  });
});
