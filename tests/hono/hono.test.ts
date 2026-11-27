import { Hono, type Context } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { authorize, getAuthorization } from '@formriff/permission-kit/hono';
import { appPermissions } from '../fixtures.js';

type User = { id: string; roles: string[] };
type Env = { Variables: { user?: User } };

const users: Record<string, User> = {
  admin: { id: 'a', roles: ['admin'] },
  viewer: { id: 'v', roles: ['viewer'] },
};

function buildApp() {
  const app = new Hono<Env>();
  // Test authentication: the identity comes from a server-side lookup, never from client-sent roles.
  app.use('*', async (c, next) => {
    const user = users[c.req.header('authorization') ?? ''];
    if (user) c.set('user', user);
    await next();
  });
  return app;
}

describe('permission-kit/hono authorize()', () => {
  const handler = vi.fn((c: Context<Env>) => c.json({ by: getAuthorization<typeof appPermissions>(c)?.access.subject?.id }));
  const app = buildApp();
  app.delete('/users/:id', authorize(appPermissions, 'users:delete'), handler);

  it('runs the handler when allowed and exposes the authorization', async () => {
    const response = await app.request('/users/1', { method: 'DELETE', headers: { authorization: 'admin' } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ by: 'a' });
  });

  it('responds 401 / 403 and never runs the handler', async () => {
    handler.mockClear();
    const anonymous = await app.request('/users/1', { method: 'DELETE' });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: 'Unauthorized' });
    const denied = await app.request('/users/1', { method: 'DELETE', headers: { authorization: 'viewer' } });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('permission-kit/hono custom handling', () => {
  const app = buildApp();
  const missing = () => undefined;
  app.get(
    '/custom',
    authorize(appPermissions, 'settings:manage', {
      subject: (c: Context<Env>) => c.get('user'),
      onDenied: (c, decisions) => c.json({ denied: decisions.map((d) => d.permission) }, 403),
      onUnauthenticated: (c) => c.redirect('/login'),
    }),
    (c) => c.text('ok'),
  );
  app.get('/scoped/:id', authorize(appPermissions, 'users:read', { resource: missing, onNotFound: (c) => c.notFound() }), (c) => c.text('ok'));
  app.get('/unscoped/:id', authorize(appPermissions, 'users:read', { resource: missing }), (c) => c.text('ok'));
  app.get(
    '/broken',
    authorize(appPermissions, 'users:read', {
      subject: () => {
        throw new Error('session store down');
      },
    }),
    (c) => c.text('ok'),
  );
  const get = (path: string, user?: string) => app.request(path, { headers: user ? { authorization: user } : {} });

  it('uses custom responses', async () => {
    expect(await (await get('/custom', 'viewer')).json()).toEqual({ denied: ['settings:manage'] });
    expect((await get('/custom')).headers.get('location')).toBe('/login');
    expect((await get('/scoped/1', 'viewer')).status).toBe(404);
  });

  it('responds 403 by default when a granted resource is missing', async () => {
    expect((await get('/unscoped/1', 'viewer')).status).toBe(403);
  });

  it('propagates resolver errors to the error handler (500)', async () => {
    const response = await get('/broken', 'viewer');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toBe('ok');
  });
});
