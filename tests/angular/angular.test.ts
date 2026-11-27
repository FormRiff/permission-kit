// @vitest-environment jsdom
import '@angular/compiler';
import { Component, inject, Injectable, provideZonelessChangeDetection, signal, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { provideRouter, Router, type Routes } from '@angular/router';
import { BehaviorSubject, Subject as RxSubject } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createPermissions, type SnapshotOf } from '@formriff/permission-kit';
import { injectCan, injectPermissions, PERMISSIONS, permissionGuard, providePermissions } from '@formriff/permission-kit/angular';
import { kit } from '../react/kit.js';

type User = { id: string; roles?: string[]; features?: string[] } | null;

const manager = { id: 'u1', roles: ['manager'], features: ['pro'] };
const viewer = { id: 'u2', roles: ['viewer'] };

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});
afterEach(() => TestBed.resetTestingModule());

class AuthService {
  readonly user = signal<User>(manager);
}
Injectable({ providedIn: 'root' })(AuthService);

function configure(providers: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      providePermissions(kit, { subject: () => inject(AuthService).user }),
      ...(providers as never[]),
    ],
  });
  return TestBed.inject(AuthService);
}

describe('providePermissions + injectPermissions', () => {
  it('follows a subject signal returned from an injection-context factory', () => {
    const auth = configure();
    const permissions = TestBed.runInInjectionContext(injectPermissions);
    expect(permissions.can('users:create')).toBe(true);
    expect(permissions.hasRole('manager')).toBe(true);
    expect(permissions.meets({ allOf: ['users:read', 'reports:export'] })).toBe(true);
    expect(permissions.explain('users:delete').reason).toBe('no_grant');

    auth.user.set(viewer);
    expect(permissions.can('users:create')).toBe(false);
    auth.user.set(null);
    expect(permissions.access().subject).toBeNull();
  });

  it('accepts a signal directly and an observable, failing closed until it emits and after errors', () => {
    const direct = signal<User>(viewer);
    TestBed.configureTestingModule({ providers: [providePermissions(kit, { subject: direct })] });
    const access = TestBed.inject(PERMISSIONS);
    expect(access().hasRole('viewer')).toBe(true);
    direct.set(manager);
    expect(access().hasRole('manager')).toBe(true);

    TestBed.resetTestingModule();
    const user$ = new RxSubject<User>();
    TestBed.configureTestingModule({ providers: [providePermissions(kit, { subject: () => user$ })] });
    const fromObservable = TestBed.inject(PERMISSIONS);
    expect(fromObservable().subject).toBeNull();
    user$.next(manager);
    expect(fromObservable().can('users:create')).toBe(true);
    user$.error(new Error('session expired'));
    expect(fromObservable().subject).toBeNull();
  });

  it('re-runs a factory that returns a plain value so its signal reads are tracked', () => {
    TestBed.configureTestingModule({
      providers: [providePermissions(kit, { subject: () => inject(AuthService).user() })],
    });
    const auth = TestBed.inject(AuthService);
    const access = TestBed.inject(PERMISSIONS);
    expect(access().hasRole('manager')).toBe(true);
    auth.user.set(viewer);
    expect(access().hasRole('viewer')).toBe(true);
    auth.user.set(null);
    expect(access().subject).toBeNull();
  });

  it('rejects factories that return a Promise', () => {
    TestBed.configureTestingModule({
      providers: [providePermissions(kit, { subject: () => Promise.resolve(manager) as never })],
    });
    expect(() => TestBed.inject(PERMISSIONS)).toThrow(/not a Promise/);
  });

  it('unsubscribes when the injector is destroyed', () => {
    const user$ = new BehaviorSubject<User>(manager);
    TestBed.configureTestingModule({ providers: [providePermissions(kit, { subject: () => user$ })] });
    TestBed.inject(PERMISSIONS)();
    expect(user$.observed).toBe(true);
    TestBed.resetTestingModule();
    expect(user$.observed).toBe(false);
  });

  it('supports a reactive tenant', () => {
    const tenantKit = createPermissions({ permissions: ['projects:read'], roles: { member: ['projects:read'] } });
    const tenant = signal<string | null>('acme');
    TestBed.configureTestingModule({
      providers: [providePermissions(tenantKit, { subject: () => ({ id: 'u1', tenantRoles: { acme: ['member'] } }), tenant })],
    });
    const access = TestBed.inject(PERMISSIONS);
    expect(access().can('projects:read')).toBe(true);
    tenant.set('globex');
    expect(access().can('projects:read')).toBe(false);
  });

  it('throws helpful errors when misconfigured', () => {
    TestBed.configureTestingModule({});
    expect(() => TestBed.runInInjectionContext(injectPermissions)).toThrow(/providePermissions/);
    expect(() => providePermissions({} as never, { subject: () => null })).toThrow(TypeError);
  });
});

describe('backend snapshots', () => {
  type Snapshot = SnapshotOf<typeof kit>;
  const toWire = (subject: User): Snapshot => JSON.parse(JSON.stringify(kit.for(subject).toSnapshot()));

  it('follows a snapshot signal or an observable (e.g. HttpClient)', () => {
    const snapshot = signal<Snapshot | null>(toWire(viewer));
    TestBed.configureTestingModule({ providers: [providePermissions(kit, { snapshot })] });
    const access = TestBed.inject(PERMISSIONS);
    expect(access().hasRole('viewer')).toBe(true);
    snapshot.set(toWire(manager));
    expect(access().can('reports:export')).toBe(true);

    TestBed.resetTestingModule();
    const response$ = new RxSubject<Snapshot>();
    TestBed.configureTestingModule({ providers: [providePermissions(kit, { snapshot: () => response$ })] });
    const fromHttp = TestBed.inject(PERMISSIONS);
    expect(fromHttp().subject).toBeNull();
    response$.next(toWire(manager));
    expect(fromHttp().can('users:create')).toBe(true);
  });

  it('rejects mixing a snapshot with a subject', () => {
    expect(() => providePermissions(kit, { snapshot: signal(null), subject: signal(manager) } as never)).toThrow(TypeError);
  });
});

describe('injectCan', () => {
  it('tracks a resource signal', () => {
    configure();
    const doc = signal({ ownerId: 'u1' });
    const canEdit: Signal<boolean> = TestBed.runInInjectionContext(() => injectCan('docs:edit', () => ({ resource: doc() })));
    expect(canEdit()).toBe(true);
    doc.set({ ownerId: 'u9' });
    expect(canEdit()).toBe(false);
  });
});

describe('templates', () => {
  class Toolbar {
    readonly permissions = injectPermissions();
    readonly canExport = injectCan('reports:export');
  }
  Component({
    selector: 'pk-toolbar',
    template: `@if (permissions.can('users:delete')) {<button>delete</button>} @else {<span>read-only</span>}
      <button [disabled]="!canExport()">export</button>`,
  })(Toolbar);

  it('re-renders when the subject changes (zoneless)', async () => {
    const auth = configure();
    auth.user.set({ id: 'a', roles: ['admin'], features: ['pro'] });
    const fixture = TestBed.createComponent(Toolbar);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('delete');
    expect(root.querySelectorAll('button')[1]!.disabled).toBe(false);

    auth.user.set(viewer);
    await fixture.whenStable();
    expect(root.textContent).toContain('read-only');
    expect(root.querySelector('button')!.disabled).toBe(true);

    // A super admin bypasses the "pro" feature gate on export.
    auth.user.set({ id: 'root', roles: ['sysadmin'] });
    await fixture.whenStable();
    expect(fixture.componentInstance.permissions.isSuperAdmin()).toBe(true);
    expect(root.textContent).toContain('delete');
    expect(root.querySelectorAll('button')[1]!.disabled).toBe(false);
  });
});

describe('permissionGuard', () => {
  class Page {}
  Component({ selector: 'pk-page', template: 'page' })(Page);

  const routes: Routes = [
    { path: 'login', component: Page },
    { path: 'forbidden', component: Page },
    { path: 'settings', component: Page, canActivate: [permissionGuard('settings:manage', { onDenied: () => inject(Router).parseUrl('/forbidden') })] },
    {
      path: 'reports',
      component: Page,
      data: { anyOf: ['reports:export'] },
      canMatch: [
        permissionGuard(undefined, {
          onDenied: () => inject(Router).parseUrl('/forbidden'),
          onUnauthenticated: () => inject(Router).parseUrl('/login'),
        }),
      ],
    },
    { path: 'admin', component: Page, canActivate: [permissionGuard({ role: 'admin' })] },
    { path: 'misconfigured', component: Page, canActivate: [permissionGuard()] },
    { path: 'team', canActivateChild: [permissionGuard()], data: { permission: 'users:read' }, children: [{ path: '', component: Page }] },
    {
      // Angular merges parent data into this componentless route's child; the child must not override it.
      path: 'org',
      canActivateChild: [permissionGuard()],
      data: { permission: 'settings:manage' },
      children: [{ path: '', component: Page, data: { permission: 'users:read' } }],
    },
  ];

  async function navigate(url: string) {
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    return router.url;
  }

  it('allows, redirects or cancels navigation', async () => {
    const auth = configure([provideRouter(routes)]);
    expect(await navigate('/reports')).toBe('/reports');
    expect(await navigate('/settings')).toBe('/forbidden');
    expect(await navigate('/team')).toBe('/team');
    // Guards without onDenied cancel the navigation, so the URL stays on /team.
    expect(await navigate('/admin')).toBe('/team');
    expect(await navigate('/misconfigured')).toBe('/team');
    expect(await navigate('/org')).toBe('/team');
    auth.user.set({ id: 'a', roles: ['admin'] });
    expect(await navigate('/org')).toBe('/org');
    auth.user.set(manager);

    auth.user.set(viewer);
    expect(await navigate('/reports')).toBe('/forbidden');
    auth.user.set(null);
    expect(await navigate('/reports')).toBe('/login');
    expect(await navigate('/team')).toBe('/login');
  });

  it('rejects invalid requirements eagerly', () => {
    expect(() => permissionGuard(42 as never)).toThrow(TypeError);
  });
});
