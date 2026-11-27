# permission-kit

Authorization, simplified: a lightweight, type-safe, framework-agnostic authorization toolkit. Define roles, permissions and policies once, and enforce them everywhere.

<div data-demo="hero"></div>

## Define once, enforce everywhere

Your application owns one `permissions.ts`. Every framework adapter and every server integration reads that same file, so the UI and the API can never disagree about who may do what.

::: code-group
```ts [permissions.ts]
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
```ts [Check anywhere]
const access = permissions.for({ id: 'user-123', roles: ['manager'] });

access.can('users:read'); // true
access.can('users:delete'); // false
access.hasRole('manager'); // true
access.canAll(['users:read', 'reports:read']); // true
access.canAny(['users:delete', 'reports:export']); // true
```
```tsx [React]
<PermissionProvider permissions={permissions} subject={currentUser}>
  <Can permission="reports:export" fallback={<UpgradeMessage />}>
    <ExportButton />
  </Can>
</PermissionProvider>
```
```ts [Express]
import { authorize } from '@formriff/permission-kit/express';

router.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), deleteUser);
// 401 without a user, 403 when denied: the handler never runs.
```
:::

## How it fits together

A zero-dependency core makes every decision. Thin adapters expose it in the way each framework expects. On the frontend that improves the user experience; on the server it is your security boundary.

<div data-demo="architecture"></div>

## Where to next

| If you want to… | Read |
| --- | --- |
| Understand the idea and the trade-offs | [Introduction](/guide/introduction) |
| Add it to an app in five minutes | [Getting started](/guide/getting-started) |
| Model ownership, tenants or plans | [Resource policies](/authorization/policies), [Multi-tenancy](/authorization/multi-tenancy), [Feature entitlements](/authorization/features) |
| Build platform and organization admins | [Admin hierarchy](/authorization/admin-hierarchy) |
| Send roles from your backend to your frontend | [Access snapshots](/authorization/snapshots) |
| Protect an API | [Server-side enforcement](/backend/overview) |
| Run the project locally | [Local development](/project/local-development) |
