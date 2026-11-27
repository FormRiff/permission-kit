import Koa, { type Context, type Next } from 'koa';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { authorize, getAuthorization } from '@formriff/permission-kit/koa';
import { appPermissions } from '../fixtures.js';

type User = { id: string; roles: string[] };
type Middleware = (ctx: Context, next: Next) => unknown;

const users: Record<string, User> = {
  admin: { id: 'a', roles: ['admin'] },
  viewer: { id: 'v', roles: ['viewer'] },
};

/** Minimal router: runs the middleware chain only for an exact method + path match. */
const route =
  (method: string, path: string, ...chain: Middleware[]): Middleware =>
  async (ctx, next) => {
    if (ctx.method !== method || ctx.path !== path) return next();
    const dispatch = async (i: number): Promise<void> => {
      await chain[i]?.(ctx, () => dispatch(i + 1));
    };
    await dispatch(0);
  };

function buildApp(...routes: Middleware[]) {
  const app = new Koa();
  app.silent = true;
  // Test authentication: the identity comes from a server-side lookup, never from client-sent roles.
  app.use(async (ctx, next) => {
    ctx.state.user = users[ctx.get('authorization')];
    await next();
  });
  for (const r of routes) app.use(r);
  return app.callback();
}

describe('permission-kit/koa authorize()', () => {
  const handler = vi.fn((ctx: Context) => {
    ctx.body = { by: getAuthorization<typeof appPermissions>(ctx)?.access.subject?.id };
  });
  const server = buildApp(route('DELETE', '/users/1', authorize(appPermissions, 'users:delete'), handler));

  it('runs the next middleware when allowed', async () => {
    await request(server).delete('/users/1').set('authorization', 'admin').expect(200, { by: 'a' });
  });

  it('responds 401 / 403 and never runs the handler', async () => {
    handler.mockClear();
    await request(server).delete('/users/1').expect(401, { error: 'Unauthorized' });
    await request(server).delete('/users/1').set('authorization', 'viewer').expect(403, { error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('permission-kit/koa custom handling', () => {
  const ok = (ctx: Context) => {
    ctx.body = 'ok';
  };
  const missing = () => null;
  const server = buildApp(
    route(
      'GET',
      '/custom',
      authorize(appPermissions, 'settings:manage', {
        onDenied: (ctx, decisions) => {
          ctx.body = { denied: decisions.map((d) => d.permission) };
        },
      }),
      ok,
    ),
    route('GET', '/thrown', authorize(appPermissions, 'settings:manage', { onDenied: (ctx) => ctx.throw(404) }), ok),
    route('GET', '/scoped', authorize(appPermissions, 'users:read', { resource: missing, onNotFound: (ctx) => void (ctx.status = 404) }), ok),
    route('GET', '/unscoped', authorize(appPermissions, 'users:read', { resource: missing }), ok),
    route(
      'GET',
      '/broken',
      authorize(appPermissions, 'users:read', {
        subject: () => {
          throw new Error('session store down');
        },
      }),
      ok,
    ),
  );
  const get = (path: string) => request(server).get(path).set('authorization', 'viewer');

  it('lets custom handlers adjust the default response or throw', async () => {
    await get('/custom').expect(403, { denied: ['settings:manage'] });
    await get('/thrown').expect(404);
    await get('/scoped').expect(404);
  });

  it('responds 403 by default when a granted resource is missing', async () => {
    await get('/unscoped').expect(403, { error: 'Forbidden' });
  });

  it('propagates resolver errors to Koa (500)', async () => {
    const response = await get('/broken');
    expect(response.status).toBe(500);
    expect(response.text).not.toBe('ok');
  });
});
