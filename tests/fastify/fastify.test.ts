import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { authorize, getAuthorization } from '@formriff/permission-kit/fastify';
import { appPermissions } from '../fixtures.js';

type User = { id: string; roles: string[] };

declare module 'fastify' {
  interface FastifyRequest {
    user?: User | null;
  }
}

const users: Record<string, User> = {
  admin: { id: 'a', roles: ['admin'] },
  viewer: { id: 'v', roles: ['viewer'] },
};

function buildApp() {
  const app = Fastify();
  app.decorateRequest('user', null);
  // Test authentication: the identity comes from a server-side lookup, never from client-sent roles.
  app.addHook('onRequest', async (request) => {
    request.user = users[request.headers.authorization ?? ''] ?? null;
  });
  return app;
}

describe('permission-kit/fastify authorize()', () => {
  const handler = vi.fn(async (request: object) => ({ by: getAuthorization<typeof appPermissions>(request)?.access.subject?.id }));
  const app = buildApp();
  app.delete('/users/:id', { preHandler: authorize(appPermissions, 'users:delete') }, handler);
  app.get('/reports', { preHandler: authorize(appPermissions, ['reports:read', 'reports:export'], { mode: 'any' }) }, async () => 'ok');

  it('runs the handler when allowed and exposes the authorization', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/users/1', headers: { authorization: 'admin' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ by: 'a' });
  });

  it('replies 401 / 403 and never runs the handler', async () => {
    handler.mockClear();
    const anonymous = await app.inject({ method: 'DELETE', url: '/users/1' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ error: 'Unauthorized' });
    const denied = await app.inject({ method: 'DELETE', url: '/users/1', headers: { authorization: 'viewer' } });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'Forbidden' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('supports any-mode', async () => {
    const response = await app.inject({ method: 'GET', url: '/reports', headers: { authorization: 'viewer' } });
    expect(response.body).toBe('ok');
  });
});

describe('permission-kit/fastify custom handling', () => {
  const app = buildApp();
  const missing = () => undefined;
  app.get(
    '/custom',
    {
      preHandler: authorize(appPermissions, 'settings:manage', {
        onDenied: (_request, reply, decisions) => reply.code(403).send({ denied: decisions.map((d) => d.permission) }),
      }),
    },
    async () => 'ok',
  );
  app.get('/silent', { preHandler: authorize(appPermissions, 'settings:manage', { onDenied: () => undefined }) }, async () => 'ok');
  app.get(
    '/scoped/:id',
    { preHandler: authorize(appPermissions, 'users:read', { resource: missing, onNotFound: (_r, reply) => reply.code(404).send() }) },
    async () => 'ok',
  );
  app.get('/unscoped/:id', { preHandler: authorize(appPermissions, 'users:read', { resource: missing }) }, async () => 'ok');
  app.get(
    '/broken',
    {
      preHandler: authorize(appPermissions, 'users:read', {
        subject: () => {
          throw new Error('session store down');
        },
      }),
    },
    async () => 'ok',
  );

  const get = (url: string) => app.inject({ method: 'GET', url, headers: { authorization: 'viewer' } });

  it('uses custom replies', async () => {
    expect((await get('/custom')).json()).toEqual({ denied: ['settings:manage'] });
    expect((await get('/scoped/1')).statusCode).toBe(404);
  });

  it('falls back to the default reply when a custom handler does not reply', async () => {
    const response = await get('/silent');
    expect(response.statusCode).toBe(403);
    expect(response.body).not.toBe('ok');
  });

  it('replies 403 by default when a granted resource is missing', async () => {
    expect((await get('/unscoped/1')).statusCode).toBe(403);
  });

  it('sends resolver errors to the error handler (500), never to the route', async () => {
    const response = await get('/broken');
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toBe('ok');
  });
});
