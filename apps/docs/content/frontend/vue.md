# Vue

`@formriff/permission-kit/vue` provides a plugin, composables, components, a `v-can` directive and a Vue Router guard. Everything is reactive and works with Vue 3.3+ and Nuxt.

## Install the plugin

```ts [main.ts]
import { createApp, ref } from 'vue';
import { createPermissionPlugin, createRouteGuard } from '@formriff/permission-kit/vue';
import { permissions } from './permissions';

const currentUser = ref<User | null>(null); // a ref, getter or Pinia state
const permissionPlugin = createPermissionPlugin(permissions, {
  subject: currentUser,
  tenant: () => activeOrganization.value,
});

createApp(App).use(permissionPlugin).use(router).mount('#app');
```

Signing in, signing out or switching organization updates every component, directive and guard automatically.

To render from a [backend snapshot](/authorization/snapshots), pass `{ snapshot }` (a ref, getter or value) instead of `subject` and `tenant`.

## Composables

```vue
<script setup lang="ts">
import { useCan, usePermissions } from '@formriff/permission-kit/vue';

const props = defineProps<{ patient: Patient }>();
const { can, hasRole, isSuperAdmin } = usePermissions();
const canEdit = useCan('patients:update', () => ({ resource: props.patient })); // ComputedRef<boolean>
</script>

<template>
  <button :disabled="!canEdit">Edit</button>
  <button v-if="can('users:create')">Create user</button>
  <span v-if="isSuperAdmin()">System administrator</span>
</template>
```

`usePermissions()` returns `can`, `cannot`, `canAll`, `canAny`, `hasRole`, `hasAnyRole`, `outranks`, `hasFeature`, `isSuperAdmin()`, `explain`, `meets(requirement)` and the reactive `access` computed.

## Components

```vue
<template>
  <Can permission="reports:export">
    <ExportButton />
    <template #fallback><UpgradeMessage /></template>
  </Can>

  <PermissionGuard permission="settings:manage">
    <SettingsPage />
    <template #fallback><AccessDenied /></template>
  </PermissionGuard>
</template>
```

They accept the same requirements as the React components: `permission`, `allOf`, `anyOf`, `role`, `feature`, `resource` and `context`.

## The `v-can` directive

```vue
<button v-can="'users:delete'">Delete</button> <!-- hidden when denied -->
<button v-can:disable="{ anyOf: ['reports:export'] }">Export</button> <!-- disabled when denied -->
```

`v-can` only hides (`display: none`) or disables elements. It cooperates with `:disabled`, `:style` and `v-show`, and renders denied elements hidden or disabled during server-side rendering. It always uses the plugin's access; inside a `providePermissions()` subtree, use `<Can>`.

## Route guard

```ts [router.ts]
router.beforeEach(
  createRouteGuard(permissionPlugin, {
    onDenied: () => '/forbidden',
    onUnauthenticated: () => '/login',
  }),
);

const routes = [
  { path: '/settings', component: SettingsPage, meta: { permission: 'settings:manage' } },
  { path: '/reports', component: ReportsPage, meta: { anyOf: ['reports:read'], feature: 'pro' } },
];
```

The guard checks `permission`, `allOf`, `anyOf`, `role` and `feature` in the `meta` of every matched route record, so a parent route protects all its children. Type the meta fields to catch typos, because a route without requirements is public:

```ts
import type { PermissionRouteMeta } from '@formriff/permission-kit/vue';

declare module 'vue-router' {
  interface RouteMeta extends PermissionRouteMeta {}
}
```

## Scoped access

`providePermissions(permissions, source)` provides different access to a component subtree, for example an organization switcher that previews another organization.

## Good to know

- Client-side checks are synchronous: async policies deny in `v-can`, `<Can>` and the route guard. Use `access.value.check()` in your own code when you need them.
- Register your configuration (see [TypeScript](/reference/typescript#register-your-configuration)) to type-check permission names in `usePermissions()` and `useCan()`.

> [!IMPORTANT]
> The directive, components and guard improve the user experience; they are not a security boundary. Enforce every action on the [server](/backend/overview).
