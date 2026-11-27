import 'reflect-metadata';
import { Controller, Delete, Get, Req, UseGuards, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authorize,
  createPermissionsGuard,
  getAuthorization,
  RequireAnyPermission,
  RequirePermissions,
  SkipPermissions,
  type ExecutionContextLike,
} from '@formriff/permission-kit/nest';
import { appPermissions } from '../fixtures.js';

type User = { id: string; roles: string[] };
const users: Record<string, User> = {
  admin: { id: 'a', roles: ['admin'] },
  manager: { id: 'm', roles: ['manager'] },
  viewer: { id: 'v', roles: ['viewer'] },
};

/** Test authentication guard: the identity comes from a server-side lookup, never from client-sent roles. */
const authenticate = {
  canActivate(context: ExecutionContextLike) {
    const req = context.switchToHttp().getRequest();
    req.user = users[req.headers.authorization ?? ''];
    return true;
  },
};

/** Applies decorators without decorator syntax (the test transformer does not need decorator support). */
function decorate(target: Function, key: string | undefined, ...decorators: unknown[]) {
  if (key === undefined) {
    Reflect.decorate(decorators as ClassDecorator[], target);
    return;
  }
  const proto = target.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, key)!;
  const result = Reflect.decorate(decorators as MethodDecorator[], proto, key, descriptor);
  Object.defineProperty(proto, key, result ?? descriptor);
}

async function createApp(controllers: Function[], ...guards: object[]): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ controllers: controllers as never[] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalGuards(...(guards as never[]));
  await app.init();
  return app;
}

describe('permission-kit/nest authorize() guard', () => {
  class UsersController {
    remove(req: object) {
      return { by: getAuthorization<typeof appPermissions>(req)?.access.subject?.id };
    }
  }
  decorate(UsersController, 'remove', Delete(':id'), UseGuards(authenticate as never, authorize(appPermissions, 'users:delete') as never));
  // Equivalent of `remove(@Req() req)`.
  Req()(UsersController.prototype, 'remove', 0);
  decorate(UsersController, undefined, Controller('users'));

  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp([UsersController]);
  });
  afterAll(() => app.close());

  it('allows and stores the authorization on the request', async () => {
    await request(app.getHttpServer()).delete('/users/1').set('authorization', 'admin').expect(200, { by: 'a' });
  });

  it('responds 401 without a subject and 403 when denied', async () => {
    const anonymous = await request(app.getHttpServer()).delete('/users/1').expect(401);
    expect(anonymous.body).toMatchObject({ statusCode: 401 });
    const denied = await request(app.getHttpServer()).delete('/users/1').set('authorization', 'viewer').expect(403);
    expect(denied.body).toMatchObject({ statusCode: 403 });
    expect(JSON.stringify(denied.body)).not.toContain('no_grant');
  });
});

describe('permission-kit/nest createPermissionsGuard()', () => {
  class ReportsController {
    list() {
      return 'list';
    }
    exportAll() {
      return 'export';
    }
    either() {
      return 'either';
    }
    health() {
      return 'health';
    }
  }
  decorate(ReportsController, 'list', Get());
  decorate(ReportsController, 'exportAll', Get('export'), RequirePermissions('reports:export'));
  decorate(ReportsController, 'either', Get('either'), RequireAnyPermission('settings:manage', 'users:create'));
  decorate(ReportsController, 'health', Get('health'), SkipPermissions());
  decorate(ReportsController, undefined, Controller('reports'), RequirePermissions('reports:read'));

  class OpenController {
    open() {
      return 'open';
    }
  }
  decorate(OpenController, 'open', Get());
  decorate(OpenController, undefined, Controller('open'));

  let app: INestApplication;
  let lenient: INestApplication;
  beforeAll(async () => {
    app = await createApp([ReportsController, OpenController], authenticate, createPermissionsGuard(appPermissions, { undecorated: 'deny' }));
    lenient = await createApp([OpenController], authenticate, createPermissionsGuard(appPermissions, { undecorated: 'allow' }));
  });
  afterAll(async () => {
    await app.close();
    await lenient.close();
  });

  const get = (path: string, user?: string) => {
    const req = request(app.getHttpServer()).get(path);
    return user ? req.set('authorization', user) : req;
  };

  it('combines class and handler requirements', async () => {
    await get('/reports', 'viewer').expect(200, 'list');
    await get('/reports/export', 'viewer').expect(403);
    await get('/reports/export', 'manager').expect(200, 'export');
    await get('/reports').expect(401);
  });

  it('supports any-of requirements', async () => {
    await get('/reports/either', 'manager').expect(200, 'either');
    await get('/reports/either', 'viewer').expect(403);
  });

  it('lets @SkipPermissions() on a handler override class requirements', async () => {
    await get('/reports/health').expect(200, 'health');
  });

  it('applies the undecorated policy', async () => {
    await get('/open', 'admin').expect(403);
    await request(lenient.getHttpServer()).get('/open').expect(200, 'open');
  });

  it('validates its configuration and decorator arguments', () => {
    expect(() => createPermissionsGuard(appPermissions, {} as never)).toThrow(/undecorated/);
    expect(() => RequirePermissions()).toThrow(TypeError);
  });

  it('supports standard (TC39) decorators', () => {
    const decorator = RequirePermissions('users:read');
    expect(() => decorator(function handler() {}, { kind: 'method' } as ClassMethodDecoratorContext)).not.toThrow();
    expect(() => (decorator as (value: unknown, context: unknown) => void)(42, { kind: 'field' })).toThrow(TypeError);
  });

  it('inherits class requirements from base controllers, unless a subclass skips them', async () => {
    class AdminBase {}
    RequirePermissions('settings:manage')(AdminBase);
    class AuditController extends AdminBase {
      list() {}
    }
    class StatusController extends AdminBase {
      ping() {}
    }
    SkipPermissions()(StatusController);
    const guard = createPermissionsGuard(appPermissions, { undecorated: 'allow' });
    const context = (controller: Function, handler: Function, user?: User): ExecutionContextLike => ({
      getHandler: () => handler,
      getClass: () => controller,
      getType: () => 'http',
      getArgs: () => [],
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    });
    await expect(guard.canActivate(context(AuditController, AuditController.prototype.list, users.manager))).resolves.toBe(false);
    await expect(guard.canActivate(context(AuditController, AuditController.prototype.list, users.admin))).resolves.toBe(true);
    await expect(guard.canActivate(context(StatusController, StatusController.prototype.ping))).resolves.toBe(true);
  });

  it('shares decorator metadata across copies of the package', () => {
    class Shared {}
    RequirePermissions('users:read')(Shared);
    const registry = (globalThis as Record<symbol, WeakMap<Function, unknown>>)[Symbol.for('permission-kit.nest.requirements')];
    expect(registry?.get(Shared)).toEqual([{ permissions: ['users:read'], mode: 'all' }]);
  });
});
