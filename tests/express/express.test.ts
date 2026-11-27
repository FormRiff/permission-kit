import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createPermissions, type Decision, type PolicyContext } from '@formriff/permission-kit';
import { authorize, getAuthorization } from '@formriff/permission-kit/express';
import { appPermissions } from '../fixtures.js';

interface Project {
  id: string;
  ownerId: string;
  orgId: string;
}

const projects: Record<string, Project> = {
  p1: { id: 'p1', ownerId: 'u1', orgId: 'org-1' },
  p2: { id: 'p2', ownerId: 'u2', orgId: 'org-2' },
};

const projectKit = createPermissions({
  permissions: ['projects:read', 'projects:delete'],
  roles: { member: ['projects:read'], owner: { inherits: ['member'], permissions: ['projects:delete'] } },
  tenancy: { resourceTenant: 'orgId' },
  policies: {
    'projects:delete': async ({ subject, resource }: PolicyContext<{ id: string }, Project>) => resource?.ownerId === subject.id,
  },
});

type User = { id: string; roles?: string[]; tenantRoles?: Record<string, string[]> };

/** Test authentication: the identity comes from a server-side lookup, never from client-sent roles. */
function authenticate(users: Record<string, User>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = req.header('authorization');
    if (token && users[token]) (req as Request & { user?: User }).user = users[token];
    next();
  };
}

function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  res.status(500).json({ error: (error as Error).message });
}

describe('authorize() with RBAC', () => {
  const app = express();
  app.use(authenticate({ manager: { id: 'm', roles: ['manager'] }, admin: { id: 'a', roles: ['admin'] } }));
  app.delete('/users/:id', authorize(appPermissions, 'users:delete'), (_req, res) => {
    res.json({ deleted: true });
  });
  app.get('/reports', authorize(appPermissions, ['users:delete', 'reports:export'], { mode: 'any' }), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);

  it('returns 401 without an authenticated subject', async () => {
    await request(app).delete('/users/1').expect(401, { error: 'Unauthorized' });
  });

  it('returns 403 without leaking the denial reason', async () => {
    await request(app).delete('/users/1').set('authorization', 'manager').expect(403, { error: 'Forbidden' });
  });

  it('runs the handler when access is granted', async () => {
    await request(app).delete('/users/1').set('authorization', 'admin').expect(200, { deleted: true });
  });

  it('ignores roles supplied by the client', async () => {
    await request(app).delete('/users/1').set('authorization', 'manager').query({ roles: 'admin' }).send({ roles: ['admin'] }).expect(403);
  });

  it('supports "any" mode', async () => {
    await request(app).get('/reports').set('authorization', 'manager').expect(200);
  });
});

describe('authorize() with resources and tenants', () => {
  const app = express();
  app.use(
    authenticate({
      u1: { id: 'u1', tenantRoles: { 'org-1': ['owner'], 'org-2': ['member'] } },
      u2: { id: 'u2', tenantRoles: { 'org-2': ['owner'] } },
    }),
  );
  const loadProject = (req: Request) => {
    const project = projects[String(req.params.id)];
    if (!project) throw Object.assign(new Error('Not found'), { status: 404 });
    return project;
  };
  app.delete(
    '/orgs/:org/projects/:id',
    authorize(projectKit, 'projects:delete', { tenant: (req) => String(req.params.org), resource: loadProject }),
    (_req, res) => {
      const result = getAuthorization<typeof projectKit>(res);
      res.json({ deleted: (result?.resource as Project).id, roles: result?.access.roles });
    },
  );
  app.use(errorHandler);

  it('allows the owner inside the active tenant and exposes the loaded resource', async () => {
    await request(app)
      .delete('/orgs/org-1/projects/p1')
      .set('authorization', 'u1')
      .expect(200, { deleted: 'p1', roles: ['owner', 'member'] });
  });

  it('denies cross-tenant access even when the role would allow it', async () => {
    await request(app).delete('/orgs/org-1/projects/p2').set('authorization', 'u1').expect(403);
    await request(app).delete('/orgs/org-2/projects/p1').set('authorization', 'u1').expect(403);
  });

  it('denies when the resource policy fails', async () => {
    await request(app).delete('/orgs/org-2/projects/p2').set('authorization', 'u1').expect(403);
    await request(app).delete('/orgs/org-2/projects/p2').set('authorization', 'u2').expect(200);
  });

  it('forwards resource loader errors to the error handler', async () => {
    await request(app).delete('/orgs/org-1/projects/missing').set('authorization', 'u1').expect(500, { error: 'Not found' });
  });
});

describe('authorize() customization', () => {
  it('supports custom subject resolution and handlers', async () => {
    const onDenied = vi.fn((_req: unknown, res: { status(code: number): { json(body: unknown): unknown } }, _next: unknown, decisions: readonly Decision[]) => {
      res.status(404).json({ reason: decisions[0]?.reason });
    });
    const app = express();
    app.get(
      '/settings',
      authorize(appPermissions, 'settings:manage', {
        subject: (req) => (req.header('x-session') === 'valid' ? { id: 'v', roles: ['viewer'] } : null),
        onDenied,
        onUnauthenticated: (_req, res) => {
          res.status(302).json({ redirect: '/login' });
        },
      }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    await request(app).get('/settings').expect(302, { redirect: '/login' });
    await request(app).get('/settings').set('x-session', 'valid').expect(404, { reason: 'no_grant' });
    expect(onDenied).toHaveBeenCalledOnce();
  });

  it('rejects an empty permission list', () => {
    expect(() => authorize(appPermissions, [])).toThrow(/at least one permission/);
  });

  it('treats non-object subjects such as `req.user = false` as unauthenticated', async () => {
    const app = express();
    app.use((req, _res, next) => {
      (req as Request & { user?: unknown }).user = false;
      next();
    });
    app.get('/users', authorize(appPermissions, 'users:read'), (_req, res) => {
      res.json({ ok: true });
    });
    await request(app).get('/users').expect(401);
  });

  it('forwards errors from async custom handlers', async () => {
    const app = express();
    app.get(
      '/settings',
      authorize(appPermissions, 'settings:manage', {
        subject: () => ({ id: 'v', roles: ['viewer'] }),
        onDenied: async () => {
          throw new Error('handler failed');
        },
      }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);
    await request(app).get('/settings').expect(500, { error: 'handler failed' });
  });
});

describe('authorize() middleware contract', () => {
  const viewer = { id: 'v', roles: ['viewer'] };
  const fakeResponse = (headersSent = false) => {
    const res = { headersSent, locals: {}, status: vi.fn(() => res), json: vi.fn() };
    return res;
  };

  it('calls next at most once even when a handler calls next and then throws', async () => {
    const middleware = authorize(appPermissions, 'settings:manage', {
      onDenied: (_req, _res, next) => {
        next();
        throw new Error('after next');
      },
    });
    const next = vi.fn();
    await middleware({ user: viewer }, fakeResponse(), next);
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ name: 'ForbiddenError', status: 403 }));
  });

  it('never continues to the route when a denial handler calls a bare next()', async () => {
    const denied = vi.fn();
    const unauthenticated = vi.fn();
    const deniedNext = vi.fn();
    const unauthenticatedNext = vi.fn();
    await authorize(appPermissions, 'settings:manage', {
      onDenied: (_req, _res, next) => {
        denied();
        next();
      },
    })({ user: viewer }, fakeResponse(), deniedNext);
    await authorize(appPermissions, 'settings:manage', {
      onUnauthenticated: (_req, _res, next) => {
        unauthenticated();
        next();
      },
    })({}, fakeResponse(), unauthenticatedNext);
    expect(denied).toHaveBeenCalledOnce();
    expect(unauthenticated).toHaveBeenCalledOnce();
    expect(deniedNext).toHaveBeenCalledWith(expect.objectContaining({ name: 'ForbiddenError', status: 403 }));
    expect(unauthenticatedNext).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'UnauthenticatedError', status: 401 }),
    );
  });

  it('passes explicit errors from denial handlers through unchanged', async () => {
    const custom = new Error('custom');
    const next = vi.fn();
    await authorize(appPermissions, 'settings:manage', {
      onDenied: (_req, _res, n) => n(custom),
    })({ user: viewer }, fakeResponse(), next);
    expect(next).toHaveBeenCalledWith(custom);
  });

  it('passes a 403 error to next when the response was already started', async () => {
    const res = fakeResponse(true);
    const next = vi.fn();
    await authorize(appPermissions, 'settings:manage')({ user: viewer }, res, next);
    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ name: 'ForbiddenError', status: 403 }));
  });
});

describe('authorize() with a resource loader that finds nothing', () => {
  const kit = createPermissions({
    permissions: ['docs:read', 'docs:delete'],
    roles: { reader: ['docs:read'] },
    tenancy: { resourceTenant: 'orgId' },
  });
  const handler = vi.fn((_req: Request, res: Response) => {
    res.json({ handled: true });
  });
  const app = express();
  app.use(authenticate({ reader: { id: 'r', roles: ['reader'] } }));
  const missing = () => undefined;
  app.get('/docs/:id', authorize(kit, 'docs:read', { tenant: () => 'org-1', resource: missing }), handler);
  app.delete('/docs/:id', authorize(kit, 'docs:delete', { resource: missing }), handler);
  app.get(
    '/scoped/:id',
    authorize(kit, 'docs:read', {
      resource: missing,
      onNotFound: (_req, res) => {
        res.status(404).json({ error: 'Not Found' });
      },
    }),
    handler,
  );
  app.get(
    '/optional/:id',
    authorize(kit, 'docs:read', { resource: () => null, onNotFound: (_req, _res, next) => next() }),
    handler,
  );

  it('responds 403 without running the handler, even when access would be granted', async () => {
    await request(app).get('/docs/x').set('authorization', 'reader').expect(403, { error: 'Forbidden' });
    await request(app).delete('/docs/x').set('authorization', 'reader').expect(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('lets onNotFound respond 404 only when the permissions are granted', async () => {
    await request(app).get('/scoped/x').set('authorization', 'reader').expect(404);
    expect(handler).not.toHaveBeenCalled();
  });

  it('lets onNotFound continue without a resource', async () => {
    await request(app).get('/optional/x').set('authorization', 'reader').expect(200, { handled: true });
  });
});
