# Next.js

`@formriff/permission-kit/next` protects route handlers, server actions and middleware. It only uses Web-standard `Request` and `Response`, so it works on the Node.js and Edge runtimes, in the App Router and the Pages Router, without depending on `next`.

## Route handlers

```ts [app/api/patients/[id]/route.ts]
import { withAuthorization } from '@formriff/permission-kit/next';
import { permissions } from '@/permissions';

export const GET = withAuthorization(
  permissions,
  'patients:read',
  async (request, { resource }, ctx: { params: Promise<{ id: string }> }) => Response.json(resource),
  {
    subject: () => getCurrentUser(), // from your auth library, e.g. Auth.js `auth()`
    resource: async (_request, { params }) => db.patient.find((await params).id),
  },
);
```

The handler comes **before** the options, so the types of its parameters (`ctx` here) flow into the resolvers. Annotate the handler's parameters; leave the resolvers' parameters to inference. Unannotated extra parameters are typed `never`, so they cannot be used by accident.

Denied requests get `401` or `403` JSON responses; customize them with `onUnauthenticated`, `onDenied` and `onNotFound`.

## Server actions

```ts [app/actions.ts]
'use server';
import { authorizeAction } from '@formriff/permission-kit/next';

export const deleteUser = authorizeAction(
  permissions,
  'users:delete',
  async ({ access }, id: string) => db.user.delete(id),
  { subject: () => getCurrentUser() },
);
```

`authorizeAction` throws an `UnauthenticatedError` (401) or `ForbiddenError` (403) when access is denied. Server actions are public HTTP endpoints, so every action that changes data needs one.

## Server components

Server components can check permissions directly:

```tsx [app/users/page.tsx]
export default async function UsersPage() {
  const access = permissions.for(await getCurrentUser());
  if (!access.can('users:read')) notFound();

  return <UserTable canDelete={access.can('users:delete')} />;
}
```

To use `<Can>` and the hooks in client components, pass an access snapshot to the provider; see [React](/frontend/react#nextjs-and-server-components).

## Middleware

`protectRoutes()` adds coarse, path-based checks in `middleware.ts` (or `proxy.ts`):

```ts [middleware.ts]
import { protectRoutes } from '@formriff/permission-kit/next';

const protect = protectRoutes(
  permissions,
  [
    { path: '/admin', role: 'admin' },
    { path: '/settings', permission: 'settings:manage' },
    { path: /^\/reports\/export/, permission: 'reports:export', feature: 'pro' },
  ],
  {
    subject: (request) => getUserFromSession(request),
    onUnauthenticated: (request) => Response.redirect(new URL('/login', request.url)),
  },
);

export async function middleware(request: Request) {
  return (await protect(request)) ?? NextResponse.next();
}
```

- `'/admin'` matches `/admin` and `/admin/...`, not `/administrator`; string rules match case-insensitively unless you set `caseSensitive: true`.
- Paths are normalized (percent-decoding, duplicate slashes); paths with `.` or `..` segments, control characters or malformed encoding get `400`.
- Every matching rule must pass, and async policies are awaited.
- With a `basePath` or i18n, pass `pathname: (request) => request.nextUrl.pathname`.

> [!WARNING]
> **Middleware is not a security boundary.** A middleware bypass ([CVE-2025-29927](https://github.com/advisories/GHSA-f82v-jwr5-mffw)) let attackers skip it entirely. Use `protectRoutes` for fast redirects, and always authorize again in the route handler or server action.

## Other fetch runtimes

`@formriff/permission-kit/fetch` exports the same `withAuthorization`, `authorizeAction` and `protectRoutes` for every runtime built on `Request` and `Response`:

::: code-group
```ts [React Router / Remix]
import { withAuthorization } from '@formriff/permission-kit/fetch';

export const action = withAuthorization(
  permissions,
  'users:delete',
  async (request, { access }) => { /* ... */ return Response.json({ ok: true }); },
  { subject: (request) => getUser(request) },
);
```
```ts [SvelteKit]
// src/routes/api/users/[id]/+server.ts
import { withAuthorization } from '@formriff/permission-kit/fetch';

const remove = withAuthorization(
  permissions,
  'users:delete',
  async () => new Response(null, { status: 204 }),
  { subject: (request) => getUser(request) },
);

export const DELETE = ({ request }) => remove(request);
```
```ts [Bun / Deno / Workers]
import { withAuthorization } from '@formriff/permission-kit/fetch';

const handler = withAuthorization(permissions, 'reports:read', async () => Response.json(await reports()), {
  subject: (request) => verifyToken(request.headers.get('authorization')),
});

export default { fetch: handler };
```
:::

Astro endpoints, SolidStart and Nuxt (through h3's `toWebRequest`) work the same way.
