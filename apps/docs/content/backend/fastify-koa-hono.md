# Fastify, Koa and Hono

The Fastify, Koa and Hono adapters share the pipeline, options and responses of [Express](/backend/express). Only the place where they look for the user differs.

| Framework | Import | Default subject | Read the result |
| --- | --- | --- | --- |
| Fastify | `@formriff/permission-kit/fastify` | `request.user` | `getAuthorization(request)` |
| Koa | `@formriff/permission-kit/koa` | `ctx.state.user` | `getAuthorization(ctx)` |
| Hono | `@formriff/permission-kit/hono` | `c.get('user')` | `getAuthorization(c)` |

## Fastify

Use `authorize()` as a `preHandler` hook, after your authentication hook:

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/fastify';

app.delete('/users/:id', { preHandler: [app.authenticate, authorize(permissions, 'users:delete')] }, deleteUser);

app.get(
  '/orgs/:org/patients/:id',
  {
    preHandler: authorize(permissions, 'patients:read', {
      tenant: (request) => request.params.org,
      resource: (request) => db.patients.findOne({ id: request.params.id, organizationId: request.params.org }),
    }),
  },
  async (request) => getAuthorization(request)?.resource,
);
```

Customize responses with `onUnauthenticated(request, reply)`, `onDenied(request, reply, decisions)` and `onNotFound(request, reply)`.

## Koa

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/koa';

router.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), deleteUser);

router.get('/reports', authenticate, authorize(permissions, 'reports:read'), (ctx) => {
  const { access } = getAuthorization(ctx)!;
  ctx.body = { canExport: access.can('reports:export') };
});
```

The middleware sets the default `401` or `403` response first, then calls `onUnauthenticated(ctx)`, `onDenied(ctx, decisions)` or `onNotFound(ctx)`, which can change `ctx.status` and `ctx.body` or throw (e.g. `ctx.throw(401)`).

## Hono

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/hono';

app.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), (c) => c.body(null, 204));

app.get(
  '/orgs/:org/reports',
  authenticate,
  authorize(permissions, 'reports:read', { tenant: (c) => c.req.param('org') }),
  (c) => c.json(getAuthorization(c)?.decisions),
);
```

Hono runs on Node.js, Bun, Deno, Cloudflare Workers and other edge runtimes. Return a custom `Response` from `onUnauthenticated(c)`, `onDenied(c, decisions)` or `onNotFound(c)`.
