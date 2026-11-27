import { describe, expect, it, vi } from 'vitest';
import { createPermissions, type PolicyContext } from '@formriff/permission-kit';
import { protectRoutes, withAuthorization } from '@formriff/permission-kit/fetch';
import * as next from '@formriff/permission-kit/next';
import { appPermissions } from '../fixtures.js';

type User = { id: string; roles: string[] };
const users: Record<string, User> = {
  admin: { id: 'a', roles: ['admin'] },
  viewer: { id: 'v', roles: ['viewer'] },
};

/** Test authentication: the identity comes from a server-side lookup, never from client-sent roles. */
const currentUser = (request: Request): User | undefined => users[request.headers.get('authorization') ?? ''];

const req = (path: string, user?: string, init: RequestInit = {}) =>
  new Request(`https://app.test${path}`, { ...init, headers: user ? { authorization: user } : {} });

describe('withAuthorization()', () => {
  const handler = vi.fn(async (_request: Request, { access }: { access: { subject: { id: unknown } | null } }) =>
    Response.json({ deletedBy: access.subject?.id }),
  );
  const DELETE = withAuthorization(appPermissions, 'users:delete', handler, { subject: currentUser });

  it('runs the handler when allowed', async () => {
    const response = await DELETE(req('/api/users/1', 'admin', { method: 'DELETE' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deletedBy: 'a' });
  });

  it('returns 401 / 403 JSON without leaking the reason', async () => {
    handler.mockClear();
    const anonymous = await DELETE(req('/api/users/1'));
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: 'Unauthorized' });
    const denied = await DELETE(req('/api/users/1', 'viewer'));
    expect(denied.status).toBe(403);
    expect(denied.headers.get('content-type')).toContain('application/json');
    expect(await denied.json()).toEqual({ error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('passes extra handler arguments (e.g. Next.js route params) to resolvers and handler', async () => {
    interface Note {
      id: string;
      ownerId: string;
    }
    const notes: Record<string, Note> = { n1: { id: 'n1', ownerId: 'a' } };
    const kit = createPermissions({
      permissions: ['notes:read'],
      roles: { user: ['notes:read'] },
      policies: { 'notes:read': ({ subject, resource }: PolicyContext<{ id: string }, Note>) => resource?.ownerId === subject.id },
    });
    type RouteContext = { params: Promise<{ id: string }> };
    const GET = withAuthorization(
      kit,
      'notes:read',
      async (_request, { resource }, context: RouteContext) => Response.json({ id: resource?.id, param: (await context.params).id }),
      {
        subject: (request) => {
          const user = currentUser(request);
          return user ? { id: user.id, roles: ['user'] } : null;
        },
        // `context` is typed from the handler.
        resource: async (_request, context) => notes[(await context.params).id],
        onNotFound: () => new Response(null, { status: 404 }),
      },
    );
    const ok = await GET(req('/api/notes/n1', 'admin'), { params: Promise.resolve({ id: 'n1' }) });
    expect(await ok.json()).toEqual({ id: 'n1', param: 'n1' });
    expect((await GET(req('/api/notes/n1', 'viewer'), { params: Promise.resolve({ id: 'n1' }) })).status).toBe(403);
    // The ownership policy rejects a missing resource before "not found" applies.
    expect((await GET(req('/api/notes/x', 'admin'), { params: Promise.resolve({ id: 'x' }) })).status).toBe(403);
  });

  it('responds 403 by default (or onNotFound) when a granted resource is missing', async () => {
    const options = { subject: currentUser, resource: () => undefined };
    const ok = () => new Response('ok');
    expect((await withAuthorization(appPermissions, 'users:read', ok, options)(req('/u/1', 'viewer'))).status).toBe(403);
    const scoped = withAuthorization(
      appPermissions,
      'users:read',
      ok,
      { ...options, onNotFound: () => new Response(null, { status: 404 }) },
    );
    expect((await scoped(req('/u/1', 'viewer'))).status).toBe(404);
  });

  it('supports custom responses', async () => {
    const GET = withAuthorization(
      appPermissions,
      'settings:manage',
      () => new Response('ok'),
      {
        subject: currentUser,
        onUnauthenticated: () => Response.redirect('https://app.test/login', 302),
        onDenied: (_request, decisions) => Response.json({ denied: decisions.map((d) => d.permission) }, { status: 403 }),
      },
    );
    expect((await GET(req('/settings'))).headers.get('location')).toBe('https://app.test/login');
    expect(await (await GET(req('/settings', 'viewer'))).json()).toEqual({ denied: ['settings:manage'] });
  });
});

describe('protectRoutes()', () => {
  const guard = protectRoutes(
    appPermissions,
    [
      { path: '/admin', role: 'admin' },
      { path: '/settings', permission: 'settings:manage' },
      { path: /^\/reports\/export/, allOf: ['reports:read', 'reports:export'] },
      { path: '/users', permission: 'users:read' },
      { path: '/users/new', permission: 'users:create' },
    ],
    { subject: currentUser },
  );

  it('lets unmatched paths through without resolving the subject', async () => {
    const subject = vi.fn(currentUser);
    const lazy = protectRoutes(appPermissions, [{ path: '/admin', role: 'admin' }], { subject });
    expect(await lazy(req('/'))).toBeUndefined();
    expect(await lazy(req('/administrator'))).toBeUndefined();
    expect(subject).not.toHaveBeenCalled();
  });

  it('allows (undefined) or short-circuits (401/403)', async () => {
    expect(await guard(req('/admin/users', 'admin'))).toBeUndefined();
    expect((await guard(req('/admin')))!.status).toBe(401);
    expect((await guard(req('/admin', 'viewer')))!.status).toBe(403);
    expect((await guard(req('/reports/export/q1', 'viewer')))!.status).toBe(403);
    expect(await guard(req('/users', 'viewer'))).toBeUndefined();
  });

  it('requires every matching rule', async () => {
    expect((await guard(req('/users/new', 'viewer')))!.status).toBe(403);
    expect(await guard(req('/users/new', 'admin'))).toBeUndefined();
  });

  it('normalizes encoded, doubled and trailing separators', async () => {
    for (const path of ['//admin', '/admin/', '/%61dmin', '/settings%2F', '/x/..//settings']) {
      const response = await guard(req(path, 'viewer'));
      expect(response?.status, path).toBe(403);
    }
    expect((await guard(req('/%E0%A4%A')))!.status).toBe(400);
  });

  it('rejects paths that a router could resolve differently (400)', async () => {
    for (const path of ['/public/..%2Fadmin', '/public/%2E%2E%2Fadmin', '/admin%00', '/public%5C..%5Cadmin']) {
      expect((await guard(req(path, 'viewer')))?.status, path).toBe(400);
    }
  });

  it('matches string rules case-insensitively unless caseSensitive is set', async () => {
    expect((await guard(req('/ADMIN/users', 'viewer')))!.status).toBe(403);
    const strict = protectRoutes(appPermissions, [{ path: '/admin', role: 'admin' }], {
      subject: currentUser,
      caseSensitive: true,
    });
    expect(await strict(req('/ADMIN', 'viewer'))).toBeUndefined();
    expect((await strict(req('/admin', 'viewer')))!.status).toBe(403);
  });

  it('matches a custom pathname (e.g. Next.js nextUrl without basePath or locale)', async () => {
    type NextLikeRequest = Request & { nextUrl: URL };
    const withBasePath = protectRoutes<typeof appPermissions, NextLikeRequest>(
      appPermissions,
      [{ path: '/admin', role: 'admin' }],
      { subject: currentUser, pathname: (request) => request.nextUrl.pathname.replace(/^\/app/, '') || '/' },
    );
    const request = Object.assign(req('/app/admin', 'viewer'), { nextUrl: new URL('https://app.test/app/admin') });
    expect((await withBasePath(request))!.status).toBe(403);
  });

  it('awaits asynchronous policies', async () => {
    const kit = createPermissions({
      permissions: ['beta:access'],
      roles: { user: ['beta:access'] },
      policies: { 'beta:access': async ({ subject }: PolicyContext<{ id: string }>) => subject.id === 'a' },
    });
    const beta = protectRoutes(kit, [{ path: '/beta', permission: 'beta:access' }], {
      subject: (request) => {
        const user = currentUser(request);
        return user ? { id: user.id, roles: ['user'] } : null;
      },
    });
    expect(await beta(req('/beta', 'admin'))).toBeUndefined();
    expect((await beta(req('/beta', 'viewer')))!.status).toBe(403);
  });

  it('supports custom responses for redirects', async () => {
    const redirecting = protectRoutes(appPermissions, [{ path: '/settings', permission: 'settings:manage' }], {
      subject: currentUser,
      onUnauthenticated: (request) => Response.redirect(new URL('/login', request.url), 307),
      onDenied: (_request, rule, access) => Response.json({ path: String(rule.path), roles: access.roles }, { status: 403 }),
    });
    expect((await redirecting(req('/settings')))!.headers.get('location')).toBe('https://app.test/login');
    expect(await (await redirecting(req('/settings', 'viewer')))!.json()).toEqual({ path: '/settings', roles: ['viewer'] });
  });

  it('rejects invalid rules eagerly', () => {
    expect(() => protectRoutes(appPermissions, [{ path: 'admin', role: 'admin' }], { subject: currentUser })).toThrow(TypeError);
    expect(() => protectRoutes(appPermissions, [], {} as never)).toThrow(/subject/);
    for (const path of ['/admin//users', '/a/../admin', '/%61dmin', '/admin?x', '/admin\\users']) {
      expect(() => protectRoutes(appPermissions, [{ path, role: 'admin' }], { subject: currentUser }), path).toThrow(
        /normalized absolute path/,
      );
    }
  });

  it('fails closed for rules without requirements', async () => {
    const empty = protectRoutes(appPermissions, [{ path: '/x' }], { subject: currentUser });
    expect((await empty(req('/x', 'admin')))!.status).toBe(403);
  });
});

describe('@formriff/permission-kit/next', () => {
  it('re-exports the Web-standard helpers', () => {
    expect(next.withAuthorization).toBe(withAuthorization);
    expect(next.protectRoutes).toBe(protectRoutes);
    expect(typeof next.authorizeAction).toBe('function');
    expect(typeof next.ForbiddenError).toBe('function');
  });
});
