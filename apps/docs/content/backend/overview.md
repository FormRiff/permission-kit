# Backend overview

Frontend checks decide what users **see**. The backend decides what users can **do**. This is the part that keeps your data safe, and every server adapter follows the same rules.

## The request flow

Pick a request and send it. The authorizer below is the real `createAuthorizer` from `@formriff/permission-kit/server`, with a fake authentication step.

<div data-demo="request-flow"></div>

1. **Authentication** (your code) verifies the session or token and loads the user, including their roles, from a trusted source.
2. **permission-kit** resolves access for that user, loads the resource if needed, and evaluates the permission.
3. The **handler** only runs when access is granted. Otherwise the client receives `401` or `403`.

## Never trust the client

The subject must come from your authentication layer and your database, never from the request:

```ts
// ✗ Never: the client decides its own roles
authorize(permissions, 'users:delete', { subject: (req) => ({ id: req.body.userId, roles: req.body.roles }) });

// ✓ The authenticated session, with roles loaded on the server
authorize(permissions, 'users:delete', { subject: (req) => req.user });
```

The same goes for resources: load them from your database instead of reading ownership fields from the request body. An [access snapshot](/authorization/snapshots) sent back by a client is never proof of anything either.

## Responses

| Situation | Status | Default body |
| --- | --- | --- |
| No authenticated user (`null`, `undefined`, `false`, anything that is not an object) | `401` | `{ "error": "Unauthorized" }` |
| Access denied | `403` | `{ "error": "Forbidden" }` |
| Resource loader found nothing | `403` | `{ "error": "Forbidden" }` |
| Granted | | Your handler runs |

The body never contains the denial reason; log reasons with [`onDecision`](/authorization/decision-logging). Every adapter accepts `onUnauthenticated`, `onDenied` and `onNotFound` to customize the responses, for example to redirect to a login page.

## Shared options

All server adapters take the same options:

| Option | Purpose |
| --- | --- |
| `subject` | Resolves the trusted user. Defaults to the framework's usual place (`req.user`, `ctx.state.user`, …) |
| `resource` | Loads the resource for [policies](/authorization/policies) and [tenant checks](/authorization/multi-tenancy) |
| `tenant` | The active organization, e.g. from the URL |
| `context` | Environment attributes for policies (IP address, time, …) |
| `mode` | With several permissions: `'all'` (default) or `'any'` |

Every resolver may be async. Errors thrown by resolvers are passed to your framework's error handling and never grant access.

```ts
authorize(permissions, ['reports:read', 'reports:export'], { mode: 'any' });
```

## Missing resources: 403 or 404?

When the `resource` loader returns `null` or `undefined`, the handler never runs and the response is `403`. A patient that does not exist and a patient of another organization look exactly the same, so attackers cannot probe for ids.

If your loader is already scoped to the active organization, a `404` reveals nothing and is friendlier. Respond with it from `onNotFound`, which only runs when the user would have been allowed without a resource:

```ts
authorize(permissions, 'patients:read', {
  tenant: (req) => req.params.org,
  resource: (req) => db.patients.findOne({ id: req.params.id, organizationId: req.params.org }),
  onNotFound: (req, res) => res.status(404).json({ error: 'Not found' }),
});
```

## Choose your framework

| Framework | Import | Guide |
| --- | --- | --- |
| Express 4 and 5 | `@formriff/permission-kit/express` | [Express](/backend/express) |
| Next.js (App and Pages Router) | `@formriff/permission-kit/next` | [Next.js](/backend/nextjs) |
| Remix, React Router, SvelteKit, Astro, Nuxt, Bun, Deno, Workers | `@formriff/permission-kit/fetch` | [Next.js and fetch runtimes](/backend/nextjs#other-fetch-runtimes) |
| Fastify, Koa, Hono | `@formriff/permission-kit/fastify`, `/koa`, `/hono` | [Fastify, Koa and Hono](/backend/fastify-koa-hono) |
| NestJS | `@formriff/permission-kit/nest` | [NestJS](/backend/nestjs) |
| tRPC, GraphQL, WebSockets, queues | `@formriff/permission-kit/server` | [Other servers](/backend/other) |

None of the adapters depend on their framework: they use its public shapes, so they work with any version that has them.
