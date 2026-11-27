# Angular

`@formriff/permission-kit/angular` is built on signals and functional APIs: `providePermissions`, `injectPermissions`, `injectCan` and `permissionGuard`. It works with standalone and NgModule applications on Angular 17 and later.

## Provide access

```ts [app.config.ts]
import { ApplicationConfig, inject } from '@angular/core';
import { providePermissions } from '@formriff/permission-kit/angular';
import { permissions } from './permissions';

export const appConfig: ApplicationConfig = {
  providers: [
    providePermissions(permissions, {
      subject: () => inject(AuthService).user, // a signal or an observable
      tenant: () => inject(OrganizationService).activeId,
    }),
  ],
};
```

A source factory may return a signal, an observable or a plain value. Plain values are recomputed when the signals they read change, e.g. `() => inject(Auth).user()`. Until an observable emits, and after it errors, the user is treated as signed out. Promises are rejected: wrap them with `from()`.

To render from a [backend snapshot](/authorization/snapshots), pass `{ snapshot }` instead:

```ts
providePermissions(permissions, {
  snapshot: () => inject(HttpClient).get<SnapshotOf<typeof permissions>>('/api/me/access'),
});
```

## In components

```ts
import { Component } from '@angular/core';
import { injectCan, injectPermissions } from '@formriff/permission-kit/angular';

@Component({
  selector: 'app-toolbar',
  template: `
    @if (permissions.can('users:delete')) {
      <button>Delete</button>
    }
    <button [disabled]="!canExport()">Export</button>
    @if (permissions.isSuperAdmin()) {
      <span class="badge">System administrator</span>
    }
  `,
})
export class Toolbar {
  readonly permissions = injectPermissions();
  readonly canExport = injectCan('reports:export'); // Signal<boolean>
}
```

`injectPermissions()` returns `can`, `cannot`, `canAll`, `canAny`, `hasRole`, `hasAnyRole`, `outranks`, `hasFeature`, `isSuperAdmin()`, `explain`, `meets(requirement)` and the `access` signal. Because they read a signal, templates, `computed()` and `effect()` update when the user or organization changes.

## Route guards

```ts [app.routes.ts]
import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { permissionGuard, type PermissionRouteData } from '@formriff/permission-kit/angular';

export const routes: Routes = [
  {
    path: 'settings',
    component: SettingsPage,
    canActivate: [permissionGuard('settings:manage', { onDenied: () => inject(Router).parseUrl('/forbidden') })],
  },
  {
    path: 'reports',
    canMatch: [permissionGuard()],
    data: { anyOf: ['reports:read'], feature: 'pro' } satisfies PermissionRouteData,
    loadChildren: () => import('./reports/routes'),
  },
];
```

- `permissionGuard()` works as `canActivate`, `canActivateChild` and `canMatch`.
- Without an argument it reads the requirement from the route's `data` and from every ancestor route. All of them must pass, and a child cannot weaken its parent's requirement.
- A guarded route without any requirement is denied, so a misspelled key fails closed.
- Resolve the current user before the first navigation (e.g. with `provideAppInitializer`), so guards don't deny while it loads.

## Good to know

- Async policies deny in guards and templates. Call `permissions.access().check()` when you need them.
- No decorators are used, so no extra Angular compiler step is needed.

> [!IMPORTANT]
> Guards and templates improve the user experience; they are not a security boundary. Enforce every action on the [server](/backend/overview).
