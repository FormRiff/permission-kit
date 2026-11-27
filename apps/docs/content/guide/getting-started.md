# Getting started

Install the package, describe your permissions in one file, and check them in your UI and on your server. This takes about five minutes.

## Requirements

- Node.js 22 or newer (ESM-only; Node.js 22+ can also `require()` it), or any modern bundler.
- TypeScript 5.4 or newer for full type inference. Plain JavaScript works too.
- For a frontend adapter: React 18+, Vue 3.3+ or Angular 17+. Server adapters need no extra packages.

## Install

::: code-group
```sh [pnpm]
pnpm add @formriff/permission-kit
```
```sh [npm]
npm install @formriff/permission-kit
```
```sh [yarn]
yarn add @formriff/permission-kit
```
```sh [bun]
bun add @formriff/permission-kit
```
:::

> [!NOTE]
> The package name is `@formriff/permission-kit`, but it is not on npm yet. Until it is, build a tarball with `pnpm all --pack` and install that file in your application. See [Try it in another app](/project/local-development#try-it-in-another-app-before-publishing).

## 1. Define your permissions

Create one configuration file and share it between frontend and backend. The names below are examples; use your own.

```ts [src/permissions.ts]
import { createPermissions } from '@formriff/permission-kit';

export const permissions = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],

  roles: {
    admin: ['*'],
    manager: ['users:read', 'users:create', 'reports:read', 'reports:export'],
    viewer: ['users:read', 'reports:read'],
  },

  defaultPolicy: 'deny',
});
```

TypeScript now knows every name. A typo is a compile error:

```ts
roles: {
  manager: ['users:raed'],
  //        ~~~~~~~~~~~~ Type '"users:raed"' is not assignable … Did you mean '"users:read"'?
}
```

Invalid configurations that slip past the compiler (for example when roles come from JSON) throw a `ConfigurationError` when the application starts, never at the moment a user clicks something.

## 2. Check access

`permissions.for(user)` returns an access object for one user. Pass the user your authentication layer gives you, or `null` when nobody is signed in.

```ts
const access = permissions.for({ id: 'user-123', roles: ['manager'] });

access.can('users:read'); // true
access.can('users:delete'); // false
access.hasRole('manager'); // true
access.canAll(['users:read', 'reports:read']); // true
access.canAny(['users:delete', 'reports:export']); // true
```

## 3. Show the right UI

::: code-group
```tsx [React]
import { Can, PermissionProvider } from '@formriff/permission-kit/react';

<PermissionProvider permissions={permissions} subject={currentUser}>
  <Can permission="users:delete">
    <DeleteUserButton />
  </Can>
</PermissionProvider>
```
```ts [Vue]
// main.ts
import { createPermissionPlugin } from '@formriff/permission-kit/vue';

app.use(createPermissionPlugin(permissions, { subject: currentUser })); // a ref, getter or Pinia state
// In templates: <Can permission="users:delete">…</Can> or <button v-can="'users:delete'">
```
```ts [Angular]
// app.config.ts
import { providePermissions } from '@formriff/permission-kit/angular';

export const appConfig: ApplicationConfig = {
  providers: [providePermissions(permissions, { subject: () => inject(AuthService).user })],
};
// In components: readonly permissions = injectPermissions();
```
```svelte [Svelte]
<script lang="ts">
  import { createAccessStore } from '@formriff/permission-kit';
  const access = createAccessStore(permissions, currentUser);
</script>

{#if $access.can('users:delete')}<button>Delete</button>{/if}
```
:::

## 4. Enforce it on the server

The frontend only hides buttons. The server is where access is actually refused:

::: code-group
```ts [Express]
import { authorize } from '@formriff/permission-kit/express';

router.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), deleteUser);
```
```ts [Next.js]
// app/api/users/[id]/route.ts
import { withAuthorization } from '@formriff/permission-kit/next';

export const DELETE = withAuthorization(permissions, 'users:delete', async () => new Response(null, { status: 204 }), {
  subject: () => getCurrentUser(),
});
```
```ts [Fastify]
import { authorize } from '@formriff/permission-kit/fastify';

app.delete('/users/:id', { preHandler: authorize(permissions, 'users:delete') }, deleteUser);
```
```ts [NestJS]
import { authorize } from '@formriff/permission-kit/nest';

@Delete(':id')
@UseGuards(AuthGuard('jwt'), authorize(permissions, 'users:delete'))
remove(@Param('id') id: string) {}
```
:::

Requests without a user get `401`, denied requests get `403`, and the handler never runs. The user must come from your authentication (a session or a verified token), never from roles sent by the browser.

## Next steps

- Learn the building blocks in [Core concepts](/guide/core-concepts).
- Add ownership rules with [Resource policies](/authorization/policies).
- Let your backend decide roles and send them to the frontend with [Access snapshots](/authorization/snapshots).
- Browse the integration for your framework under [Frontend](/frontend/react) and [Backend](/backend/overview).
