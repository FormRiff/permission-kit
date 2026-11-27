# React

`@formriff/permission-kit/react` provides a provider, hooks and components. It works with React 18 and 19, including Next.js client components and React Native.

## See it work

The mock application below uses the real `PermissionProvider`, `<Can>`, `<PermissionGuard>` and `usePermissions()`. Switch users and watch the navigation, buttons and settings page change.

<div data-demo="react-preview"></div>

## Provide access

Wrap your application once, with the user from your authentication layer:

```tsx [main.tsx]
import { PermissionProvider } from '@formriff/permission-kit/react';
import { permissions } from './permissions';

function Root() {
  const { user } = useAuth(); // any auth library; null when signed out

  return (
    <PermissionProvider permissions={permissions} subject={user} tenant={activeOrganizationId}>
      <App />
    </PermissionProvider>
  );
}
```

Access is recomputed only when `permissions`, `subject` or `tenant` change. Pass a stable `subject` object (from state or `useMemo`) to avoid recomputing on every render.

If your backend owns the roles, render from an [access snapshot](/authorization/snapshots) instead:

```tsx
<PermissionProvider permissions={permissions} snapshot={snapshot}>
  <App />
</PermissionProvider>
```

## Conditional rendering with `<Can>`

```tsx
import { Can } from '@formriff/permission-kit/react';

<Can permission="users:delete">
  <DeleteUserButton />
</Can>

<Can permission="reports:export" fallback={<UpgradeMessage />}>
  <ExportButton />
</Can>

<Can anyOf={['reports:read', 'reports:export']} feature="pro">
  <ReportsWidget />
</Can>

<Can permission="patients:update" resource={patient}>
  <EditPatientButton />
</Can>
```

| Prop | Requirement |
| --- | --- |
| `permission` | This permission |
| `allOf` | Every listed permission |
| `anyOf` | At least one listed permission |
| `role` | At least one of the roles (assigned or inherited) |
| `feature` | This feature |
| `resource`, `context` | Passed to [policies](/authorization/policies) |
| `fallback` | Rendered when access is denied (default: nothing) |

All given requirements must hold. A `<Can>` without requirements, or with only an empty `allOf`, renders the fallback, so a typo never shows something by accident.

## Protect pages with `<PermissionGuard>`

`<PermissionGuard>` has the same props as `<Can>`. Use it for pages and routes, so the intent is clear when you read the code:

```tsx
<PermissionGuard permission="settings:manage" fallback={<AccessDenied />}>
  <SettingsPage />
</PermissionGuard>
```

With React Router, wrap the route element, or redirect in the fallback:

```tsx
{
  path: '/settings',
  element: (
    <PermissionGuard permission="settings:manage" fallback={<Navigate to="/forbidden" replace />}>
      <SettingsPage />
    </PermissionGuard>
  ),
}
```

## Hooks

`usePermissions()` returns the [access object](/guide/checking-access#the-access-object), with every check and helper:

```tsx
import { useCan, usePermissions } from '@formriff/permission-kit/react';

function Toolbar({ report }: { report: Report }) {
  const { can, hasRole, isSuperAdmin } = usePermissions();
  const canExport = useCan('reports:export', { resource: report });

  return (
    <>
      <Button disabled={!canExport}>Export report</Button>
      {can('users:create') && <Button>Create user</Button>}
      {isSuperAdmin && <Badge>System administrator</Badge>}
    </>
  );
}
```

Both hooks throw when used outside a `<PermissionProvider>`.

## Navigation, tabs and menus

Declare a permission on each item and let `filter()` remove what the user may not see:

```tsx
const navigation = [
  { label: 'Users', href: '/users', permission: 'users:read' },
  { label: 'Reports', href: '/reports', permission: 'reports:read' },
  { label: 'Settings', href: '/settings', permission: 'settings:manage' },
] as const;

function Sidebar() {
  const { filter } = usePermissions();
  return (
    <nav>
      {filter(navigation).map((item) => (
        <NavLink key={item.href} to={item.href}>{item.label}</NavLink>
      ))}
    </nav>
  );
}
```

## Type-safe JSX

Register your configuration once, and every `permission`, `role` and `feature` prop and hook argument is checked by TypeScript:

```ts [permissions.ts]
declare module '@formriff/permission-kit' {
  interface Register {
    permissions: typeof permissions;
  }
}
```

```tsx
<Can permission="users:delete" /> // ✓
<Can permission="user:delete" />  // ✗ compile error: not a declared permission
```

## Next.js and server components

The components and hooks are marked `'use client'`. In the App Router, resolve access in a server component and pass a snapshot to a client provider:

```tsx [app/layout.tsx]
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  const snapshot = permissions.for(user).toSnapshot();
  return <AccessProvider snapshot={snapshot}>{children}</AccessProvider>;
}
```

```tsx [app/access-provider.tsx]
'use client';
import { PermissionProvider } from '@formriff/permission-kit/react';
import type { SnapshotOf } from '@formriff/permission-kit';

export function AccessProvider({ snapshot, children }: { snapshot: SnapshotOf<typeof permissions>; children: React.ReactNode }) {
  return <PermissionProvider permissions={permissions} snapshot={snapshot}>{children}</PermissionProvider>;
}
```

Server components can also call `permissions.for(user).can(...)` directly. Protect route handlers and server actions as described in [Next.js](/backend/nextjs).

> [!IMPORTANT]
> Hiding a button is not authorization. Every action must also be [enforced on the server](/backend/overview).
